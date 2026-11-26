import { app, dialog, ipcMain, IpcMainInvokeEvent, shell } from 'electron';
import { getAppNames } from './activitywatch/app-names';
import { createScreenshotRecorder } from './activitywatch/screenshots';
import { summarizeScreenshot } from './ai-settings';
import { screen } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { createInterface } from 'readline';
import { existsSync, readFileSync, mkdirSync, lstatSync } from 'fs';
import { join, dirname, basename, isAbsolute } from 'path';
import { getWin } from './main-window';
import { writeSecretFile } from './secure-file';
import {
  ACTIVITY_DIRECTORY_NAME,
  activityDirectoryTarget,
  assertActivityDirectory,
  copyActivityDirectory,
  clearActivityDirectory,
} from './activitywatch/data-directory';
import { IPC } from './shared-with-frontend/ipc-events.const';
import {
  ActivityAnnotation,
  ActivityDay,
  ActivityRecordingSettings,
  ActivityRecordingState,
} from './shared-with-frontend/activity-recording.model';
import { activityTimeline, ActivityGap, AwEvent } from './activitywatch/timeline';
import {
  activityGatewayPort,
  createActivityGateway,
  safeAppName,
} from './activitywatch/gateway';

interface LocalActivityData extends ActivityRecordingSettings {
  dataDirectory?: string;
  annotations: Record<string, ActivityAnnotation>;
  gaps: ActivityGap[];
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
let data: LocalActivityData | undefined;
let supervisor: ChildProcess | undefined;
let gateway: Server | undefined;
let upstream = '';
let phase: ActivityRecordingState['status'] = 'off';
let stopping = false;
let starting: Promise<void> | undefined;
let serial: Promise<unknown> = Promise.resolve();
let allowQuit = false;
let sample: ActivityRecordingState['sample'];
const screenshots = createScreenshotRecorder(
  () => {
    assertActivityDirectory(dataRoot(), defaultDataRoot());
    return dataRoot();
  },
  () => activityState(),
  summarizeScreenshot,
);
const configFile = (): string => join(app.getPath('userData'), 'activity-recording.json');
const resourceRoot = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, 'activitywatch')
    : join(__dirname, '../build/activitywatch-runtime');
const settingsValid = (value: unknown): value is ActivityRecordingSettings =>
  record(value) &&
  typeof value.enabled === 'boolean' &&
  typeof value.paused === 'boolean' &&
  Array.isArray(value.excludedApps) &&
  value.excludedApps.length <= 100 &&
  value.excludedApps.every(
    (name) =>
      typeof name === 'string' &&
      name.length > 0 &&
      name.length <= 200 &&
      !/[\\/\x00-\x1f]/.test(name),
  );
const load = (): LocalActivityData => {
  if (data) return data;
  if (existsSync(configFile())) {
    const value: unknown = JSON.parse(readFileSync(configFile(), 'utf8'));
    if (
      !settingsValid(value) ||
      !record(value) ||
      !(
        value.dataDirectory === undefined ||
        (typeof value.dataDirectory === 'string' &&
          isAbsolute(value.dataDirectory) &&
          basename(value.dataDirectory) === ACTIVITY_DIRECTORY_NAME)
      ) ||
      !record(value.annotations) ||
      !Array.isArray(value.gaps) ||
      !value.gaps.every(
        (gap) =>
          record(gap) &&
          typeof gap.start === 'number' &&
          Number.isFinite(gap.start) &&
          (gap.end === null || (typeof gap.end === 'number' && Number.isFinite(gap.end))),
      )
    )
      throw new Error('ACTIVITY_CONFIG');
    data = value as unknown as LocalActivityData;
  } else {
    data = {
      enabled: false,
      paused: false,
      excludedApps: [],
      annotations: {},
      gaps: [],
    };
  }
  return data;
};
const persist = (): void => {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeSecretFile(configFile(), JSON.stringify(load()), 'activity settings');
};
const defaultDataRoot = (): string =>
  join(app.getPath('userData'), ACTIVITY_DIRECTORY_NAME);
