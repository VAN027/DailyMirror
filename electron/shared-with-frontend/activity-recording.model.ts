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
export interface ScreenshotSummary {
  at: number;
  app: string;
  summary: string;
  category: string;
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
  annotate(id: string, annotation: ActivityAnnotation): Promise<void>;
  export(): Promise<void>;
  clear(): Promise<ActivityRecordingState>;
  openFolder(): Promise<void>;
  chooseDirectory(): Promise<ActivityRecordingState>;
}
