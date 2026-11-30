export interface WorkReviewSource {
  id: string;
  day: string;
  /** activity: screenshot summaries merged into one time segment of the same work. */
  kind: 'completed' | 'progress' | 'pending' | 'note' | 'review' | 'activity';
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
  /** Up to three next-step suggestions; `suggestion` mirrors the first for older drafts. */
  suggestions?: WorkReviewItem[];
  /** Observation reports: themes the time went into, each "title：what was done". */
  focus?: WorkReviewItem[];
  /** Observation reports: progress visible in the records. */
  outcomes?: WorkReviewItem[];
}

export interface WorkReviewRequest {
  id: string;
  start: string;
  end: string;
  sources: WorkReviewSource[];
  language: string;
  /** Optional wording preference from the selected report template. */
  style?: string;
  /** 1–3, defaults to 1. */
  maxSuggestions?: number;
  /** observe: what the period was spent on, built from work records rather than task status. */
  mode?: 'tasks' | 'observe';
}

export type WorkReviewResult =
  | { status: 'ok'; draft: WorkReviewDraft }
  | { status: 'disabled' }
  | { status: 'error'; error: import('./ai-settings.model').AiError };
