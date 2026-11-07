export interface WorkReviewSource {
  id: string;
  day: string;
  kind: 'completed' | 'progress' | 'pending' | 'note' | 'review';
  text: string;
  project: string;
  minutes: number;
}

export interface WorkReviewItem {
  text: string;
  sourceIds: string[];
}

export interface WorkReviewDraft {
  intro: string;
  completed: WorkReviewItem[];
  progress: WorkReviewItem[];
  pending: WorkReviewItem[];
  suggestion: WorkReviewItem | null;
}

export interface WorkReviewRequest {
  id: string;
  start: string;
  end: string;
  sources: WorkReviewSource[];
  language: string;
}

export type WorkReviewResult =
  | { status: 'ok'; draft: WorkReviewDraft }
  | { status: 'disabled' }
  | { status: 'error'; error: import('./ai-settings.model').AiError };
