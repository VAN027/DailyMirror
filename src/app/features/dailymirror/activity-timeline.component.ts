import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  ElementRef,
} from '@angular/core';
import { DatePipe, formatDate } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatOption } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { interval } from 'rxjs';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DateService } from '../../core/date/date.service';
import { LazyChartComponent } from '../metric/lazy-chart/lazy-chart.component';
import type { ChartData, ChartOptions } from 'chart.js';
import { GlobalThemeService } from '../../core/theme/global-theme.service';
import { msToString } from '../../ui/duration/ms-to-string.pipe';
import { TranslateService } from '@ngx-translate/core';
import {
  activityPeriod,
  ActivityRangeDays,
  summarizeActivity,
} from './activity-overview.util';
import { TaskService } from '../tasks/task.service';
import {
  ActivitySlice,
  ActivityAnnotation,
} from '../../../../electron/shared-with-frontend/activity-recording.model';
import { ActivityRecordingService } from './activity-recording.service';
import { T } from '../../t.const';

@Component({
  selector: 'dm-activity-timeline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSelect,
    MatOption,
    TranslatePipe,
    LazyChartComponent,
  ],
  styleUrl: './activity-timeline.component.scss',
  templateUrl: './activity-timeline.component.html',
})
export class ActivityTimelineComponent {
  readonly T = T;
  readonly recorder = inject(ActivityRecordingService);
  private readonly _date = inject(DateService);
  private readonly _destroy = inject(DestroyRef);
  private readonly _theme = inject(GlobalThemeService);
  private readonly _host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly _translate = inject(TranslateService);
  readonly day = input.required<string>();
  readonly days = input<ActivityRangeDays>(1);
  readonly taskTime = input(0);
  readonly tasks = toSignal(inject(TaskService).allTasks$, { initialValue: [] });
  readonly taskMap = computed(
    () => new Map(this.tasks().map((task) => [task.id, task.title])),
  );
  readonly slices = signal<ActivitySlice[]>([]);
  readonly annotations = signal<Record<string, ActivityAnnotation>>({});
  readonly loading = signal(false);
  readonly unavailable = signal(!this.recorder.available);
  readonly saving = signal(false);
  readonly failed = signal(false);
  readonly truncated = signal(false);
  readonly editing = signal('');
  readonly selectedId = signal('');
  readonly showAllApps = signal(false);
  readonly period = computed(() =>
    activityPeriod(this.day(), this.days(), this._date.getStartOfNextDayDiffMs()),
  );
  readonly summary = computed(() => summarizeActivity(this.slices(), this.period()));
  readonly apps = computed(() => {
    this._theme.isDarkTheme();
    const style = getComputedStyle(this._host.nativeElement);
    return this.summary().apps.map((app) => {
      if (!this._colors.has(app.app))
        this._colors.set(app.app, this._tokens[this._colors.size % this._tokens.length]);
      const token = this._colors.get(app.app)!;
      return {
        ...app,
        color: `var(${token})`,
        canvasColor: style.getPropertyValue(token).trim(),
      };
    });
  });
  readonly visibleApps = computed(() =>
    this.showAllApps() ? this.apps() : this.apps().slice(0, 6),
  );
  readonly daySlices = computed(() =>
    this.summary()
      .slices.filter((slice) => slice.end > this.period().dayStart)
      .map((slice) => {
        const start = Math.max(slice.start, this.period().dayStart);
        const id =
          start === slice.start ? slice.id : `${slice.id.split(':')[0]}:${start}`;
        return {
          ...slice,
          id,
          start,
          annotation:
            this.annotations()[id] ?? (id === slice.id ? slice.annotation : undefined),
          left:
            ((Math.max(slice.start, this.period().dayStart) - this.period().dayStart) /
              (this.period().end - this.period().dayStart)) *
            100,
          width:
            ((slice.end - Math.max(slice.start, this.period().dayStart)) /
              (this.period().end - this.period().dayStart)) *
            100,
          color: this.apps().find((app) => app.app === slice.app)?.color,
        };
      }),
  );
  readonly selected = computed(
    () =>
      this.daySlices().find((slice) => slice.id === this.selectedId()) ??
      this.daySlices()[0],
  );
  readonly ticks = computed(() =>
    Array.from({ length: 7 }, (_, index) => {
      const offset = ((this.period().end - this.period().dayStart) * index) / 6;
      return this.period().dayStart + offset;
    }),
  );
  readonly chart = computed((): ChartData => {
    const apps = this.apps();
    const scale = this.days() === 1 ? 60000 : 3600000;
    const datasets = apps.slice(0, 6).map((app) => ({
      label: app.app,
      data: app.buckets.map((value) => value / scale),
      backgroundColor: app.canvasColor,
    }));
    if (apps.length > 6)
      datasets.push({
        label: this._translate.instant(T.DM.ACTIVITY.OTHER_APPS),
        data: this.period().buckets.map(
          (_, index) =>
            apps.slice(6).reduce((total, app) => total + app.buckets[index], 0) / scale,
        ),
        backgroundColor: getComputedStyle(this._host.nativeElement)
          .getPropertyValue('--text-color-muted')
          .trim(),
      });
    return {
      labels: this.period().buckets.map((bucket) =>
        formatDate(bucket.start, this.days() === 1 ? 'HH:mm' : 'MM/dd', 'en'),
      ),
      datasets,
    };
  });
  readonly chartOptions = computed((): ChartOptions => {
    this._theme.isDarkTheme();
    const style = getComputedStyle(this._host.nativeElement);
    const color = style.getPropertyValue('--text-color').trim();
    const grid = style.getPropertyValue('--extra-border-color').trim();
    const scale = this.days() === 1 ? 60000 : 3600000;
    return {
      animation: false,
      scales: {
        x: { stacked: true, ticks: { color }, grid: { color: grid } },
        y: {
          stacked: true,
          beginAtZero: true,
          max: this.days() === 1 ? 60 : undefined,
          ticks: { color },
          grid: { color: grid },
          title: {
            display: true,
            color,
            text: this._translate.instant(
              this.days() === 1 ? T.DM.ACTIVITY.MINUTES : T.DM.ACTIVITY.HOURS,
            ),
          },
        },
      },
      plugins: {
        legend: { labels: { color } },
        tooltip: {
          callbacks: {
            label: (context) =>
              `${context.dataset.label}: ${this.duration(Number(context.raw) * scale)}`,
          },
        },
      },
    };
  });
  private readonly _tokens = [
    '--palette-primary-500',
    '--palette-accent-500',
    '--color-success',
    '--color-warning',
    '--palette-primary-300',
    '--palette-accent-300',
  ];
  private readonly _colors = new Map<string, string>();
  taskId: string | null = null;
  note = '';
  private _generation = 0;
  constructor() {
    effect(() => {
      const day = this.day();
      this.days();
      untracked(() => {
        this.editing.set('');
        this.selectedId.set('');
        this.slices.set([]);
        void this.load(day);
      });
    });
    interval(30000)
      .pipe(takeUntilDestroyed(this._destroy))
      .subscribe(() => {
        if (!this.editing() && this.days() === 1 && this.day() === this._date.todayStr())
          void this.load();
      });
  }
  duration(ms: number): string {
    return msToString(ms, true, true) || '0m';
  }
  async load(day = this.day()): Promise<void> {
    if (!this.recorder.available || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    const generation = ++this._generation;
    this.loading.set(true);
    try {
      await this.recorder.refresh();
      if (generation !== this._generation || this._destroy.destroyed) return;
      this.unavailable.set(this.recorder.state()?.available === false);
      if (this.unavailable()) return;
      const { start, end } = this.period();
      const result = await this.recorder.day(start, end);
      if (generation !== this._generation || this._destroy.destroyed) return;
      this.slices.set(result.slices);
      this.annotations.set(result.annotations ?? {});
      this.truncated.set(result.truncated);
      this.failed.set(false);
    } catch {
      if (generation === this._generation && !this._destroy.destroyed)
        this.failed.set(true);
    } finally {
      if (generation === this._generation && !this._destroy.destroyed)
        this.loading.set(false);
    }
  }
  selectSlice(slice: ActivitySlice): void {
    if (this.saving()) return;
    this.selectedId.set(slice.id);
    this.editing.set('');
  }
  stepSelection(delta: number, event?: KeyboardEvent): void {
    const index = this.daySlices().findIndex((slice) => slice.id === this.selected()?.id);
    const next = this.daySlices()[index + delta];
    if (!next) return;
    this.selectSlice(next);
    if (event) {
      event.preventDefault();
      const current = event.currentTarget as HTMLElement;
      const sibling =
        delta > 0 ? current.nextElementSibling : current.previousElementSibling;
      if (sibling instanceof HTMLElement) sibling.focus();
    }
  }
  edit(slice: ActivitySlice): void {
    if (this.saving()) return;
    this.editing.set(slice.id);
    this.taskId = slice.annotation?.taskId ?? null;
    this.note = slice.annotation?.note ?? '';
  }
  async save(slice: ActivitySlice): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    const annotation = { taskId: this.taskId, note: this.note };
    try {
      await this.recorder.annotate(slice.id, annotation);
      this.annotations.update((notes) => ({ ...notes, [slice.id]: annotation }));
      this.slices.update((rows) =>
        rows.map((row) => (row.id === slice.id ? { ...row, annotation } : row)),
      );
      this.editing.set('');
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    } finally {
      this.saving.set(false);
    }
  }
}
