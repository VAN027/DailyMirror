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
import { Clipboard } from '@angular/cdk/clipboard';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatOption, MatSelectTrigger } from '@angular/material/select';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, interval } from 'rxjs';
import {
  ActivitySlice,
  SCREENSHOT_SUMMARY_CATEGORIES,
  ScreenshotSummary,
  UNCLEAR_SUMMARY,
} from '../../../../electron/shared-with-frontend/activity-recording.model';
import { DateService } from '../../core/date/date.service';
import { DialogConfirmComponent } from '../../ui/dialog-confirm/dialog-confirm.component';
import { MsToStringPipe } from '../../ui/duration/ms-to-string.pipe';
import { getDbDateStr } from '../../util/get-db-date-str';
import { T } from '../../t.const';
import { Task } from '../tasks/task.model';
import { TaskService } from '../tasks/task.service';
import { ProjectService } from '../project/project.service';
import {
  ActivityBucket,
  activityPeriod,
  ActivityRangeDays,
} from './activity-overview.util';
import { ActivityRecordingService } from './activity-recording.service';
import { categoryTime, summarySpans } from './screenshot-time.util';

const COLORS: Record<string, string> = {
  编码: '--color-success',
  文档: '--palette-primary-500',
  沟通: '--color-warning',
  会议: '--palette-accent-500',
  资料: '--palette-primary-300',
  设计: '--palette-accent-300',
};

