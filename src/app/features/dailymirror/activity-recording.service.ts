import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TaskService } from '../tasks/task.service';
import { ProjectService } from '../project/project.service';
import { Task } from '../tasks/task.model';
import { IS_ELECTRON } from '../../app.constants';
import {
  ActivityAnnotation,
  ActivityDay,
  ActivityRecordingSettings,
  ActivityRecordingState,
  ScreenshotSummary,
  ScreenshotSummaryChange,
  ScreenshotTaskContext,
} from '../../../../electron/shared-with-frontend/activity-recording.model';

@Injectable({ providedIn: 'root' })
export class ActivityRecordingService {
  readonly available = IS_ELECTRON && !!window.ea?.activityRecording;
  readonly state = signal<ActivityRecordingState | null>(null);
  readonly failed = signal(false);
  private readonly _tasks = inject(TaskService);
  private readonly _projects = inject(ProjectService);
  // Web and mobile builds record nothing, so they never subscribe to the task store here.
  private readonly _allTasks = this.available
    ? toSignal(this._tasks.allTasks$, { initialValue: [] as Task[] })
    : signal<Task[]>([]);
  private _pushTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    if (!this.available) return;
    // Keeps the recorder's candidate tasks current so each capture can link itself.
    effect(() => {
      const context = this.taskContext();
      untracked(() => {
        clearTimeout(this._pushTimer);
        this._pushTimer = setTimeout(() => {
          void window.ea.activityRecording.setTaskContext(context).catch(() => undefined);
        }, 1000);
      });
    });
  }

  /** Unfinished leaf tasks, most recently timed first, at most 50. */
  taskContext(): ScreenshotTaskContext {
    const projects = new Map(
      this._projects.list().map((project) => [project.id, project.title]),
    );
    const lastDay = (task: { timeSpentOnDay?: Record<string, number> }): string =>
      Object.keys(task.timeSpentOnDay || {})
        .sort()
        .pop() || '';
    const tasks = this._allTasks()
      .filter((task) => !task.isDone && !task.subTaskIds.length)
      .sort(
        (a, b) =>
          lastDay(b).localeCompare(lastDay(a)) || (b.created || 0) - (a.created || 0),
      )
      .slice(0, 50)
      .map((task) => ({
        id: task.id,
        title: task.title.slice(0, 200),
        project: (projects.get(task.projectId || '') || '').slice(0, 200),
      }));
    return { currentTaskId: this._tasks.currentTaskId() ?? null, tasks };
  }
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
  async linkSummaries(links: { at: number; taskId: string | null }[]): Promise<number> {
    return window.ea.activityRecording.linkSummaries(links);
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
