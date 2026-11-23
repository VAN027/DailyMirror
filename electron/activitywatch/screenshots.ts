import { app, desktopCapturer, powerMonitor, screen } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, lstatSync } from 'node:fs';
import { appendFile, mkdir, writeFile, statfs, unlink } from 'node:fs/promises';
import { writeSecretFile } from '../secure-file';
import {
  ActivityRecordingState,
  ScreenshotSummary,
} from '../shared-with-frontend/activity-recording.model';

interface Settings {
  enabled: boolean;
  intervalSeconds: number;
  displayId: string;
  summarize: boolean;
  model: string;
}
const defaults: Settings = {
  enabled: false,
  intervalSeconds: 300,
  displayId: '',
  summarize: false,
  model: '',
};
export type ScreenshotSummarizer = (
  jpeg: Buffer,
  app: string,
  model: string,
  id: string,
) => Promise<{ summary: string; category: string }>;
export const screenshotSettings = (input: unknown): Settings => {
  const value = input as Partial<Settings> | null;
  if (
    !value ||
    typeof value.enabled !== 'boolean' ||
    !Number.isInteger(value.intervalSeconds) ||
    value.intervalSeconds! < 30 ||
    value.intervalSeconds! > 3600 ||
    typeof value.displayId !== 'string' ||
    !/^[\w-]{0,100}$/.test(value.displayId) ||
    // Settings saved before summaries existed have neither field.
    (value.summarize !== undefined && typeof value.summarize !== 'boolean') ||
    (value.model !== undefined &&
      (typeof value.model !== 'string' ||
        value.model.length > 200 ||
        /[\r\n\x00]/.test(value.model)))
  )
    throw new Error('SCREENSHOT_SETTINGS');
  return {
    enabled: value.enabled,
    intervalSeconds: value.intervalSeconds!,
    displayId: value.displayId,
    summarize: value.summarize ?? false,
    model: (value.model ?? '').trim(),
  };
};
export const canCapture = (state: ActivityRecordingState, now: number): boolean =>
  !!(
    state.enabled &&
    !state.paused &&
    state.status === 'recording' &&
    state.sample?.state === 'ok' &&
    now - state.sample.receivedAt >= 0 &&
    now - state.sample.receivedAt < 5000 &&
    Math.abs(now - state.sample.at) < 5000
  );

