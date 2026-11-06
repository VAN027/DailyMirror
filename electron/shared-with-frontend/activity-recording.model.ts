export interface ActivityRecordingSettings {
  enabled: boolean;
  paused: boolean;
  excludedApps: string[];
}
export interface ActivityRecordingState extends ActivityRecordingSettings {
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
export interface ActivityDay {
  slices: ActivitySlice[];
  truncated: boolean;
  annotations?: Record<string, ActivityAnnotation>;
}
export type ActivityRecordingRequest =
  | { type: 'state' }
  | { type: 'settings'; settings: ActivityRecordingSettings }
  | { type: 'day'; start: number; end: number }
  | { type: 'annotate'; id: string; annotation: ActivityAnnotation }
  | { type: 'export' }
  | { type: 'clear' }
  | { type: 'folder' }
  | { type: 'directory' };
export interface ActivityRecordingApi {
  getState(): Promise<ActivityRecordingState>;
  saveSettings(settings: ActivityRecordingSettings): Promise<ActivityRecordingState>;
  getDay(start: number, end: number): Promise<ActivityDay>;
  annotate(id: string, annotation: ActivityAnnotation): Promise<void>;
  export(): Promise<void>;
  clear(): Promise<ActivityRecordingState>;
  openFolder(): Promise<void>;
  chooseDirectory(): Promise<ActivityRecordingState>;
}
