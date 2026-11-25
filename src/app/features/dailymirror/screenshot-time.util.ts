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
  const order = summaries
    .map((summary, index) => ({ summary, task: matches[index] }))
    .sort((a, b) => a.summary.at - b.summary.at);
  order.forEach(({ summary, task }, index) => {
    if (!task) return;
    const half = intervalMs / 2;
    const start = Math.max(
      summary.at - half,
      index ? (order[index - 1].summary.at + summary.at) / 2 : -Infinity,
    );
    const end = Math.min(
      summary.at + half,
      index < order.length - 1
        ? (summary.at + order[index + 1].summary.at) / 2
        : Infinity,
    );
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
