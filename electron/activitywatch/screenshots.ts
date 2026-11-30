import { app, desktopCapturer, powerMonitor, screen } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, lstatSync } from 'node:fs';
import { appendFile, mkdir, rename, writeFile, statfs, unlink } from 'node:fs/promises';
import { writeSecretFile } from '../secure-file';
import {
  ActivityRecordingState,
  SCREENSHOT_SUMMARY_CATEGORIES,
  ScreenshotSummary,
  ScreenshotTaskContext,
} from '../shared-with-frontend/activity-recording.model';

interface Settings {
  enabled: boolean;
  intervalSeconds: number;
  displayId: string;
  /** Label and size of the chosen display, to find it again after its id changes. */
  displayLabel: string;
  displaySize: string;
  summarize: boolean;
  model: string;
}
interface DisplayInfo {
  id: number;
  label?: string;
  size: { width: number; height: number };
  scaleFactor: number;
}
const sizeOf = (display: DisplayInfo): string =>
  `${display.size.width}x${display.size.height}@${display.scaleFactor}`;
/**
 * Windows renumbers displays after a reboot, sleep or replugging a monitor, so the saved id
 * alone goes stale. Falls back to the same label and size, then to the primary display.
 */
export const pickDisplay = (
  displays: DisplayInfo[],
  primaryId: number | undefined,
  saved: Pick<Settings, 'displayId' | 'displayLabel' | 'displaySize'>,
): { display: DisplayInfo; fallback: boolean } | undefined => {
  const byId = displays.find((item) => String(item.id) === saved.displayId);
  if (byId) return { display: byId, fallback: false };
  const same = displays.filter(
    (item) =>
      !!saved.displayLabel &&
      (item.label || '') === saved.displayLabel &&
      sizeOf(item) === saved.displaySize,
  );
  if (same.length === 1) return { display: same[0], fallback: false };
  const primary =
    displays.find((item) => item.id === primaryId) ||
    (displays.length ? displays[0] : undefined);
  return primary && { display: primary, fallback: true };
};
const defaults: Settings = {
  enabled: false,
  intervalSeconds: 300,
  displayId: '',
  displayLabel: '',
  displaySize: '',
  summarize: false,
  model: '',
};
export type ScreenshotSummarizer = (
  jpeg: Buffer,
  app: string,
  model: string,
  id: string,
  context?: {
    tasks: ScreenshotTaskContext['tasks'];
    previous?: { summary: string; taskId?: string };
  },
) => Promise<{ summary: string; category: string; taskId?: string }>;
const TASK_ID = /^[\w-]{1,100}$/;
export const screenshotTaskContext = (input: unknown): ScreenshotTaskContext => {
  const value = input as Partial<ScreenshotTaskContext> | null;
  if (
    !value ||
    !(
      value.currentTaskId === null ||
      (typeof value.currentTaskId === 'string' && TASK_ID.test(value.currentTaskId))
    ) ||
    !Array.isArray(value.tasks) ||
    value.tasks.length > 50 ||
    !value.tasks.every(
      (task) =>
        !!task &&
        typeof task.id === 'string' &&
        TASK_ID.test(task.id) &&
        typeof task.title === 'string' &&
        task.title.length <= 200 &&
        typeof task.project === 'string' &&
        task.project.length <= 200,
    )
  )
    throw new Error('TASK_CONTEXT');
  return {
    currentTaskId: value.currentTaskId ?? null,
    tasks: value.tasks.map(({ id, title, project }) => ({ id, title, project })),
  };
};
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
    // Settings saved before display matching existed have neither field.
    (value.displayLabel !== undefined &&
      (typeof value.displayLabel !== 'string' || value.displayLabel.length > 200)) ||
    (value.displaySize !== undefined &&
      (typeof value.displaySize !== 'string' || value.displaySize.length > 50)) ||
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
    displayLabel: value.displayLabel ?? '',
    displaySize: value.displaySize ?? '',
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
  updateSummary: (at: unknown, change: unknown) => Promise<void>;
  deleteSummary: (at: unknown) => Promise<void>;
  setTaskContext: (input: unknown) => void;
  linkSummaries: (input: unknown) => Promise<number>;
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
  /** Why the latest capture failed or was skipped; cleared after a saved screenshot. */
  let errorCode: string | undefined;
  let fallbackDisplay = false;
  /** Display actually captured; differs from the saved one while falling back. */
  let activeDisplayId: string | undefined;
  let taskContext: ScreenshotTaskContext = { currentTaskId: null, tasks: [] };
  let previous: { summary: string; taskId?: string } | undefined;
  const config = (): string => join(app.getPath('userData'), 'screenshot-recording.json');
  const folder = (): string => join(root(), 'screenshots');
  const summaryFile = (): string => join(root(), 'screenshot-summaries.jsonl');
  // Appends from capture and rewrites from the work records page must not interleave.
  let fileQueue: Promise<unknown> = Promise.resolve();
  const withFile = <T>(run: () => Promise<T>): Promise<T> => {
    const next = fileQueue.then(run, run);
    fileQueue = next.catch(() => undefined);
    return next;
  };
  type Change = (value: Record<string, unknown>) => Record<string, unknown> | null;
  /** Rewrites the lines whose `at` has a change; returns how many lines changed. */
  const rewriteMany = (changes: Map<number, Change>): Promise<number> =>
    withFile(async () => {
      if (!existsSync(summaryFile())) return 0;
      let found = 0;
      const lines = readFileSync(summaryFile(), 'utf8')
        .split('\n')
        .flatMap((line) => {
          try {
            const value = JSON.parse(line);
            const change = changes.get(value?.at);
            if (!change) return [line];
            const next = change(value);
            if (next === value) return [line];
            found++;
            return next ? [JSON.stringify(next)] : [];
          } catch {
            // Unreadable lines are kept as they are rather than dropped.
            return [line];
          }
        });
      if (!found) return 0;
      const temporary = `${summaryFile()}.${process.pid}.tmp`;
      await writeFile(temporary, lines.join('\n'), { mode: 0o600 });
      await rename(temporary, summaryFile());
      return found;
    });
  const rewrite = async (at: number, change: Change): Promise<void> => {
    if (!(await rewriteMany(new Map([[at, change]])))) throw new Error('SUMMARY_MISSING');
  };
  const validAt = (at: unknown): at is number =>
    typeof at === 'number' && Number.isFinite(at);
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    if (settings.enabled)
      timer = setTimeout(() => {
        void capture();
      }, settings.intervalSeconds * 1000);
  };
  /** Finds the chosen display again and saves a new id for it; also run at startup. */
  const resolveDisplay = (): DisplayInfo | undefined => {
    const picked = pickDisplay(
      screen.getAllDisplays(),
      screen.getPrimaryDisplay?.()?.id,
      settings,
    );
    fallbackDisplay = !!picked?.fallback;
    if (picked && !picked.fallback && String(picked.display.id) !== settings.displayId) {
      // Same monitor under a new id: remember it so the choice survives the next reboot.
      settings = { ...settings, displayId: String(picked.display.id) };
      try {
        writeSecretFile(config(), JSON.stringify(settings), 'screenshot settings');
      } catch {
        /* Capture still works this session; the match is redone next time. */
      }
    }
    activeDisplayId = picked && String(picked.display.id);
    return picked?.display;
  };
  const capture = async (): Promise<void> => {
    const token = generation;
    const initial = state();
    try {
      if (busy) return;
      // Ask the OS each time: a missed unlock event must not stop capture for good.
      const lockedNow = powerMonitor.getSystemIdleState(300) === 'locked';
      if (locked && !lockedNow) locked = false;
      if (locked || lockedNow || !canCapture(initial, Date.now())) return;
      busy = true;
      const display = resolveDisplay();
      if (!display) throw new Error('SCREENSHOT_DISPLAY');
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.min(1920, Math.round(display.size.width * display.scaleFactor)),
          height: Math.min(1920, Math.round(display.size.height * display.scaleFactor)),
        },
      });
      const source =
        sources.find((item) => item.display_id === String(display.id)) ||
        (sources.length === 1 ? sources[0] : undefined);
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
      errorCode = undefined;
      if (settings.summarize && summarize) {
        const appName = initial.sample!.app;
        const width = Math.min(1280, source.thumbnail.getSize().width);
        // A task being timed is the strongest evidence; the AI only links when none is.
        const timed = taskContext.currentTaskId;
        try {
          const result = await summarize(
            source.thumbnail.resize({ width }).toJPEG(70),
            appName,
            settings.model,
            `screenshot-${at}`,
            timed ? undefined : { tasks: taskContext.tasks, previous },
          );
          // Pausing, locking or clearing data during the request discards its result.
          if (token !== generation || !settings.summarize) return;
          const taskId = timed || result.taskId;
          const entry = {
            at,
            app: appName,
            summary: result.summary,
            category: result.category,
            ...(taskId ? { taskId, linkSource: timed ? 'timer' : 'auto' } : {}),
            linkTried: true,
          };
          await withFile(() =>
            appendFile(summaryFile(), JSON.stringify(entry) + '\n', { mode: 0o600 }),
          );
          previous = { summary: result.summary, taskId };
          await unlink(file);
          lastSummaryAt = at;
          summaryError = false;
        } catch {
          // The image stays on disk as an ordinary screenshot; it is not retried.
          summaryError = true;
        }
      }
    } catch (failure) {
      error = true;
      errorCode =
        failure instanceof Error && failure.message.startsWith('SCREENSHOT_')
          ? failure.message
          : 'SCREENSHOT_CAPTURE';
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
      errorCode,
      fallbackDisplay,
      activeDisplayId,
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
                    ...(typeof value.taskId === 'string'
                      ? {
                          taskId: value.taskId,
                          // Links saved before sources existed could only be made by hand.
                          linkSource: ['timer', 'auto', 'manual'].includes(
                            value.linkSource,
                          )
                            ? value.linkSource
                            : 'manual',
                        }
                      : {}),
                    ...(value.linkTried === true ? { linkTried: true } : {}),
                    ...(value.edited === true ? { edited: true } : {}),
                  },
                ]
              : [];
          } catch {
            return [];
          }
        });
    },
    updateSummary: async (at, input) => {
      const change = input as Record<string, unknown> | null;
      if (
        !validAt(at) ||
        !change ||
        typeof change.summary !== 'string' ||
        !change.summary.trim() ||
        change.summary.length > 200 ||
        !SCREENSHOT_SUMMARY_CATEGORIES.includes(String(change.category)) ||
        !(
          change.taskId === null ||
          (typeof change.taskId === 'string' && /^[\w-]{1,100}$/.test(change.taskId))
        )
      )
        throw new Error('SUMMARY_CHANGE');
      await rewrite(at, (value) => ({
        ...value,
        summary: (change.summary as string).trim(),
        category: change.category,
        taskId: change.taskId,
        // Saving from the editor confirms the link, so later batches leave it alone.
        linkSource: change.taskId ? 'manual' : undefined,
        edited: true,
      }));
    },
    setTaskContext: (input) => {
      taskContext = screenshotTaskContext(input);
    },
    linkSummaries: async (input) => {
      if (
        !Array.isArray(input) ||
        input.length > 1000 ||
        !input.every(
          (link) =>
            !!link &&
            validAt(link.at) &&
            (link.taskId === null ||
              (typeof link.taskId === 'string' && TASK_ID.test(link.taskId))),
        )
      )
        throw new Error('SUMMARY_CHANGE');
      // Only fills records that are still unlinked; an existing link is never replaced.
      return rewriteMany(
        new Map(
          (input as { at: number; taskId: string | null }[]).map(({ at, taskId }) => [
            at,
            (value) =>
              typeof value.taskId === 'string'
                ? value
                : taskId
                  ? { ...value, taskId, linkSource: 'auto', linkTried: true }
                  : { ...value, linkTried: true },
          ]),
        ),
      );
    },
    deleteSummary: async (at) => {
      if (!validAt(at)) throw new Error('SUMMARY_CHANGE');
      await rewrite(at, () => null);
    },
    save: (input) => {
      const parsed = screenshotSettings(input);
      const chosen = screen
        .getAllDisplays()
        .find((display) => String(display.id) === parsed.displayId);
      if (parsed.enabled && !chosen) throw new Error('SCREENSHOT_DISPLAY');
      const next = chosen
        ? { ...parsed, displayLabel: chosen.label || '', displaySize: sizeOf(chosen) }
        : parsed;
      errorCode = undefined;
      fallbackDisplay = false;
      activeDisplayId = chosen && String(chosen.id);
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
      // Re-match right away so Settings shows the right display before the first capture.
      if (settings.displayId || settings.displayLabel) resolveDisplay();
      screen.on?.('display-added', () => resolveDisplay());
      screen.on?.('display-removed', () => resolveDisplay());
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
      // before-quit can still be cancelled (e.g. by the close flow); will-quit cannot.
      app.on('will-quit', () => {
        generation++;
        settings.enabled = false;
        if (timer) clearTimeout(timer);
      });
      schedule();
    },
  };
};
