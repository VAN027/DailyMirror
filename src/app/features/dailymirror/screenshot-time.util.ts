import {
  ActivitySlice,
  ScreenshotSummary,
} from '../../../../electron/shared-with-frontend/activity-recording.model';
import { Task } from '../tasks/task.model';

export interface TaskTimeEstimate {
  ms: number;
  from: number;
  to: number;
  samples: string[];
}
export interface TaskTimeSuggestion extends TaskTimeEstimate {
  task: Task;
  current: number;
  delta: number;
}
const MINUTE = 60000;

/**
 * Splits active (non-idle) time among screenshot summaries: each one covers half an
 * interval on either side, cut at the midpoint to its neighbours so nothing counts twice.
 * Slices the user linked to a task by hand count fully for that task instead.
 */
/**
 * The span each summary stands for: half an interval on either side, cut at the midpoint
 * to its neighbours so no moment belongs to two records. Same order as `summaries`.
 */
export const summarySpans = (
  summaries: ScreenshotSummary[],
  intervalMs: number,
): { start: number; end: number }[] => {
  const half = intervalMs / 2;
  const times = summaries.map((item) => item.at).sort((a, b) => a - b);
  return summaries.map(({ at }) => {
    const index = times.indexOf(at);
    return {
      start: Math.max(at - half, index ? (times[index - 1] + at) / 2 : -Infinity),
      end: Math.min(
        at + half,
        index < times.length - 1 ? (at + times[index + 1]) / 2 : Infinity,
      ),
    };
  });
};

export const estimateTaskTime = (
  summaries: ScreenshotSummary[],
  matches: (string | null)[],
  slices: ActivitySlice[],
  intervalMs: number,
): Map<string, TaskTimeEstimate> => {
  const result = new Map<string, TaskTimeEstimate>();
  const add = (
    taskId: string,
    ms: number,
    from: number,
    to: number,
    text?: string,
  ): void => {
    const entry = result.get(taskId) || { ms: 0, from, to, samples: [] };
    entry.ms += ms;
    entry.from = Math.min(entry.from, from);
    entry.to = Math.max(entry.to, to);
    if (text && entry.samples.length < 2 && !entry.samples.includes(text))
      entry.samples.push(text);
    result.set(taskId, entry);
  };
  const active = slices.filter((slice) => slice.afk === false);
  for (const slice of active)
    if (slice.annotation?.taskId)
      add(slice.annotation.taskId, slice.end - slice.start, slice.start, slice.end);
  const free = active.filter((slice) => !slice.annotation?.taskId);
  const spans = summarySpans(summaries, intervalMs);
  summaries.forEach((summary, index) => {
    const task = matches[index];
    if (!task) return;
    const { start, end } = spans[index];
    let ms = 0;
    for (const slice of free)
      ms += Math.max(0, Math.min(end, slice.end) - Math.max(start, slice.start));
    if (ms > 0) add(task, ms, start, end, summary.summary);
  });
  return result;
};

/** Whole minutes an estimate adds on top of tracked time; 0 when under five minutes. */
export const missingTime = (estimateMs: number, current: number): number => {
  const delta = Math.round((estimateMs - current) / MINUTE) * MINUTE;
  return delta >= 5 * MINUTE ? delta : 0;
};

/** Only adds time: tasks already tracked within five minutes of the estimate are left alone. */
export const taskTimeSuggestions = (
  estimates: Map<string, TaskTimeEstimate>,
  tasks: Task[],
  day: string,
): TaskTimeSuggestion[] =>
  tasks.flatMap((task) => {
    const estimate = estimates.get(task.id);
    if (!estimate) return [];
    const current = task.timeSpentOnDay?.[day] || 0;
    const delta = missingTime(estimate.ms, current);
    return delta ? [{ ...estimate, task, current, delta }] : [];
  });

/** Active time per summary category. Hand links belong to tasks, not categories, so they are ignored. */
export const categoryTime = (
  summaries: ScreenshotSummary[],
  slices: ActivitySlice[],
  intervalMs: number,
): Map<string, number> => {
  const result = new Map<string, number>();
  estimateTaskTime(
    summaries,
    summaries.map((item) => item.category),
    slices.map((slice) => ({ ...slice, annotation: undefined })),
    intervalMs,
  ).forEach((value, key) => result.set(key, value.ms));
  return result;
};
