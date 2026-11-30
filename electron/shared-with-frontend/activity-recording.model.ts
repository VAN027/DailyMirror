export interface ActivityRecordingSettings {
  enabled: boolean;
  paused: boolean;
  excludedApps: string[];
}
export interface ActivityRecordingState extends ActivityRecordingSettings {
  sample?: {
    app: string;
    at: number;
    receivedAt: number;
    state: 'ok' | 'excluded' | 'unknown' | 'locked';
  };
  screenshots?: {
    enabled: boolean;
    intervalSeconds: number;
    displayId: string;
    summarize?: boolean;
    model?: string;
    path: string;
    lastSavedAt?: number;
    error: boolean;
    /** SCREENSHOT_DISPLAY, SCREENSHOT_CAPTURE, SCREENSHOT_DISK or SCREENSHOT_PATH. */
    errorCode?: string;
    /** The chosen display was not found, so the primary display is captured instead. */
    fallbackDisplay?: boolean;
    /** Display id actually being captured right now. */
    activeDisplayId?: string;
    lastSummaryAt?: number;
    summaryError?: boolean;
  };
  displays?: { id: string; label: string }[];
  available: boolean;
  status: 'off' | 'starting' | 'recording' | 'paused' | 'error';
  dataPath: string;
}
export interface ActivityAnnotation {
  taskId: string | null;
  note: string;
}
export interface ActivitySlice {
  id: string;
  app: string;
  start: number;
  end: number;
  afk: boolean | null;
  annotation?: ActivityAnnotation;
}
export const SCREENSHOT_SUMMARY_CATEGORIES: readonly string[] = [
  '编码',
  '文档',
  '沟通',
  '会议',
  '资料',
  '设计',
  '其他',
];
/** What the AI writes when a screenshot shows nothing recognisable; such records are skipped. */
export const UNCLEAR_SUMMARY = '无法判断';
export interface ScreenshotSummary {
  at: number;
  app: string;
  summary: string;
  category: string;
  /** Task this record belongs to; time estimates and reviews use it instead of asking the AI. */
  taskId?: string;
  /** timer: tracked at capture; auto: judged by the AI; manual: set by hand. */
  linkSource?: 'timer' | 'auto' | 'manual';
  /** Linking was already attempted (at capture or in a batch); unset only on older records. */
  linkTried?: boolean;
  edited?: boolean;
}
/** Tasks the AI may pick from while summarizing a screenshot; pushed by the renderer. */
export interface ScreenshotTaskContext {
  currentTaskId: string | null;
  tasks: { id: string; title: string; project: string }[];
}
export interface ScreenshotSummaryChange {
  summary: string;
  category: string;
  taskId: string | null;
}
export interface ActivityDay {
  slices: ActivitySlice[];
  truncated: boolean;
  annotations?: Record<string, ActivityAnnotation>;
  summaries?: ScreenshotSummary[];
}
export type ActivityRecordingRequest =
  | { type: 'state' }
  | { type: 'names'; apps: string[] }
  | {
      type: 'screenshots';
      enabled: boolean;
      intervalSeconds: number;
      displayId: string;
      summarize: boolean;
      model: string;
    }
  | { type: 'screenshot-folder' }
  | { type: 'settings'; settings: ActivityRecordingSettings }
  | { type: 'day'; start: number; end: number }
  | { type: 'summaries'; start: number; end: number }
  | { type: 'summary-update'; at: number; change: ScreenshotSummaryChange }
  | { type: 'summary-delete'; at: number }
  | { type: 'task-context'; context: ScreenshotTaskContext }
  | { type: 'summary-links'; links: { at: number; taskId: string | null }[] }
  | { type: 'annotate'; id: string; annotation: ActivityAnnotation }
  | { type: 'export' }
  | { type: 'clear' }
  | { type: 'folder' }
  | { type: 'directory' };
export interface ActivityRecordingApi {
  getState(): Promise<ActivityRecordingState>;
  getAppNames(apps: string[]): Promise<Record<string, string>>;
  saveScreenshots(
    enabled: boolean,
    intervalSeconds: number,
    displayId: string,
    summarize: boolean,
    model: string,
  ): Promise<ActivityRecordingState>;
  openScreenshotFolder(): Promise<void>;
  saveSettings(settings: ActivityRecordingSettings): Promise<ActivityRecordingState>;
  getDay(start: number, end: number): Promise<ActivityDay>;
  getSummaries(start: number, end: number): Promise<ScreenshotSummary[]>;
  updateSummary(at: number, change: ScreenshotSummaryChange): Promise<void>;
  deleteSummary(at: number): Promise<void>;
  setTaskContext(context: ScreenshotTaskContext): Promise<void>;
  linkSummaries(links: { at: number; taskId: string | null }[]): Promise<number>;
  annotate(id: string, annotation: ActivityAnnotation): Promise<void>;
  export(): Promise<void>;
  clear(): Promise<ActivityRecordingState>;
  openFolder(): Promise<void>;
  chooseDirectory(): Promise<ActivityRecordingState>;
}
