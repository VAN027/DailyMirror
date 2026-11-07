import {
  WorkReviewDraft,
  WorkReviewSource,
} from '../../../../electron/shared-with-frontend/work-review.model';
import { Task } from '../tasks/task.model';
import { activityPeriod } from './activity-overview.util';
import { getDbDateStr } from '../../util/get-db-date-str';

export type ReviewRange = 'day' | 'week' | 'lastWeek';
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
}

export const reviewPeriod = (
  day: string,
  range: ReviewRange,
): { start: string; end: string } => {
  if (range === 'day') return { start: day, end: day };
  const date = new Date(`${day}T12:00:00`);
  date.setDate(
    date.getDate() - ((date.getDay() + 6) % 7) - (range === 'lastWeek' ? 7 : 0),
  );
  const start = getDbDateStr(date);
  date.setDate(date.getDate() + 6);
  return { start, end: getDbDateStr(date) };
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
