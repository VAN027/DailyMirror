import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { win32 } from 'path';

export const safeAppName = (value: unknown): string =>
  typeof value === 'string'
    ? win32
        .basename(value)
        .replace(/[\x00-\x1f\x7f]/g, '')
        .slice(0, 200)
    : '';

// v0.14.1 lacks exclude-apps. Filter before storage, including heartbeat merging.
export const createActivityGateway = async (
  upstream: string,
  excludedApps: string[],
  onSample?: (app: string, at: number, excluded: boolean) => void,
): Promise<Server> => {
  const excluded = new Set(excludedApps.map((name) => name.toLowerCase()));
  let chainBroken = true;
  const server = createServer(async (request, response) => {
    const send = (status: number, value: unknown): void => {
      response.setHeader('Content-Type', 'application/json');
      response.writeHead(status);
      response.end(JSON.stringify(value));
    };
    try {
      if (request.headers.origin) {
        send(403, {});
        return;
      }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/api/0/info' && request.method === 'GET') {
        send(200, { version: 'DailyMirror', hostname: 'local', testing: false });
        return;
      }
      const match = url.pathname.match(
        /^\/api\/0\/buckets\/(aw-watcher-(window|afk)_[^/]+)(\/heartbeat)?\/?$/,
      );
      if (!match || !['GET', 'POST'].includes(request.method || '')) {
        send(404, {});
        return;
      }
      const kind = match[2];
      const target = `${upstream}/api/0/buckets/dailymirror-${kind}`;
      if (request.method === 'GET') {
        const result = await fetch(target, { signal: AbortSignal.timeout(5000) });
        send(result.status, result.ok ? await result.json() : {});
        return;
      }
      let body = '';
      for await (const chunk of request) {
        body += chunk.toString();
        if (Buffer.byteLength(body) > 65536) {
          send(413, {});
          return;
        }
      }
      const input = JSON.parse(body) as Record<string, unknown>;
      let payload: unknown;
      let suffix = '';
      let sample: { app: string; at: number; excluded: boolean } | undefined;
      if (!match[3]) {
        payload = {
          client: 'DailyMirror',
          type: kind === 'window' ? 'currentwindow' : 'afkstatus',
          hostname: 'local',
        };
      } else {
        if (
          typeof input.timestamp !== 'string' ||
          !Number.isFinite(Date.parse(input.timestamp)) ||
          typeof input.duration !== 'number' ||
          !Number.isFinite(input.duration) ||
          input.duration < 0 ||
          input.duration > 604800 ||
          !input.data ||
          typeof input.data !== 'object'
        ) {
          send(400, {});
          return;
        }
        const data = input.data as Record<string, unknown>;
        const app = safeAppName(data.app);
        if (kind === 'window') {
          const durationMs = input.duration * 1000;
          sample = {
            app,
            at: Date.parse(input.timestamp) + durationMs,
            excluded: !app || excluded.has(app.toLowerCase()),
          };
        }
        if (kind === 'window' && (!app || excluded.has(app.toLowerCase()))) {
          if (sample) onSample?.(sample.app, sample.at, true);
          chainBroken = true;
          send(200, { id: 0, timestamp: input.timestamp, duration: 0, data: {} });
          return;
        }
        if (kind === 'afk' && !['afk', 'not-afk'].includes(String(data.status))) {
          send(400, {});
          return;
        }
        const pulse = Number(url.searchParams.get('pulsetime'));
        if (!Number.isFinite(pulse) || pulse < 0 || pulse > 604800) {
          send(400, {});
          return;
        }
        suffix = `/heartbeat?pulsetime=${kind === 'window' && chainBroken ? 0 : pulse}`;
        payload = {
          timestamp: input.timestamp,
          duration: input.duration,
          data: kind === 'window' ? { app, title: '' } : { status: data.status },
        };
      }
      const result = await fetch(target + suffix, {
        method: 'POST',
        headers: new Headers([['Content-Type', 'application/json']]),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      if (result.ok && kind === 'window' && match[3]) chainBroken = false;
      if (result.ok && sample) onSample?.(sample.app, sample.at, sample.excluded);
      send(result.status, result.ok ? await result.json() : {});
    } catch {
      if (!response.headersSent) send(503, {});
      else response.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return server;
};
export const activityGatewayPort = (server: Server): number =>
  (server.address() as AddressInfo).port;