export const createScreenshotRecorder = (
  root: () => string,
  state: () => ActivityRecordingState,
  summarize?: ScreenshotSummarizer,
): {
  get: () => NonNullable<ActivityRecordingState['screenshots']>;
  save: (input: unknown) => void;
  init: () => void;
  invalidate: () => void;
  summaries: (start: number, end: number) => ScreenshotSummary[];
} => {
  let settings = { ...defaults };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let locked = false;
  let generation = 0;
  let lastSavedAt: number | undefined;
  let error = false;
  let lastSummaryAt: number | undefined;
  let summaryError = false;
  const config = (): string => join(app.getPath('userData'), 'screenshot-recording.json');
  const folder = (): string => join(root(), 'screenshots');
  const summaryFile = (): string => join(root(), 'screenshot-summaries.jsonl');
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    if (settings.enabled)
      timer = setTimeout(() => {
        void capture();
      }, settings.intervalSeconds * 1000);
  };
  const capture = async (): Promise<void> => {
    const token = generation;
    const initial = state();
    try {
      if (
        busy ||
        locked ||
        !canCapture(initial, Date.now()) ||
        powerMonitor.getSystemIdleState(300) === 'locked'
      )
        return;
      busy = true;
      const display = screen
        .getAllDisplays()
        .find((item) => String(item.id) === settings.displayId);
      if (!display) throw new Error('SCREENSHOT_DISPLAY');
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.min(1920, Math.round(display.size.width * display.scaleFactor)),
          height: Math.min(1920, Math.round(display.size.height * display.scaleFactor)),
        },
      });
      const source = sources.find((item) => item.display_id === settings.displayId);
      if (!source || source.thumbnail.isEmpty()) throw new Error('SCREENSHOT_CAPTURE');
      if (
        token !== generation ||
        locked ||
        !settings.enabled ||
        !canCapture(state(), Date.now()) ||
        state().sample?.app !== initial.sample?.app
      )
        return;
      const directory = folder();
      if (existsSync(directory) && lstatSync(directory).isSymbolicLink())
        throw new Error('SCREENSHOT_PATH');
      await mkdir(directory, { recursive: true });
      const disk = await statfs(directory);
      if (disk.bavail * disk.bsize < 100 * 1024 * 1024)
        throw new Error('SCREENSHOT_DISK');
      if (
        token !== generation ||
        locked ||
        !settings.enabled ||
        !canCapture(state(), Date.now())
      )
        return;
      const at = Date.now();
      const file = join(
        directory,
        `${new Date(at).toISOString().replace(/[:.]/g, '-')}.jpg`,
      );
      await writeFile(file, source.thumbnail.toJPEG(85), { flag: 'wx' });
      lastSavedAt = at;
      error = false;
      if (settings.summarize && summarize) {
        const appName = initial.sample!.app;
        const width = Math.min(1280, source.thumbnail.getSize().width);
        try {
          const result = await summarize(
            source.thumbnail.resize({ width }).toJPEG(70),
            appName,
            settings.model,
            `screenshot-${at}`,
          );
          // Pausing, locking or clearing data during the request discards its result.
          if (token !== generation || !settings.summarize) return;
          await appendFile(
            summaryFile(),
            JSON.stringify({ at, app: appName, ...result }) + '\n',
            { mode: 0o600 },
          );
          await unlink(file);
          lastSummaryAt = at;
          summaryError = false;
        } catch {
          // The image stays on disk as an ordinary screenshot; it is not retried.
          summaryError = true;
        }
      }
    } catch {
      error = true;
    } finally {
      busy = false;
      if (token === generation) schedule();
    }
  };
  return {
    invalidate: () => {
      generation++;
      schedule();
    },
    get: () => ({
      ...settings,
      path: folder(),
      lastSavedAt,
      error,
      lastSummaryAt,
      summaryError,
    }),
    summaries: (start, end) => {
      // shortcut: reads the whole file per request; split it by month if it grows past a few MB.
      if (!existsSync(summaryFile())) return [];
      return readFileSync(summaryFile(), 'utf8')
        .split('\n')
        .flatMap((line) => {
          try {
            const value = JSON.parse(line);
            return typeof value?.at === 'number' &&
              value.at >= start &&
              value.at < end &&
              typeof value.app === 'string' &&
              typeof value.summary === 'string' &&
              typeof value.category === 'string'
              ? [
                  {
                    at: value.at,
                    app: value.app,
                    summary: value.summary,
                    category: value.category,
                  },
                ]
              : [];
          } catch {
            return [];
          }
        });
    },
    save: (input) => {
      const next = screenshotSettings(input);
      if (
        next.enabled &&
        !screen.getAllDisplays().some((display) => String(display.id) === next.displayId)
      )
        throw new Error('SCREENSHOT_DISPLAY');
      writeSecretFile(config(), JSON.stringify(next), 'screenshot settings');
      settings = next;
      error = false;
      generation++;
      schedule();
    },
    init: () => {
      try {
        if (existsSync(config()))
          settings = screenshotSettings(JSON.parse(readFileSync(config(), 'utf8')));
      } catch {
        settings = { ...defaults };
        error = true;
      }
      const lock = (): void => {
        locked = true;
        generation++;
        schedule();
      };
      const unlock = (): void => {
        locked = false;
        generation++;
        schedule();
      };
      powerMonitor.on('lock-screen', lock);
      powerMonitor.on('suspend', lock);
      powerMonitor.on('unlock-screen', unlock);
      powerMonitor.on('resume', unlock);
      app.on('before-quit', () => {
        generation++;
        settings.enabled = false;
        if (timer) clearTimeout(timer);
      });
      schedule();
    },
  };
};
