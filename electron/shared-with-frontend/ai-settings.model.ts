export interface AiSettingsState {
  enabled: boolean;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  storageAvailable: boolean;
}

export interface AiSettingsUpdate {
  enabled: boolean;
  baseUrl: string;
  model: string;
  /** Omit to keep the saved key; an empty string explicitly removes it. */
  apiKey?: string;
}

export interface AiVoiceSchedule {
  date: string | null;
  time: string | null;
  remind: boolean;
  deadlineDate?: string | null;
  deadlineTime?: string | null;
}

export interface AiVoiceDraft extends AiVoiceSchedule {
  title: string;
  needsTimeConfirmation: boolean;
  sourceText?: string;
  requestedReminder?: boolean;
  needsReview?: boolean;
}

export interface AiVoiceRequest {
  id: string;
  text: string;
  today: string;
  timeZone?: string;
  /** Only the schedule is sent; the existing task title stays on this device. */
  existingSchedule?: AiVoiceSchedule;
}

export type AiError =
  | 'CONFIG'
  | 'STORAGE'
  | 'AUTH'
  | 'PROVIDER'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'INVALID_RESULT'
  | 'CANCELLED';
export type AiVoiceResult =
  | { status: 'ok'; draft: AiVoiceDraft; drafts?: AiVoiceDraft[] }
  | { status: 'disabled' }
  | { status: 'error'; error: AiError };
export type AiTestResult = { ok: true } | { ok: false; error: AiError };
export interface AiSummaryMatchRequest {
  id: string;
  tasks: { id: string; title: string; project: string }[];
  /** One line per screenshot summary, e.g. "09:10 编码 修测试". */
  summaries: string[];
}
/** matches[i] is the task id for summaries[i], or null when none fits. */
export type AiSummaryMatchResult =
  | { status: 'ok'; matches: (string | null)[] }
  | { status: 'disabled' }
  | { status: 'error'; error: AiError };
