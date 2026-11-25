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

/** One source per day and category, so a day of screenshots stays a few short entries. */
export const reviewActivitySources = (
  summaries: ScreenshotSummary[],
  start: string,
  end: string,
  offset: number,
): WorkReviewSource[] => {
  const groups = new Map<string, { day: string; category: string; texts: Set<string> }>();
  for (const item of summaries) {
    if (item.summary === UNCLEAR_SUMMARY) continue;
    const day = getDbDateStr(new Date(item.at - offset));
    if (day < start || day > end) continue;
    const key = `${day}:${item.category}`;
    const group = groups.get(key) || { day, category: item.category, texts: new Set() };
    group.texts.add(item.summary);
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => ({
    id: `activity:${key}`,
    day: group.day,
    kind: 'activity' as const,
    // shortcut: keeps the first 1500 characters; a very busy category loses its latest entries.
    text: `${group.category}：${[...group.texts].join('；')}`.slice(0, 1500),
    project: '',
    minutes: 0,
  }));
};
