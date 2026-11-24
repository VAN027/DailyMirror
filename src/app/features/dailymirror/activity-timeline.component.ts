import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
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
import { interval, firstValueFrom } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { DialogPromptComponent } from '../../ui/dialog-prompt/dialog-prompt.component';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DateService } from '../../core/date/date.service';
import { LazyChartComponent } from '../metric/lazy-chart/lazy-chart.component';
import type { ChartData, ChartOptions } from 'chart.js';
import { GlobalThemeService } from '../../core/theme/global-theme.service';
import { msToString } from '../../ui/duration/ms-to-string.pipe';
import { TranslateService } from '@ngx-translate/core';
import {
  ActivityBucket,
  activityPeriod,
  ActivityRangeDays,
  summarizeActivity,
} from './activity-overview.util';
import { TaskService } from '../tasks/task.service';
import {
  ActivitySlice,
  ActivityAnnotation,
  ScreenshotSummary,
} from '../../../../electron/shared-with-frontend/activity-recording.model';
import { ActivityRecordingService } from './activity-recording.service';
import { T } from '../../t.const';
import { DisplayPreferencesService } from './display-preferences.service';
import { activityAppLabel, activityColorIndex } from './activity-app-name.util';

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
  private readonly _display = inject(DisplayPreferencesService);
  readonly appNames = signal<Record<string, string>>({});
  private readonly _dialog = inject(MatDialog);
  readonly nameFailed = signal(false);
  readonly now = signal(Date.now());
  readonly auditFrom = signal('');
  readonly auditTo = signal('');
  readonly audit = computed(() => {
    if (
      !/^\d{2}:\d{2}$/.test(this.auditFrom()) ||
      !/^\d{2}:\d{2}$/.test(this.auditTo()) ||
      this.auditTo() <= this.auditFrom()
    )
      return null;
    const start = new Date(`${this.day()}T${this.auditFrom()}:00`).getTime();
    const end = new Date(`${this.day()}T${this.auditTo()}:00`).getTime();
    const summary = summarizeActivity(this.slices(), {
      start,
      end,
      dayStart: start,
      buckets: [{ start, end }],
    });
    return { ...summary, missing: Math.max(0, end - start - summary.total) };
  });
  readonly liveName = computed(() =>
    activityAppLabel(
      this.recorder.state()?.sample?.app || '',
      this.appNames(),
      this._display.preferences().appAliases ?? {},
    ),
  );
  readonly liveStatus = computed(() => {
    const state = this.recorder.state();
    if (!state?.enabled) return T.DM.ACTIVITY.OFF;
    if (state.paused) return T.DM.ACTIVITY.PAUSED;
    if (state.status === 'starting') return T.DM.ACTIVITY.STARTING;
    if (state.status !== 'recording') return T.DM.ACTIVITY.STATUS_ERROR;
    if (
      !state.sample ||
      this.now() - state.sample.receivedAt > 10000 ||
      Math.abs(this.now() - state.sample.at) > 10000
    )
      return T.DM.CAPTURE.STALE;
    return state.sample.state === 'excluded'
      ? T.DM.CAPTURE.EXCLUDED
      : state.sample.state === 'locked'
        ? T.DM.CAPTURE.LOCKED
        : state.sample.state === 'unknown'
          ? T.DM.CAPTURE.UNKNOWN
          : T.DM.ACTIVITY.RECORDING;
  });
  readonly day = input.required<string>();
  readonly days = input<ActivityRangeDays>(1);
  readonly taskTime = input(0);
  /** Opens the work records tab at the selected period. */
  readonly openRecords = output<ActivityBucket>();
  readonly tasks = toSignal(inject(TaskService).allTasks$, { initialValue: [] });
  readonly taskMap = computed(
    () => new Map(this.tasks().map((task) => [task.id, task.title])),
  );
  readonly slices = signal<ActivitySlice[]>([]);
  readonly summaries = signal<ScreenshotSummary[]>([]);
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
      const token = this._tokens[activityColorIndex(app.app)];
      return {
        ...app,
        name: activityAppLabel(
          app.app,
          this.appNames(),
          this._display.preferences().appAliases ?? {},
        ),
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
          name:
            slice.app.toLowerCase() === 'lockapp.exe'
              ? this._translate.instant(T.DM.CAPTURE.LOCKED)
              : this.apps().find((app) => app.app === slice.app)?.name || slice.app,
          displayColor:
            !this.showAllApps() &&
            !this.visibleApps().some((app) => app.app === slice.app)
              ? 'var(--text-color-muted)'
              : this.apps().find((app) => app.app === slice.app)?.color,
        };
      }),
  );
  readonly selected = computed(
    () =>
      this.daySlices().find((slice) => slice.id === this.selectedId()) ??
      this.daySlices()[0],
  );
  readonly selectedSummaries = computed(() => {
    const slice = this.selected();
    return slice
      ? this.summaries().filter((item) => item.at >= slice.start && item.at < slice.end)
      : [];
  });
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
      label: app.name,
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
              `${context.dataset.label}${this.apps()[context.datasetIndex] && context.datasetIndex < 6 ? ' (' + this.apps()[context.datasetIndex].app + ')' : ''}: ${this.precise(Number(context.raw) * scale)}`,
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
    interval(5000)
      .pipe(takeUntilDestroyed(this._destroy))
      .subscribe(() => {
        this.now.set(Date.now());
        if (this.recorder.available) void this.recorder.refresh();
      });
  }
  duration(ms: number): string {
    const minutes = Math.floor(ms / 60000);
    if (ms > 0 && minutes === 0)
      return this._translate.instant(T.DM.ACTIVITY.LESS_MINUTE);
    return [
      minutes >= 60
        ? this._translate.instant(T.DM.ACTIVITY.DURATION_HOURS, {
            count: Math.floor(minutes / 60),
          })
        : '',
      minutes % 60 || minutes === 0
        ? this._translate.instant(T.DM.ACTIVITY.DURATION_MINUTES, { count: minutes % 60 })
        : '',
    ]
      .filter(Boolean)
      .join(this._translate.currentLang?.startsWith('zh') ? '' : ' ');
  }
  precise(ms: number): string {
    return msToString(ms, true, true) || '0s';
  }
  async rename(app: string): Promise<void> {
    this.nameFailed.set(false);
    const alias: unknown = await firstValueFrom(
      this._dialog
        .open(DialogPromptComponent, {
          data: {
            message: T.DM.ACTIVITY.ALIAS_HINT,
            placeholder: T.DM.ACTIVITY.APP_LABEL,
            txtValue: activityAppLabel(
              app,
              this.appNames(),
              this._display.preferences().appAliases ?? {},
            ),
          },
        })
        .afterClosed(),
    );
    if (alias === undefined) return;
    if (
      typeof alias !== 'string' ||
      alias.trim().length > 100 ||
      /[\x00-\x1f]/.test(alias)
    ) {
      this.nameFailed.set(true);
      return;
    }
    try {
      const appAliases = { ...this._display.preferences().appAliases };
      const key = app.toLowerCase();
      if (alias.trim()) appAliases[key] = alias.trim();
      else delete appAliases[key];
      this._display.update({ appAliases });
    } catch {
      this.nameFailed.set(true);
    }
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
      this.summaries.set(result.summaries ?? []);
      this.annotations.set(result.annotations ?? {});
      this.truncated.set(result.truncated);
      this.failed.set(false);
      const apps = [...new Set(result.slices.map((slice) => slice.app))];
      void window.ea?.activityRecording
        ?.getAppNames?.(apps)
        .then((names) => {
          if (!this._destroy.destroyed && generation === this._generation)
            this.appNames.set(names);
        })
        .catch(() => undefined);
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