@Component({
  selector: 'dm-work-records',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSelect,
    MatOption,
    MatSelectTrigger,
    MsToStringPipe,
    TranslatePipe,
  ],
  styles: [
    `
      :host {
        display: block;
        text-align: start;
      }
      .card {
        background: var(--card-bg);
        border: 1px solid var(--extra-border-color);
        border-radius: var(--card-border-radius);
        padding: var(--s2);
        margin-bottom: var(--s2);
      }
      .sum {
        display: flex;
        flex-wrap: wrap;
        gap: var(--s3);
        align-items: baseline;
      }
      .sum strong {
        font-size: var(--font-size-3xl);
        margin-inline-end: var(--s-half);
      }
      .muted {
        color: var(--text-color-muted);
      }
      .stack {
        display: flex;
        height: var(--s);
        border-radius: var(--input-border-radius);
        overflow: hidden;
        margin: var(--s2) 0 var(--s);
      }
      .cats,
      .filters,
      .meta {
        display: flex;
        flex-wrap: wrap;
        gap: var(--s);
        align-items: center;
      }
      .cats i {
        display: inline-block;
        width: var(--s);
        height: var(--s);
        border-radius: var(--input-border-radius);
        margin-inline-end: var(--s-half);
      }
      .filters .on {
        color: var(--c-primary);
        font-weight: 600;
      }
      .spacer {
        flex: 1;
      }
      .focus {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--s);
      }
      .day {
        margin: var(--s2) 0 0;
      }
      .rec {
        display: grid;
        grid-template-columns: 3.5em var(--s) minmax(0, 1fr) auto;
        gap: var(--s);
        align-items: start;
        padding: var(--s) var(--s-half);
        border-bottom: 1px solid var(--divider-color);
        border-radius: var(--input-border-radius);
      }
      .rec.focused {
        outline: var(--focus-ring-width) solid var(--focus-ring);
      }
      .dot {
        width: var(--s);
        height: var(--s);
        border-radius: 50%;
        margin-top: var(--s-half);
      }
      .text {
        overflow-wrap: anywhere;
      }
      .tag {
        border: 1px solid;
        border-radius: var(--input-border-radius);
        padding: 0 var(--s-half);
      }
      .source {
        font-size: 11px;
        border-radius: var(--input-border-radius);
        padding: 0 var(--s-half);
        background: var(--extra-border-color);
      }
      .source.timer {
        color: var(--color-success);
      }
      .source.manual {
        color: var(--c-primary);
      }
      .unlinked {
        color: var(--color-warning);
      }
      .banner {
        display: flex;
        align-items: center;
        gap: var(--s);
        flex-wrap: wrap;
        padding: var(--s) var(--s2);
        margin-bottom: var(--s);
        border-radius: var(--card-border-radius);
        background: color-mix(in srgb, var(--color-warning) 10%, transparent);
      }
      .project {
        flex: none;
        border-radius: var(--input-border-radius);
        padding: 0 var(--s-half);
        font-size: 12px;
        white-space: nowrap;
      }
      .task-field {
        width: 22em;
      }
      .task-option {
        display: flex;
        align-items: center;
        gap: var(--s);
        min-width: 0;
      }
      .task-name {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .group-start {
        border-top: 1px solid var(--divider-color);
      }
      .task-search {
        position: sticky;
        top: 0;
        z-index: 1;
        display: block;
        width: 100%;
        box-sizing: border-box;
        padding: var(--s) var(--s2);
        border: 0;
        border-bottom: 1px solid var(--divider-color);
        background: var(--card-bg);
        color: inherit;
        font: inherit;
        outline: none;
      }
      .editor {
        display: flex;
        flex-wrap: wrap;
        gap: var(--s);
        align-items: center;
      }
      .editor .grow {
        flex: 1;
        min-width: 14em;
      }
      .empty {
        text-align: center;
        padding: var(--s4) var(--s2);
      }
    `,
  ],
  template: `
    @if (!recorder.available) {
      <p>{{ T.DM.ACTIVITY.UNAVAILABLE | translate }}</p>
    } @else if (loading() && !summaries().length) {
      <p role="status">{{ T.DM.ACTIVITY.LOADING | translate }}</p>
    } @else if (!summaries().length) {
      <section class="card empty">
        @if (emptyState() === 'waiting') {
          <h3>{{ T.DM.RECORDS.WAITING_TITLE | translate }}</h3>
          <p class="muted">
            {{
              T.DM.RECORDS.WAITING
                | translate: { seconds: recorder.state()?.screenshots?.intervalSeconds }
            }}
            @if (recorder.state()?.screenshots?.lastSavedAt; as at) {
              {{ T.DM.CAPTURE.LAST_CAPTURE | translate }} {{ at | date: 'HH:mm:ss' }}
            }
          </p>
          @if (recorder.state()?.screenshots?.summaryError) {
            <p role="alert">{{ T.DM.CAPTURE.SUMMARY_ERROR | translate }}</p>
          }
          <button
            mat-button
            type="button"
            [disabled]="loading()"
            (click)="load(day(), days())"
          >
            {{ T.DM.ACTIVITY.REFRESH | translate }}
          </button>
        } @else {
          <h3>{{ T.DM.RECORDS.EMPTY_TITLE | translate }}</h3>
          <p class="muted">{{ emptyText() | translate }}</p>
          <a
            mat-flat-button
            color="primary"
            routerLink="/config"
            [queryParams]="{ tab: 2, section: 'activity-capture' }"
            >{{ T.DM.RECORDS.OPEN_SETTINGS | translate }}</a
          >
        }
      </section>
    } @else {
      <section class="card">
        <div class="sum">
          <span
            ><strong>{{ summaries().length }}</strong
            ><span class="muted">{{ T.DM.RECORDS.COUNT | translate }}</span></span
          >
          <span
            ><strong>{{ activeMs() | msToString }}</strong
            ><span class="muted">{{ T.DM.RECORDS.ACTIVE | translate }}</span></span
          >
          <span
            ><strong>{{ linkedCount() }}</strong
            ><span class="muted">{{ T.DM.RECORDS.LINKED | translate }}</span></span
          >
          @if (unlinkedCount()) {
            <span
              ><strong class="unlinked">{{ unlinkedCount() }}</strong
              ><span class="muted">{{
                T.DM.RECORDS.UNLINKED_COUNT | translate
              }}</span></span
            >
          }
        </div>
        @if (categoryTimes().length) {
          <div class="stack">
            @for (entry of categoryTimes(); track entry.category) {
              <span
                [style.width.%]="entry.percent"
                [style.background]="color(entry.category)"
                [title]="entry.category"
              ></span>
            }
          </div>
          <div class="cats">
            @for (entry of categoryTimes(); track entry.category) {
              <span
                ><i [style.background]="color(entry.category)"></i>{{ entry.category }}
                {{ entry.ms | msToString }}</span
              >
            }
          </div>
        }
      </section>
      <section class="card">
        @if (focusRange(); as range) {
          <div class="focus">
            <span>{{
              T.DM.RECORDS.FROM
                | translate
                  : {
                      from: (range.start | date: 'HH:mm'),
                      to: (range.end | date: 'HH:mm'),
                    }
            }}</span>
            <button
              mat-button
              type="button"
              (click)="focusRange.set(null)"
            >
              {{ T.DM.RECORDS.CLEAR_FOCUS | translate }}
            </button>
          </div>
        }
        @if (legacy().length) {
          <div class="banner">
            <span>{{ T.DM.RECORDS.LEGACY | translate: { count: legacy().length } }}</span>
            <span class="spacer"></span>
            <button
              mat-flat-button
              color="primary"
              type="button"
              [disabled]="linking() || saving()"
              (click)="linkLegacy()"
            >
              {{
                (linking() ? T.DM.RECORDS.LINKING : T.DM.RECORDS.LINK_LEGACY) | translate
              }}
            </button>
          </div>
        }
        <div class="filters">
          @for (category of filters(); track category) {
            <button
              mat-button
              type="button"
              [class.on]="filter() === category"
              (click)="filter.set(category)"
            >
              {{ category || (T.DM.RECORDS.ALL | translate) }}
              @if (category) {
                · {{ countOf(category) }}
              }
            </button>
          }
          <span class="spacer"></span>
          <button
            mat-button
            type="button"
            [disabled]="!groups().length"
            (click)="copy()"
          >
            {{ T.DM.RECORDS.COPY | translate }}
          </button>
          @if (unlinkedCount()) {
            <button
              mat-button
              type="button"
              class="unlinked"
              [class.on]="filter() === UNLINKED"
              (click)="filter.set(filter() === UNLINKED ? '' : UNLINKED)"
            >
              {{ T.DM.RECORDS.UNLINKED | translate }} · {{ unlinkedCount() }}
            </button>
          }
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>{{ T.DM.RECORDS.SEARCH | translate }}</mat-label>
            <input
              matInput
              [ngModel]="query()"
              (ngModelChange)="query.set($event)"
            />
          </mat-form-field>
        </div>
        <p class="muted">{{ T.DM.RECORDS.HINT | translate }}</p>
        @if (copied()) {
          <p
            class="muted"
            role="status"
          >
            {{ copied() | translate }}
          </p>
        }
        @for (group of groups(); track group.day) {
          @if (days() > 1) {
            <h4 class="day">{{ group.day }} · {{ group.items.length }}</h4>
          }
          @for (item of group.items; track item.at) {
            <div
              class="rec"
              [class.focused]="isFocused(item)"
            >
              <span
                class="muted"
                [title]="
                  (span(item).start | date: 'HH:mm:ss') +
                  ' — ' +
                  (span(item).end | date: 'HH:mm:ss')
                "
                >{{ span(item).start | date: 'HH:mm' }}<br />{{
                  span(item).end | date: 'HH:mm'
                }}</span
              >
              <i
                class="dot"
                [style.background]="color(item.category)"
              ></i>
              @if (editingAt() === item.at) {
                <div class="editor">
                  <mat-form-field
                    class="grow"
                    subscriptSizing="dynamic"
                  >
                    <mat-label>{{ T.DM.RECORDS.TEXT | translate }}</mat-label>
                    <input
                      matInput
                      maxlength="200"
                      [(ngModel)]="draftText"
                    />
                  </mat-form-field>
                  <mat-form-field subscriptSizing="dynamic">
                    <mat-label>{{ T.DM.RECORDS.CATEGORY | translate }}</mat-label>
                    <mat-select [(ngModel)]="draftCategory">
                      @for (category of categories; track category) {
                        <mat-option [value]="category">{{ category }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                  <mat-form-field
                    class="task-field"
                    subscriptSizing="dynamic"
                  >
                    <mat-label>{{ T.DM.ACTIVITY.TASK | translate }}</mat-label>
                    <mat-select
                      [ngModel]="draftTask"
                      (ngModelChange)="draftTask = $event; draftTaskId.set($event)"
                      panelWidth="420px"
                      (openedChange)="taskQuery.set('')"
                    >
                      <mat-select-trigger>
                        <span class="task-option">
                          <span class="task-name">{{
                            taskMap().get(draftTask || '')
                          }}</span>
                          @if (project(draftTask); as p) {
                            <span
                              class="project"
                              [style.color]="p.color"
                              [style.background]="p.background"
                              >{{ p.title }}</span
                            >
                          }
                        </span>
                      </mat-select-trigger>
                      <input
                        class="task-search"
                        [placeholder]="T.DM.RECORDS.TASK_SEARCH | translate"
                        [ngModel]="taskQuery()"
                        (ngModelChange)="taskQuery.set($event)"
                        (keydown)="$event.key !== 'Escape' && $event.stopPropagation()"
                      />
                      <mat-option [value]="null">{{
                        T.DM.ACTIVITY.NO_TASK | translate
                      }}</mat-option>
                      @for (task of linkableShown(); track task.id; let i = $index) {
                        <mat-option
                          [value]="task.id"
                          [title]="task.title"
                          [class.group-start]="
                            i > 0 && task.projectId !== linkableShown()[i - 1].projectId
                          "
                        >
                          <span class="task-option">
                            <span class="task-name">{{ task.title }}</span>
                            @if (project(task.id); as p) {
                              <span
                                class="project"
                                [style.color]="p.color"
                                [style.background]="p.background"
                                >{{ p.title }}</span
                              >
                            }
                          </span>
                        </mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                  <button
                    mat-flat-button
                    color="primary"
                    type="button"
                    [disabled]="saving() || !draftText.trim()"
                    (click)="save(item)"
                  >
                    {{ T.G.SAVE | translate }}
                  </button>
                  <button
                    mat-button
                    type="button"
                    [disabled]="saving()"
                    (click)="editingAt.set(null)"
                  >
                    {{ T.G.CANCEL | translate }}
                  </button>
                </div>
                <span></span>
              } @else {
                <div>
                  <div class="text">{{ item.summary }}</div>
                  <div class="meta muted">
                    <span
                      class="tag"
                      [style.color]="color(item.category)"
                      >{{ item.category }}</span
                    >
                    @if (item.taskId) {
                      <span
                        >→
                        {{
                          taskMap().get(item.taskId) ||
                            (T.DM.ACTIVITY.MISSING_TASK | translate)
                        }}</span
                      >
                      @if (project(item.taskId); as p) {
                        <span
                          class="project"
                          [style.color]="p.color"
                          [style.background]="p.background"
                          >{{ p.title }}</span
                        >
                      }
                      <span
                        class="source"
                        [class.timer]="item.linkSource === 'timer'"
                        [class.manual]="item.linkSource === 'manual'"
                        >{{ sourceLabel(item) | translate }}</span
                      >
                    } @else {
                      <span class="unlinked">{{
                        T.DM.RECORDS.NOT_LINKED | translate
                      }}</span>
                    }
                    @if (item.edited) {
                      <span>{{ T.DM.RECORDS.EDITED | translate }}</span>
                    }
                  </div>
                </div>
                <span>
                  <button
                    mat-button
                    type="button"
                    [disabled]="saving()"
                    (click)="edit(item)"
                  >
                    {{ T.DM.RECORDS.EDIT | translate }}
                  </button>
                  <button
                    mat-button
                    type="button"
                    [disabled]="saving()"
                    (click)="remove(item)"
                  >
                    {{ T.DM.RECORDS.DELETE | translate }}
                  </button>
                </span>
              }
            </div>
          }
        } @empty {
          <p class="muted">{{ T.DM.RECORDS.NO_MATCH | translate }}</p>
        }
      </section>
    }
    @if (failed()) {
      <p role="alert">{{ T.DM.RECORDS.ERROR | translate }}</p>
    }
  `,
})
export class WorkRecordsComponent {
  readonly T = T;
  readonly day = input.required<string>();
  readonly days = input<ActivityRangeDays>(1);
  /** A period opened from the activity overview; its records are highlighted. */
  readonly focus = input<ActivityBucket | null>(null);
  readonly recorder = inject(ActivityRecordingService);
  private readonly _date = inject(DateService);
  private readonly _dialog = inject(MatDialog);
  private readonly _projects = inject(ProjectService);
  private readonly _translate = inject(TranslateService);
  readonly categories = SCREENSHOT_SUMMARY_CATEGORIES;
  readonly tasks = toSignal(inject(TaskService).allTasks$, { initialValue: [] });
  readonly taskMap = computed(
    () => new Map(this.tasks().map((task) => [task.id, task.title])),
  );
  readonly summaries = signal<ScreenshotSummary[]>([]);
  readonly slices = signal<ActivitySlice[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly failed = signal(false);
  readonly filter = signal('');
  readonly query = signal('');
  readonly editingAt = signal<number | null>(null);
  readonly taskQuery = signal('');
  readonly focusRange = signal<ActivityBucket | null>(null);
  readonly linking = signal(false);
  /** Why there are no records yet: still waiting for the first capture, or a switch is off. */
  readonly emptyState = computed(() => {
    const state = this.recorder.state();
    if (!state?.enabled || state.paused) return 'off';
    if (!state.screenshots?.enabled) return 'captureOff';
    if (!state.screenshots.summarize) return 'summarizeOff';
    return 'waiting';
  });
  readonly emptyText = computed(
    () =>
      ({
        off: T.DM.RECORDS.EMPTY_OFF,
        captureOff: T.DM.RECORDS.EMPTY,
        summarizeOff: T.DM.RECORDS.EMPTY_NO_SUMMARIZE,
        waiting: T.DM.RECORDS.EMPTY,
      })[this.emptyState()],
  );
  readonly UNLINKED = '__unlinked';
  draftText = '';
  draftCategory = '';
  draftTask: string | null = null;
  private _interval = 300000;
  readonly copied = signal('');
  private readonly _clipboard = inject(Clipboard);
  private readonly _spans = computed(() => {
    const list = this.summaries();
    const spans = summarySpans(list, this._interval);
    return new Map(list.map((item, index) => [item.at, spans[index]]));
  });
  span(item: ScreenshotSummary): { start: number; end: number } {
    return this._spans().get(item.at) || { start: item.at, end: item.at };
  }
  /** Copies what is listed now (filters and search apply), oldest first per day. */
  copy(): void {
    const name = (taskId?: string): string => {
      const title = taskId && this.taskMap().get(taskId);
      const project = this.project(taskId)?.title;
      return title ? ` → ${title}${project ? `（${project}）` : ''}` : '';
    };
    const text = this.groups()
      .map(({ day, items }) =>
        [
          day,
          ...[...items].reverse().map((item) => {
            const { start, end } = this.span(item);
            return `${formatDate(start, 'HH:mm', 'en')}–${formatDate(end, 'HH:mm', 'en')} [${item.category}] ${item.summary}${name(item.taskId)}`;
          }),
        ].join('\n'),
      )
      .join('\n\n');
    this.copied.set(
      this._clipboard.copy(text) ? T.DM.RECORDS.COPIED : T.DM.WORK_REVIEW.COPY_ERROR,
    );
  }
  private _generation = 0;

  readonly filters = computed(() => [
    '',
    ...this.categories.filter((category) =>
      this.summaries().some((item) => item.category === category),
    ),
  ]);
  readonly linkedCount = computed(
    () => this.summaries().filter((item) => item.taskId).length,
  );
  readonly unlinkedCount = computed(
    () => this.summaries().filter((item) => !item.taskId).length,
  );
  /** Unlinked records made before capture-time linking existed. */
  readonly legacy = computed(() =>
    this.summaries().filter(
      (item) => !item.taskId && !item.linkTried && item.summary !== UNCLEAR_SUMMARY,
    ),
  );
  readonly activeMs = computed(() =>
    this.slices()
      .filter((slice) => slice.afk === false)
      .reduce((sum, slice) => sum + slice.end - slice.start, 0),
  );
  readonly categoryTimes = computed(() => {
    const times = categoryTime(this.summaries(), this.slices(), this._interval);
    const total = [...times.values()].reduce((sum, value) => sum + value, 0);
    return [...times.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([category, ms]) => ({
        category,
        ms,
        percent: total ? (ms * 100) / total : 0,
      }));
  });
  readonly groups = computed(() => {
    const query = this.query().trim().toLowerCase();
    const offset = this._date.getStartOfNextDayDiffMs();
    const groups = new Map<string, ScreenshotSummary[]>();
    for (const item of [...this.summaries()].sort((a, b) => b.at - a.at)) {
      if (this.filter() === this.UNLINKED) {
        if (item.taskId) continue;
      } else if (this.filter() && item.category !== this.filter()) continue;
      if (query && !item.summary.toLowerCase().includes(query)) continue;
      const day = getDbDateStr(new Date(item.at - offset));
      groups.set(day, [...(groups.get(day) || []), item]);
    }
    return [...groups.entries()].map(([day, items]) => ({ day, items }));
  });
  /** Project label for a task, coloured like the project in the sidebar. */
  private readonly _taskProjects = computed(() => {
    const projects = new Map(
      this._projects.list().map((project) => [project.id, project]),
    );
    const result = new Map<
      string,
      { title: string; color: string; background: string }
    >();
    for (const task of this.tasks()) {
      const project = projects.get(task.projectId || '');
      if (!project) continue;
      const color = project.theme?.primary || 'var(--text-color-muted)';
      result.set(task.id, {
        title:
          project.id === 'INBOX_PROJECT'
            ? this._translate.instant(T.G.INBOX_PROJECT_TITLE)
            : project.title,
        color,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
      });
    }
    return result;
  });
  /** Grouped by project in sidebar order, inbox last; recently timed first within a project. */
  readonly linkable = computed(() => {
    const current = this.summaries().find((item) => item.at === this.editingAt())?.taskId;
    const rank = new Map(
      this._projects.listInTreeOrderForUI().map((project, index) => [project.id, index]),
    );
    const order = (task: Task): number =>
      task.projectId === 'INBOX_PROJECT'
        ? Infinity
        : (rank.get(task.projectId || '') ?? rank.size);
    const lastDay = (task: Task): string =>
      Object.keys(task.timeSpentOnDay || {})
        .sort()
        .pop() || '';
    return this.tasks()
      .filter((task) => (!task.isDone && !task.subTaskIds.length) || task.id === current)
      .sort((a, b) => order(a) - order(b) || lastDay(b).localeCompare(lastDay(a)));
  });
  // The selected task stays listed so the field keeps showing it while filtering.
  readonly linkableShown = computed(() => {
    const query = this.taskQuery().trim().toLowerCase();
    if (!query) return this.linkable();
    return this.linkable().filter(
      (task) =>
        task.id === this.draftTaskId() ||
        task.title.toLowerCase().includes(query) ||
        (this._taskProjects().get(task.id)?.title || '').toLowerCase().includes(query),
    );
  });
  readonly draftTaskId = signal<string | null>(null);

  project(
    taskId: string | null | undefined,
  ): { title: string; color: string; background: string } | undefined {
    return taskId ? this._taskProjects().get(taskId) : undefined;
  }

  constructor() {
    effect(() => {
      const day = this.day();
      const days = this.days();
      untracked(() => void this.load(day, days));
    });
    effect(() => {
      const focus = this.focus();
      untracked(() => this.focusRange.set(focus));
    });
    interval(60000)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (
          !this.loading() &&
          !this.summaries().length &&
          this.emptyState() === 'waiting'
        )
          void this.load(this.day(), this.days());
      });
  }

  color(category: string): string {
    return `var(${COLORS[category] || '--text-color-muted'})`;
  }
  sourceLabel(item: ScreenshotSummary): string {
    return item.linkSource === 'timer'
      ? T.DM.RECORDS.SOURCE_TIMER
      : item.linkSource === 'auto'
        ? T.DM.RECORDS.SOURCE_AUTO
        : T.DM.RECORDS.SOURCE_MANUAL;
  }
  countOf(category: string): number {
    return this.summaries().filter((item) => item.category === category).length;
  }
  isFocused(item: ScreenshotSummary): boolean {
    const range = this.focusRange();
    return !!range && item.at >= range.start && item.at < range.end;
  }

  async load(day: string, days: ActivityRangeDays): Promise<void> {
    if (!this.recorder.available) return;
    const generation = ++this._generation;
    this.loading.set(true);
    this.failed.set(false);
    this.editingAt.set(null);
    this.filter.set('');
    this.copied.set('');
    try {
      const { start, end } = activityPeriod(
        day,
        days,
        this._date.getStartOfNextDayDiffMs(),
      );
      const [summaries, activity] = await Promise.all([
        this.recorder.summaries(start, end),
        this.recorder.day(start, end),
        this.recorder.refresh(),
      ]);
      if (generation !== this._generation) return;
      this._interval =
        (this.recorder.state()?.screenshots?.intervalSeconds ?? 300) * 1000;
      this.summaries.set(summaries);
      this.slices.set(activity.slices);
    } catch {
      if (generation === this._generation) this.failed.set(true);
    } finally {
      if (generation === this._generation) this.loading.set(false);
    }
  }

  edit(item: ScreenshotSummary): void {
    this.draftText = item.summary;
    this.draftCategory = item.category;
    this.draftTask = item.taskId || null;
    this.draftTaskId.set(this.draftTask);
    this.taskQuery.set('');
    this.editingAt.set(item.at);
  }

  async save(item: ScreenshotSummary): Promise<void> {
    const summary = this.draftText.trim();
    if (!summary || this.saving()) return;
    const change = { summary, category: this.draftCategory, taskId: this.draftTask };
    this.saving.set(true);
    this.failed.set(false);
    try {
      await this.recorder.updateSummary(item.at, change);
      this.summaries.update((list) =>
        list.map((entry) =>
          entry.at === item.at
            ? {
                ...entry,
                summary,
                category: change.category,
                taskId: change.taskId || undefined,
                linkSource: change.taskId ? ('manual' as const) : undefined,
                edited: true,
              }
            : entry,
        ),
      );
      this.editingAt.set(null);
    } catch {
      this.failed.set(true);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(item: ScreenshotSummary): Promise<void> {
    if (this.saving()) return;
    const confirmed = await firstValueFrom(
      this._dialog
        .open(DialogConfirmComponent, {
          data: { title: T.DM.RECORDS.DELETE, message: T.DM.RECORDS.DELETE_CONFIRM },
        })
        .afterClosed(),
    );
    if (!confirmed) return;
    this.saving.set(true);
    this.failed.set(false);
    try {
      await this.recorder.deleteSummary(item.at);
      this.summaries.update((list) => list.filter((entry) => entry.at !== item.at));
    } catch {
      this.failed.set(true);
    } finally {
      this.saving.set(false);
    }
  }

  /** One batch for older records, with the same matcher as the time estimate. */
  async linkLegacy(): Promise<void> {
    const items = this.legacy();
    if (!items.length || this.linking() || !window.ea?.matchScreenshotSummaries) return;
    const confirmed = await firstValueFrom(
      this._dialog
        .open(DialogConfirmComponent, {
          data: { title: T.DM.RECORDS.LINK_LEGACY, message: T.DM.RECORDS.LINK_CONSENT },
        })
        .afterClosed(),
    );
    if (!confirmed) return;
    const tasks = this.recorder.taskContext().tasks;
    if (!tasks.length) return;
    this.linking.set(true);
    this.failed.set(false);
    try {
      const matches = await this.recorder.matchSummaries(items, tasks);
      if (matches === 'disabled') throw new Error('MATCH');
      const links = items.map((item, offset) => ({
        at: item.at,
        taskId: matches[offset],
      }));
      await this.recorder.linkSummaries(links);
      const byAt = new Map(links.map((link) => [link.at, link.taskId]));
      this.summaries.update((list) =>
        list.map((item) => {
          if (item.taskId || !byAt.has(item.at)) return item;
          const taskId = byAt.get(item.at);
          return taskId
            ? { ...item, taskId, linkSource: 'auto' as const, linkTried: true }
            : { ...item, linkTried: true };
        }),
      );
    } catch {
      this.failed.set(true);
    } finally {
      this.linking.set(false);
    }
  }
}