const dataRoot = (): string => load().dataDirectory ?? defaultDataRoot();
const available = (): boolean =>
  process.platform === 'win32' &&
  existsSync(join(resourceRoot(), 'aw-runtime', 'aw-runtime.exe'));
export const activityState = (): ActivityRecordingState => {
  const value = load();
  return {
    enabled: value.enabled,
    paused: value.paused,
    excludedApps: [...value.excludedApps],
    available: available(),
    dataPath: dataRoot(),
    sample,
    screenshots: screenshots.get(),
    displays: screen.getAllDisplays().map((display, index) => ({
      id: String(display.id),
      label: `${display.label || `Display ${index + 1}`} · ${display.size.width}×${display.size.height}${
        display.id === screen.getPrimaryDisplay().id ? ' · 主' : ''
      }`,
    })),
    status:
      phase === 'error' || phase === 'starting'
        ? phase
        : !value.enabled
          ? 'off'
          : value.paused
            ? 'paused'
            : phase,
  };
};
const pauseGap = (): void => {
  const gaps = load().gaps;
  if (!gaps.length || gaps[gaps.length - 1].end !== null) {
    gaps.push({ start: Date.now(), end: null });
    persist();
  }
};
const resumeGap = (): void => {
  const gaps = load().gaps;
  if (gaps.length && gaps[gaps.length - 1].end === null) {
    gaps[gaps.length - 1].end = Date.now();
    persist();
  }
};
export const stopActivityRecording = async (): Promise<void> => {
  screenshots.invalidate();
  sample = undefined;
  stopping = true;
  const child = supervisor;
  supervisor = undefined;
  if (gateway) {
    gateway.closeAllConnections();
    gateway.close();
    gateway = undefined;
  }
  if (child && child.exitCode === null) {
    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        child.kill();
        resolveStop();
      }, 7000);
      child.once('close', () => {
        clearTimeout(timer);
        resolveStop();
      });
      child.stdin?.end('stop\n');
    });
  }
  upstream = '';
  phase = 'off';
  stopping = false;
};
const freePort = async (): Promise<number> => {
  const listener = createServer();
  return new Promise((resolvePort, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = (listener.address() as AddressInfo).port;
      listener.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
};
const ensureService = async (): Promise<void> => {
  if (starting) return starting;
  if (supervisor && upstream) return;
  starting = (async () => {
    if (!available()) throw new Error('ACTIVITY_UNAVAILABLE');
    assertActivityDirectory(dataRoot(), defaultDataRoot());
    phase = 'starting';
    for (const folder of ['config/aw-client', 'data/aw-client', 'cache/client_locks']) {
      mkdirSync(join(dataRoot(), folder), { recursive: true });
    }
    writeSecretFile(
      join(dataRoot(), 'config/aw-client/aw-client.toml'),
      '[client]\ncommit_interval = 1\n',
      'activity client settings',
    );
    const port = await freePort();
    upstream = `http://127.0.0.1:${port}`;
    gateway = await createActivityGateway(
      upstream,
      load().excludedApps,
      (name, at, excluded) => {
        sample = {
          app: name,
          at,
          receivedAt: Date.now(),
          state: excluded
            ? 'excluded'
            : !name || name.toLowerCase() === 'unknown'
              ? 'unknown'
              : name.toLowerCase() === 'lockapp.exe'
                ? 'locked'
                : 'ok',
        };
      },
    );
    const watcherPort = String(activityGatewayPort(gateway));
    const component = (
      name: string,
      args: string[],
    ): { exe: string; args: string[] } => ({
      exe: join(resourceRoot(), 'aw-runtime', 'aw-runtime.exe'),
      args: [name, ...args],
    });
    const components = [
      component('server', ['--host', '127.0.0.1', '--port', String(port)]),
    ];
    if (load().enabled && !load().paused) {
      components.push(
        component('window', [
          '--host',
          '127.0.0.1',
          '--port',
          watcherPort,
          '--exclude-title',
          '--poll-time',
          '1',
        ]),
      );
      components.push(component('afk', ['--host', '127.0.0.1', '--port', watcherPort]));
    }
    const helper = app.isPackaged
      ? join(process.resourcesPath, 'activitywatch-supervisor.ps1')
      : join(__dirname, 'activitywatch/supervisor.ps1');
    const child = spawn(
      join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: {
          ...process.env,
          DAILYMIRROR_ACTIVITY_ROOT: dataRoot(),
          DAILYMIRROR_EXCLUDED_APPS: JSON.stringify(load().excludedApps),
          LOG_LEVEL: 'WARNING',
        },
      },
    );
    supervisor = child;
    const lines = createInterface({ input: child.stdout! });
    child.on('error', () => {
      if (!stopping) phase = 'error';
    });
    child.on('close', () => {
      lines.close();
      if (supervisor === child) {
        supervisor = undefined;
        upstream = '';
        if (!stopping) {
          phase = 'error';
          pauseGap();
        }
      }
    });
    child.stdin?.on('error', () => undefined);
    child.stdin?.write(JSON.stringify({ components }) + '\n');
    await new Promise<void>((ready, reject) => {
      const timer = setTimeout(() => reject(new Error('ACTIVITY_START')), 15000);
      child.once('error', () => {
        clearTimeout(timer);
        reject(new Error('ACTIVITY_START'));
      });
      child.once('close', () => {
        clearTimeout(timer);
        reject(new Error('ACTIVITY_START'));
      });
      lines.on('line', (line) => {
        if (line.length > 4096) return;
        try {
          const message = JSON.parse(line);
          if (message.state === 'started') {
            clearTimeout(timer);
            ready();
          } else if (message.state === 'error') {
            clearTimeout(timer);
            reject(new Error('ACTIVITY_START'));
          }
        } catch {
          /* Ignore non-protocol output without logging it. */
        }
      });
    });
    let healthy = false;
    for (let attempt = 0; attempt < 40 && supervisor === child; attempt++) {
      try {
        const response = await fetch(`${upstream}/api/0/info`, {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) {
          healthy = true;
          break;
        }
      } catch {
        /* Server is still starting. */
      }
      await new Promise<void>((done) => setTimeout(done, 250));
    }
    if (!healthy || supervisor !== child) throw new Error('ACTIVITY_START');
    phase = load().enabled ? (load().paused ? 'paused' : 'recording') : 'off';
    if (phase === 'recording') resumeGap();
  })()
    .catch(async () => {
      await stopActivityRecording();
      phase = 'error';
      throw new Error('ACTIVITY_START');
    })
    .finally(() => {
      starting = undefined;
    });
  return starting;
};
const awEvents = async (
  kind: 'window' | 'afk',
  start: number,
  end: number,
): Promise<{ events: AwEvent[]; truncated: boolean }> => {
  const events: AwEvent[] = [];
  let cursor = end;
  let truncated = false;
  for (let page = 0; page < 100; page++) {
    const query = new URLSearchParams({
      start: new Date(Math.max(0, start - 604800000)).toISOString(),
      end: new Date(cursor).toISOString(),
      limit: '1000',
    });
    const result = await fetch(
      `${upstream}/api/0/buckets/dailymirror-${kind}/events?${query}`,
      { signal: AbortSignal.timeout(10000) },
    );
    if (result.status === 404) break;
    if (!result.ok) throw new Error('ACTIVITY_READ');
    const list: unknown = await result.json();
    if (!Array.isArray(list)) throw new Error('ACTIVITY_READ');
    for (const item of list) {
      if (
        record(item) &&
        typeof item.id === 'number' &&
        Number.isSafeInteger(item.id) &&
        typeof item.timestamp === 'string' &&
        typeof item.duration === 'number' &&
        record(item.data)
      ) {
        events.push({
          id: item.id,
          timestamp: item.timestamp,
          duration: item.duration,
          data:
            kind === 'window'
              ? { app: safeAppName(item.data.app) }
              : { status: item.data.status },
        });
      }
    }
    if (list.length < 1000) break;
    const oldest = Math.min(
      ...list.map((item) =>
        record(item) && typeof item.timestamp === 'string'
          ? Date.parse(item.timestamp)
          : NaN,
      ),
    );
    if (!Number.isFinite(oldest) || oldest >= cursor) throw new Error('ACTIVITY_READ');
    cursor = oldest;
    if (page === 99) truncated = true;
  }
  return {
    events: [...new Map(events.map((event) => [event.id, event])).values()],
    truncated,
  };
};
export const readActivityDay = async (
  start: number,
  end: number,
): Promise<ActivityDay> => {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end - start > 32 * 86400000
  )
    throw new Error('ACTIVITY_RANGE');
  assertActivityDirectory(dataRoot(), defaultDataRoot());
  if (!load().enabled && !existsSync(dataRoot())) return { slices: [], truncated: false };
  await ensureService();
  const [windows, afk] = await Promise.all([
    awEvents('window', start, end),
    awEvents('afk', start, end),
  ]);
  return {
    slices: activityTimeline(windows.events, afk.events, load().gaps, start, end).map(
      (slice) => ({ ...slice, annotation: load().annotations[slice.id] }),
    ),
    truncated: windows.truncated || afk.truncated,
    annotations: { ...load().annotations },
    summaries: screenshots.summaries(start, end),
  };
};
export const saveActivitySettings = async (
  value: unknown,
): Promise<ActivityRecordingState> => {
  if (!settingsValid(value)) throw new Error('ACTIVITY_SETTINGS');
  pauseGap();
  await stopActivityRecording();
  Object.assign(load(), {
    enabled: value.enabled,
    paused: value.paused,
    excludedApps: [
      ...new Set(value.excludedApps.map((name) => name.trim()).filter(Boolean)),
    ],
  });
  persist();
  if (value.enabled) await ensureService();
  return activityState();
};
const annotate = (id: unknown, annotation: unknown): void => {
  if (
    typeof id !== 'string' ||
    !/^\d+:\d+(?:\.\d+)?$/.test(id) ||
    id.length > 80 ||
    !record(annotation) ||
    !(
      annotation.taskId === null ||
      (typeof annotation.taskId === 'string' && /^[\w-]{1,100}$/.test(annotation.taskId))
    ) ||
    typeof annotation.note !== 'string' ||
    annotation.note.length > 2000
  )
    throw new Error('ACTIVITY_ANNOTATION');
  load().annotations[id] = {
    taskId: annotation.taskId as string | null,
    note: annotation.note,
  };
  persist();
};
const clearData = async (): Promise<void> => {
  const answer = await dialog.showMessageBox(getWin()!, {
    type: 'warning',
    buttons: ['取消', '清除并暂停'],
    defaultId: 0,
    cancelId: 0,
    message:
      '清除当前活动目录的全部记录、关联说明及屏幕截图？任务和计时数据不会删除。此前更换目录时保留的旧副本不会清除。',
  });
  if (answer.response !== 1) return;
  pauseGap();
  await stopActivityRecording();
  load().paused = true;
  persist();
  clearActivityDirectory(dataRoot(), defaultDataRoot());
  load().annotations = {};
  load().gaps = [];
  load().paused = true;
  persist();
};
const chooseDirectory = async (): Promise<ActivityRecordingState> => {
  const selected = await dialog.showOpenDialog(getWin()!, {
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: dirname(dataRoot()),
  });
  if (selected.canceled || !selected.filePaths.length) return activityState();
  const source = dataRoot();
  assertActivityDirectory(source, defaultDataRoot());
  const target = activityDirectoryTarget(source, selected.filePaths[0]);
  if (target === source) return activityState();
  pauseGap();
  await stopActivityRecording();
  load().paused = true;
  persist();
  await copyActivityDirectory(source, target);
  const previous = load().dataDirectory;
  load().dataDirectory = target;
  try {
    persist();
  } catch {
    load().dataDirectory = previous;
    throw new Error('ACTIVITY_DIRECTORY_SAVE');
  }
  return activityState();
};
const exportData = async (): Promise<void> => {
  assertActivityDirectory(dataRoot(), defaultDataRoot());
  if (!existsSync(dataRoot())) return;
  await ensureService();
  const [windows, afk] = await Promise.all([
    awEvents('window', 0, Date.now()),
    awEvents('afk', 0, Date.now()),
  ]);
  if (windows.truncated || afk.truncated) throw new Error('ACTIVITY_EXPORT_LIMIT');
  const output = await dialog.showSaveDialog(getWin()!, {
    defaultPath: 'DailyMirror-activities.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (output.canceled || !output.filePath) return;
  writeSecretFile(
    output.filePath,
    JSON.stringify(
      {
        version: 1,
        slices: activityTimeline(
          windows.events,
          afk.events,
          load().gaps,
          0,
          Date.now(),
        ).map((slice) => ({ ...slice, annotation: load().annotations[slice.id] })),
        annotations: load().annotations,
        summaries: screenshots.summaries(0, Infinity),
      },
      null,
      2,
    ),
    'activity export',
  );
};
export const initActivityRecording = (): void => {
  ipcMain.handle(
    IPC.ACTIVITY_RECORDING,
    async (event: IpcMainInvokeEvent, request: unknown) => {
      const contents = getWin()?.webContents;
      if (event.sender !== contents || event.senderFrame !== contents?.mainFrame)
        throw new Error('ACTIVITY_SENDER');
      await app.whenReady();
      if (!record(request)) throw new Error('ACTIVITY_REQUEST');
      if (request.type === 'names') return getAppNames(request.apps);
      // Only updates memory, so it must not wait behind slow serial operations.
      if (request.type === 'task-context')
        return screenshots.setTaskContext(request.context);
      const run = async (): Promise<unknown> => {
        switch (request.type) {
          case 'state':
            return activityState();
          case 'screenshots':
            screenshots.save(request);
            return activityState();
          case 'screenshot-folder': {
            const directory = screenshots.get().path;
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            if (existsSync(directory) && lstatSync(directory).isSymbolicLink())
              throw new Error('SCREENSHOT_PATH');
            mkdirSync(directory, { recursive: true });
            if (await shell.openPath(directory)) throw new Error('SCREENSHOT_FOLDER');
            return;
          }
          case 'settings':
            return saveActivitySettings(request.settings);
          case 'day':
            return readActivityDay(request.start as number, request.end as number);
          case 'summaries':
            if (
              typeof request.start !== 'number' ||
              typeof request.end !== 'number' ||
              !(request.end > request.start)
            )
              throw new Error('ACTIVITY_RANGE');
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            // Read straight from the summary file; no need to start the recorder.
            return screenshots.summaries(request.start, request.end);
          case 'summary-update':
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            return screenshots.updateSummary(request.at, request.change);
          case 'summary-delete':
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            return screenshots.deleteSummary(request.at);
          case 'summary-links':
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            return screenshots.linkSummaries(request.links);
          case 'annotate':
            annotate(request.id, request.annotation);
            return;
          case 'export':
            await exportData();
            return;
          case 'clear':
            await clearData();
            return activityState();
          case 'folder':
            assertActivityDirectory(dataRoot(), defaultDataRoot());
            if (existsSync(dataRoot())) await shell.openPath(dataRoot());
            return;
          case 'directory':
            return chooseDirectory();
          default:
            throw new Error('ACTIVITY_REQUEST');
        }
      };
      const result = serial.then(run, run);
      serial = result.catch(() => undefined);
      return result;
    },
  );
  void app.whenReady().then(() => {
    screenshots.init();
    serial = serial
      .then(async () => {
        if (load().enabled) await ensureService();
      })
      .catch(() => {
        phase = 'error';
      });
  });
  app.on('before-quit', (event) => {
    if (allowQuit || (!supervisor && !starting)) return;
    event.preventDefault();
    pauseGap();
    void serial
      .catch(() => undefined)
      .then(() => stopActivityRecording())
      .finally(() => {
        allowQuit = true;
        app.quit();
      });
  });
};
