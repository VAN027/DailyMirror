import { Injectable, signal } from '@angular/core';
import { IS_ELECTRON } from '../../app.constants';
import {
  ActivityAnnotation,
  ActivityDay,
  ActivityRecordingSettings,
  ActivityRecordingState,
  ScreenshotSummary,
  ScreenshotSummaryChange,
} from '../../../../electron/shared-with-frontend/activity-recording.model';

@Injectable({ providedIn: 'root' })
export class ActivityRecordingService {
  readonly available = IS_ELECTRON && !!window.ea?.activityRecording;
  readonly state = signal<ActivityRecordingState | null>(null);
  readonly failed = signal(false);
  async refresh(): Promise<void> {
    if (!this.available) return;
    try {
      this.state.set(await window.ea.activityRecording.getState());
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }
  async save(settings: ActivityRecordingSettings): Promise<void> {
    try {
      this.state.set(await window.ea.activityRecording.saveSettings(settings));
      this.failed.set(false);
    } catch {
      this.failed.set(true);
      await this.refresh();
      this.failed.set(true);
    }
  }
  async day(start: number, end: number): Promise<ActivityDay> {
    return window.ea.activityRecording.getDay(start, end);
  }
  async summaries(start: number, end: number): Promise<ScreenshotSummary[]> {
    return window.ea.activityRecording.getSummaries(start, end);
  }
  async updateSummary(at: number, change: ScreenshotSummaryChange): Promise<void> {
    return window.ea.activityRecording.updateSummary(at, change);
  }
  async deleteSummary(at: number): Promise<void> {
    return window.ea.activityRecording.deleteSummary(at);
  }
  async annotate(id: string, annotation: ActivityAnnotation): Promise<void> {
    return window.ea.activityRecording.annotate(id, annotation);
  }
  async clear(): Promise<void> {
    this.state.set(await window.ea.activityRecording.clear());
  }
  async export(): Promise<void> {
    await window.ea.activityRecording.export();
  }
  async openFolder(): Promise<void> {
    await window.ea.activityRecording.openFolder();
  }
  async chooseDirectory(): Promise<void> {
    this.state.set(await window.ea.activityRecording.chooseDirectory());
    this.failed.set(false);
  }
  async saveScreenshots(
    enabled: boolean,
    intervalSeconds: number,
    displayId: string,
    summarize: boolean,
    model: string,
  ): Promise<void> {
    this.state.set(
      await window.ea.activityRecording.saveScreenshots(
        enabled,
        intervalSeconds,
        displayId,
        summarize,
        model,
      ),
    );
  }
  async openScreenshotFolder(): Promise<void> {
    await window.ea.activityRecording.openScreenshotFolder();
  }
}
