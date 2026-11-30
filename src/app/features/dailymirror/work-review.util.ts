import {
  WorkReviewDraft,
  WorkReviewSource,
} from '../../../../electron/shared-with-frontend/work-review.model';
import {
  ScreenshotSummary,
  UNCLEAR_SUMMARY,
} from '../../../../electron/shared-with-frontend/activity-recording.model';
import { Task } from '../tasks/task.model';
import { activityPeriod } from './activity-overview.util';
import { getDbDateStr } from '../../util/get-db-date-str';

export type ReviewRange = 'day' | 'week' | 'lastWeek' | 'month' | 'lastMonth';
export type ReviewKind = 'day' | 'week' | 'month';
export const reviewKind = (range: ReviewRange): ReviewKind =>
  range === 'day' ? 'day' : range === 'week' || range === 'lastWeek' ? 'week' : 'month';
export const reviewKey = (range: ReviewRange, start: string): string =>
  `${reviewKind(range)}:${start}`;
export interface ReviewNote {
  id: string;
  day: string;
  text: string;
  project: string;
  start: string;
  end: string;
}
export interface SavedWorkReview {
  key: string;
  start: string;
  end: string;
  draft: WorkReviewDraft;
  sources: WorkReviewSource[];
  confirmed: boolean;
  updated: number;
  suggestionTaskId?: string;
  /** Suggestion texts the user confirmed as tasks; only these appear in copied reports. */
  acceptedSuggestions?: string[];
}

export const reviewPeriod = (
  day: string,
  range: ReviewRange,
): { start: string; end: string } => {
  if (range === 'day') return { start: day, end: day };
  const date = new Date(`${day}T12:00:00`);
  if (range === 'month' || range === 'lastMonth') {
    const first = new Date(
      date.getFullYear(),
      date.getMonth() - (range === 'lastMonth' ? 1 : 0),
      1,
      12,
    );
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12);
    return { start: getDbDateStr(first), end: getDbDateStr(last) };
  }
  date.setDate(
    date.getDate() - ((date.getDay() + 6) % 7) - (range === 'lastWeek' ? 7 : 0),
  );
  const start = getDbDateStr(date);
  date.setDate(date.getDate() + 6);
  return { start, end: getDbDateStr(date) };
};

export const periodDays = (start: string, end: string): string[] => {
  const days: string[] = [];
  const date = new Date(`${start}T12:00:00`);
  for (let day = start; day <= end && days.length < 62; day = getDbDateStr(date)) {
    days.push(day);
    date.setDate(date.getDate() + 1);
  }
  return days;
};

export const reviewTaskSources = (
  tasks: Task[],
  start: string,
  end: string,
  offset: number,
  projects: Map<string, string>,
): WorkReviewSource[] => {
  const sources: WorkReviewSource[] = [];
  const first = activityPeriod(start, 1, offset).start;
  const last = activityPeriod(end, 1, offset).end;
  for (const task of new Map(tasks.map((entry) => [entry.id, entry])).values()) {
    if (task.subTaskIds.length) continue;
    const completed =
      task.isDone && !!task.doneOn && task.doneOn >= first && task.doneOn < last;
    const spent = Object.entries(task.timeSpentOnDay || {}).filter(
      ([day]) => day >= start && day <= end,
    );
    const ms = spent.reduce((sum, [, value]) => sum + value, 0);
    const due = task.dueWithTime
      ? getDbDateStr(new Date(task.dueWithTime - offset))
      : task.dueDay;
    const pending = !task.isDone && !!due && due >= start && due <= end;
    if (!completed && !ms && !pending) continue;
    sources.push({
      id: `task:${task.id}`,
      day: completed
        ? getDbDateStr(new Date(task.doneOn! - offset))
        : spent.find(([, value]) => value > 0)?.[0] || due!,
      kind: completed ? 'completed' : ms ? 'progress' : 'pending',
      text: task.title,
      project: projects.get(task.projectId || '') || '',
      minutes: Math.round(ms / 60000),
    });
  }
  return sources;
};

