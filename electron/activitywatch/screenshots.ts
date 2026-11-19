import { app, desktopCapturer, powerMonitor, screen } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, lstatSync } from 'node:fs';
import { mkdir, writeFile, statfs } from 'node:fs/promises';
import { writeSecretFile } from '../secure-file';
import { ActivityRecordingState } from '../shared-with-frontend/activity-recording.model';

interface Settings {
  enabled: boolean;
  intervalSeconds: number;
  displayId: string;
}
const defaults: Settings = { enabled: false, intervalSeconds: 300, displayId: '' };
export const screenshotSettings = (input: unknown): Settings => {
  const value = input as Partial<Settings> | null;
  if (
    !value ||
    typeof value.enabled !== 'boolean' ||
    !Number.isInteger(value.intervalSeconds) ||
    value.intervalSeconds! < 30 ||
    value.intervalSeconds! > 3600 ||
    typeof value.displayId !== 'string' ||
    !/^[\w-]{0,100}$/.test(value.displayId)
  )
    throw new Error('SCREENSHOT_SETTINGS');
  return {
    enabled: value.enabled,
    intervalSeconds: value.intervalSeconds!,
    displayId: value.displayId,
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
): {
  get: () => NonNullable<ActivityRecordingState['screenshots']>;
  save: (input: unknown) => void;
  init: () => void;
  invalidate: () => void;
} => {
  let settings = { ...defaults };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let locked = false;
  let generation = 0;
  let lastSavedAt: number | undefined;
  let error = false;
  const config = (): string => join(app.getPath('userData'), 'screenshot-recording.json');
  const folder = (): string => join(root(), 'screenshots');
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
      await writeFile(
        join(directory, `${new Date(at).toISOString().replace(/[:.]/g, '-')}.jpg`),
        source.thumbnail.toJPEG(85),
        { flag: 'wx' },
      );
      lastSavedAt = at;
      error = false;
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
    get: () => ({ ...settings, path: folder(), lastSavedAt, error }),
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
