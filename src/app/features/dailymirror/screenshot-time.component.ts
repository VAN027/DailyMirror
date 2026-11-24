import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe, formatDate } from '@angular/common';
import { MatButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { ScreenshotSummary } from '../../../../electron/shared-with-frontend/activity-recording.model';
import { DateService } from '../../core/date/date.service';
import { DialogConfirmComponent } from '../../ui/dialog-confirm/dialog-confirm.component';
import { MsToStringPipe } from '../../ui/duration/ms-to-string.pipe';
import { T } from '../../t.const';
import { ProjectService } from '../project/project.service';
import { Task } from '../tasks/task.model';
import { TaskService } from '../tasks/task.service';
import { WorklogService } from '../worklog/worklog.service';
import { activityPeriod } from './activity-overview.util';
import { ActivityRecordingService } from './activity-recording.service';
import {
  estimateTaskTime,
  TaskTimeEstimate,
  TaskTimeSuggestion,
  taskTimeSuggestions,
} from './screenshot-time.util';

// Keeps each request under the main process limits of 200 lines and 100 KB.
const CHUNK = 100;

@Component({
  selector: 'dm-screenshot-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MatButton, MsToStringPipe, TranslatePipe],
  styles: [
    `
      :host {
        display: block;
        margin: 0 auto 16px;
        max-width: 1080px;
      }
      .bar,
      .row {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
      }
      .bar {
        padding: 8px 0;
      }
      .row {
        padding: 6px 0;
        border-bottom: 1px solid var(--divider-color);
      }
      .row > div {
        flex: 1;
        min-width: 0;
      }
      .muted {
        color: var(--text-color-muted);
        font-size: 12px;
      }
      .row .muted {
        display: block;
      }
      .spacer {
        flex: 1;
      }
    `,
  ],
  template: `
    @if (available) {
      @if (suggestions().length) {
        <div class="bar">
          <span>{{
            T.DM.TIME_ESTIMATE.FOUND
              | translate
                : {
                    count: count(),
                    tasks: suggestions().length,
                    time: (total() | msToString),
                  }
          }}</span>
          <span class="spacer"></span>
          <button
            mat-flat-button
            color="primary"
            [disabled]="busy()"
            (click)="adopt(suggestions())"
          >
            {{ T.DM.TIME_ESTIMATE.ADOPT_ALL | translate }}
          </button>
        </div>
        @for (item of suggestions(); track item.task.id) {
          <div class="row">
            <div>
              {{ item.task.title }}
              <span class="muted"
                >{{ item.from | date: 'HH:mm' }}–{{ item.to | date: 'HH:mm' }} ·
                {{ item.samples.join('；') }}</span
              >
            </div>
            <span class="muted"
              >{{ item.current | msToString }} →
              {{ item.current + item.delta | msToString }}</span
            >
            <button
              mat-stroked-button
              [disabled]="busy()"
              (click)="adopt([item])"
            >
              +{{ item.delta | msToString }} {{ T.DM.TIME_ESTIMATE.ADOPT | translate }}
            </button>
          </div>
        }
        <p class="muted">{{ T.DM.TIME_ESTIMATE.HINT | translate }}</p>
      } @else {
        <div class="bar">
          <button
            mat-stroked-button
            [disabled]="busy()"
            (click)="estimate()"
          >
            {{
              (busy() ? T.DM.TIME_ESTIMATE.RUNNING : T.DM.TIME_ESTIMATE.ESTIMATE)
                | translate
            }}
          </button>
        </div>
      }
      @if (status()) {
        <p
          class="muted"
          role="status"
        >
          {{ status() | translate }}
        </p>
      }
    }
  `,
})
export class ScreenshotTimeComponent {
  readonly T = T;
  readonly day = input.required<string>();
  readonly tasks = input<Task[]>([]);
  private readonly _activity = inject(ActivityRecordingService);
  private readonly _taskService = inject(TaskService);
  private readonly _projects = inject(ProjectService);
  private readonly _date = inject(DateService);
  private readonly _dialog = inject(MatDialog);
  private readonly _worklog = inject(WorklogService);
  readonly available = this._activity.available && !!window.ea?.matchScreenshotSummaries;
  readonly busy = signal(false);
  readonly status = signal('');
  readonly count = signal(0);
  private readonly _estimates = signal<Map<string, TaskTimeEstimate> | null>(null);
  // Parent tasks only show the sum of their subtasks, so time is never written to them.
  private readonly _candidates = computed(() =>
    this.tasks().filter((task) => !task.subTaskIds.length),
  );
  // Recomputed from live task data, so an adopted row disappears on its own.
  readonly suggestions = computed<TaskTimeSuggestion[]>(() => {
    const estimates = this._estimates();
    return estimates
      ? taskTimeSuggestions(estimates, this._candidates(), this.day())
      : [];
  });
  readonly total = computed(() =>
    this.suggestions().reduce((sum, item) => sum + item.delta, 0),
  );
  private _generation = 0;

  constructor() {
    effect(() => {
      this.day();
      untracked(() => {
        ++this._generation;
        this._estimates.set(null);
        this.status.set('');
      });
    });
  }

  async estimate(): Promise<void> {
    if (this.busy()) return;
    const generation = ++this._generation;
    const day = this.day();
    this.busy.set(true);
    this.status.set('');
    try {
      const { start, end } = activityPeriod(day, 1, this._date.getStartOfNextDayDiffMs());
      const [summaries, activity] = await Promise.all([
        this._activity.summaries(start, end),
        this._activity.day(start, end),
        this._activity.refresh(),
      ]);
      if (generation !== this._generation) return;
      const useful = summaries.filter((item) => item.summary !== '无法判断');
      const tasks = this._candidates().slice(0, 200);
      if (!useful.length || !tasks.length) {
        this.status.set(T.DM.TIME_ESTIMATE.EMPTY);
        return;
      }
      // Records linked by hand on the work records page are not sent to the AI.
      const matches: (string | null)[] = useful.map((item) => item.taskId || null);
      const pending = useful.flatMap((item, index) => (item.taskId ? [] : [index]));
      if (pending.length) {
        const confirmed = await firstValueFrom(
          this._dialog
            .open(DialogConfirmComponent, {
              data: {
                title: T.DM.TIME_ESTIMATE.ESTIMATE,
                message: T.DM.TIME_ESTIMATE.CONSENT,
              },
            })
            .afterClosed(),
        );
        if (!confirmed || generation !== this._generation) return;
        const projects = new Map(
          this._projects.list().map((project) => [project.id, project.title]),
        );
        const list = tasks.map((task) => ({
          id: task.id,
          title: task.title.slice(0, 200),
          project: (projects.get(task.projectId || '') || '').slice(0, 200),
        }));
        for (let index = 0; index < pending.length; index += CHUNK) {
          const chunk = pending.slice(index, index + CHUNK);
          const result = await window.ea.matchScreenshotSummaries({
            id: crypto.randomUUID(),
            tasks: list,
            summaries: chunk.map((position) => this._line(useful[position])),
          });
          if (generation !== this._generation) return;
          if (result.status !== 'ok') {
            this.status.set(
              result.status === 'disabled'
                ? T.DM.WORK_REVIEW.AI_DISABLED
                : T.DM.TIME_ESTIMATE.ERROR,
            );
            return;
          }
          chunk.forEach(
            (position, offset) => (matches[position] = result.matches[offset]),
          );
        }
      }
      const interval =
        (this._activity.state()?.screenshots?.intervalSeconds ?? 300) * 1000;
      this.count.set(useful.length);
      this._estimates.set(estimateTaskTime(useful, matches, activity.slices, interval));
      if (!this.suggestions().length) this.status.set(T.DM.TIME_ESTIMATE.NONE);
    } catch {
      if (generation === this._generation) this.status.set(T.DM.TIME_ESTIMATE.ERROR);
    } finally {
      if (generation === this._generation) this.busy.set(false);
    }
  }

  async adopt(items: TaskTimeSuggestion[]): Promise<void> {
    if (this.busy()) return;
    const day = this.day();
    this.busy.set(true);
    try {
      for (const item of items) {
        // Re-read the task: it may have been timed or edited since the estimate.
        const task = this._candidates().find((entry) => entry.id === item.task.id);
        const current = task?.timeSpentOnDay?.[day] || 0;
        const delta = Math.round((item.ms - current) / 60000) * 60000;
        if (!task || delta < 5 * 60000) continue;
        await this._taskService.updateEverywhere(task.id, {
          timeSpentOnDay: { ...task.timeSpentOnDay, [day]: current + delta },
        });
      }
      this._worklog.refreshWorklog();
      this.status.set(T.DM.TIME_ESTIMATE.ADOPTED);
    } catch {
      this.status.set(T.DM.WORK_REVIEW.SAVE_ERROR);
    } finally {
      this.busy.set(false);
    }
  }

  private _line(item: ScreenshotSummary): string {
    return `${formatDate(item.at, 'HH:mm', 'en')} ${item.category} ${item.summary}`.slice(
      0,
      300,
    );
  }
}