export const localReviewDraft = (sources: WorkReviewSource[]): WorkReviewDraft => {
  const items = (kind: WorkReviewSource['kind']): WorkReviewDraft['completed'] =>
    sources
      .filter((source) => source.kind === kind)
      .map((source) => ({ text: source.text, sourceIds: [source.id] }));
  return {
    intro: '',
    completed: items('completed'),
    progress: items('progress'),
    pending: items('pending'),
    suggestion: null,
  };
};

export const reviewNoteSource = (note: ReviewNote): WorkReviewSource => ({
  id: `note:${note.id}`,
  day: note.day,
  kind: 'note',
  text: note.text,
  project: note.project,
  minutes: 0,
});

/**
 * Work records merged into time segments: consecutive records with the same task (or, when
 * unlinked, the same category) within 15 minutes become one line such as
 * "14:41–15:27 [文档] 查看泳道图；核对节点". Long periods keep the longest segments.
 */
export const reviewActivitySources = (
  summaries: ScreenshotSummary[],
  start: string,
  end: string,
  offset: number,
  options: {
    intervalMs?: number;
    tasks?: Map<string, { title: string; project: string }>;
    maxSegments?: number;
  } = {},
): WorkReviewSource[] => {
  const interval = options.intervalMs ?? 300000;
  const time = (at: number): string => new Date(at).toTimeString().slice(0, 5);
  const segments: {
    day: string;
    key: string;
    category: string;
    taskId?: string;
    from: number;
    to: number;
    texts: string[];
  }[] = [];
  for (const item of [...summaries].sort((a, b) => a.at - b.at)) {
    if (item.summary === UNCLEAR_SUMMARY) continue;
    const day = getDbDateStr(new Date(item.at - offset));
    if (day < start || day > end) continue;
    const key = item.taskId ? `task:${item.taskId}` : `cat:${item.category}`;
    const last = segments[segments.length - 1];
    if (last && last.day === day && last.key === key && item.at - last.to <= 15 * 60000) {
      last.to = item.at;
      if (!last.texts.includes(item.summary)) last.texts.push(item.summary);
    } else
      segments.push({
        day,
        key,
        category: item.category,
        taskId: item.taskId,
        from: item.at,
        to: item.at,
        texts: [item.summary],
      });
  }
  const minutes = (segment: (typeof segments)[number]): number =>
    Math.max(1, Math.round((segment.to - segment.from + interval) / 60000));
  // shortcut: keeps the longest segments when a long period exceeds the request size.
  const limit = options.maxSegments ?? 300;
  const kept = new Set(
    segments.length > limit
      ? [...segments].sort((a, b) => minutes(b) - minutes(a)).slice(0, limit)
      : segments,
  );
  return segments
    .filter((segment) => kept.has(segment))
    .map((segment) => {
      const task = segment.taskId ? options.tasks?.get(segment.taskId) : undefined;
      const text = `${time(segment.from)}–${time(segment.to + interval)} [${segment.category}] ${segment.texts.join('；')}`;
      return {
        id: `activity:${segment.from}`,
        day: segment.day,
        kind: 'activity' as const,
        text: `${text}${task ? ` → ${task.title}` : ''}`.slice(0, 600),
        project: task?.project || '',
        minutes: minutes(segment),
      };
    });
};

/** Gaps of 30 minutes or more between records, within the recorded span. */
export const recordGaps = (
  summaries: ScreenshotSummary[],
  intervalMs: number,
): { from: number; to: number }[] => {
  const times = summaries.map((item) => item.at).sort((a, b) => a - b);
  const gaps: { from: number; to: number }[] = [];
  for (let index = 1; index < times.length; index++)
    if (times[index] - times[index - 1] - intervalMs >= 30 * 60000)
      gaps.push({ from: times[index - 1] + intervalMs, to: times[index] });
  return gaps;
};
