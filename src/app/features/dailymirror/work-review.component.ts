import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  OnDestroy,
  output,
  signal,
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatOption, MatSelectChange } from '@angular/material/select';
import { MatDialog, MatDialogClose, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { firstValueFrom } from 'rxjs';
import {
  WorkReviewDraft,
  WorkReviewItem,
  WorkReviewSource,
} from '../../../../electron/shared-with-frontend/work-review.model';
import { IS_ELECTRON } from '../../app.constants';
import { DateService } from '../../core/date/date.service';
import { TaskService } from '../tasks/task.service';
import { ProjectService } from '../project/project.service';
import { CollapsibleComponent } from '../../ui/collapsible/collapsible.component';
import { DialogConfirmComponent } from '../../ui/dialog-confirm/dialog-confirm.component';
import { VoiceTaskButtonComponent } from '../tasks/add-task-bar/voice-task-button.component';
import { WorkReviewStorageService } from './work-review-storage.service';
import { ActivityRecordingService } from './activity-recording.service';
import { activityPeriod } from './activity-overview.util';
import {
  localReviewDraft,
  periodDays,
  reviewKey,
  reviewKind,
  ReviewKind,
  reviewNoteSource,
  reviewActivitySources,
  recordGaps,
  reviewPeriod,
  reviewTaskSources,
  ReviewNote,
  ReviewRange,
  SavedWorkReview,
} from './work-review.util';
import {
  BUILTIN_REPORT_TEMPLATES,
  compactMinutes,
  defaultReportTemplateId,
  isObservationTemplate,
  groupReportLines,
  renderReport,
  ReportContext,
  reportHeader,
  reportKindLabel,
  ReportLine,
  reportLines,
  ReportSectionSource,
  reportSourceLabel,
  reportSuggestions,
  ReportTemplate,
  validReportTemplate,
} from './report-template.util';
import {
  DialogReportTemplatesComponent,
  ReportTemplatesDialogData,
  ReportTemplatesDialogResult,
} from './dialog-report-templates.component';
import { getDbDateStr } from '../../util/get-db-date-str';
import { download } from '../../util/download';
import { T } from '../../t.const';

export interface ReviewPeriodRequest {
  day: string;
  range: ReviewRange;
}
type DayState = 'confirmed' | 'auto' | 'none' | 'future';
const MANAGE_TEMPLATES = '__manage';

@Component({
  selector: 'dm-work-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    MatDialogClose,
    MatIcon,
    MatIconButton,
    FormsModule,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSelect,
    MatOption,
    TranslatePipe,
    CollapsibleComponent,
    VoiceTaskButtonComponent,
  ],
  templateUrl: './work-review.component.html',
  styleUrl: './work-review.component.scss',
})
export class WorkReviewComponent implements OnDestroy {
  readonly T = T;
  readonly R = T.DM.REPORT;
  readonly W = T.DM.WORK_REVIEW;
  private readonly _panel = viewChild.required<TemplateRef<unknown>>('reportPanel');
  private _panelRef?: MatDialogRef<unknown>;
  readonly panelEditing = signal(false);
  readonly showSources = signal(false);
  readonly compactMinutes = compactMinutes;
  readonly kindLabel = computed(() => reportKindLabel(this.kind()));
  readonly MANAGE_TEMPLATES = MANAGE_TEMPLATES;
  readonly day = input.required<string>();
  readonly range = input<ReviewRange>('day');
  /** Asks the page to show another day or week, e.g. from the week strip. */
  readonly openPeriod = output<ReviewPeriodRequest>();
  readonly projects = inject(ProjectService);
  private readonly _tasks = inject(TaskService);
  private readonly _date = inject(DateService);
  private readonly _store = inject(WorkReviewStorageService);
  private readonly _dialog = inject(MatDialog);
  private readonly _translate = inject(TranslateService);
  private readonly _clipboard = inject(Clipboard);
  private readonly _activity = inject(ActivityRecordingService);
  readonly available = IS_ELECTRON && !!window.ea?.generateWorkReview;
  readonly period = computed(() => reviewPeriod(this.day(), this.range()));
  readonly kind = computed(() => reviewKind(this.range()));
  readonly templates = signal<ReportTemplate[]>(BUILTIN_REPORT_TEMPLATES);
  private readonly _selectedTemplates = signal<Partial<Record<ReviewKind, string>>>({});
  readonly kindTemplates = computed(() =>
    this.templates().filter((template) => template.kind === this.kind()),
  );
  readonly template = computed(() => {
    const list = this.kindTemplates();
    const id =
      this._selectedTemplates()[this.kind()] || defaultReportTemplateId(this.kind());
    return (
      list.find((template) => template.id === id) ||
      list[0] ||
      BUILTIN_REPORT_TEMPLATES.find((template) => template.kind === this.kind())!
    );
  });
  readonly dailyList = signal<SavedWorkReview[]>([]);
  readonly weeklyList = signal<SavedWorkReview[]>([]);
  readonly review = signal<SavedWorkReview | null>(null);
  readonly notes = signal<ReviewNote[]>([]);
  readonly sources = signal<WorkReviewSource[]>([]);
  readonly evidence = computed(() => [
    ...new Map(
      [...this.sources(), ...(this.review()?.sources || [])].map((source) => [
        source.id,
        source,
      ]),
    ).values(),
  ]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly addingNote = signal(false);
  readonly status = signal('');
  readonly failed = signal(false);
  readonly confirmedDays = signal(0);
  readonly gaps = signal<{ from: number; to: number }[]>([]);
  readonly gapText = computed(() =>
    this.gaps()
      .map(
        (gap) =>
          `${new Date(gap.from).toTimeString().slice(0, 5)}–${new Date(gap.to).toTimeString().slice(0, 5)}`,
      )
      .join('、'),
  );
  /** Written from work records (what the time went into) instead of task status. */
  readonly observe = computed(() => isObservationTemplate(this.template()));
  readonly title = computed(() =>
    this.observe()
      ? {
          day: T.DM.REPORT.OBSERVE_DAY_TITLE,
          week: T.DM.REPORT.OBSERVE_WEEK_TITLE,
          month: T.DM.REPORT.OBSERVE_MONTH_TITLE,
        }[this.kind()]
      : this.kind() === 'day'
        ? T.DM.WORK_REVIEW.DAY_TITLE
        : this.kind() === 'week'
          ? T.DM.WORK_REVIEW.WEEK_TITLE
          : T.DM.REPORT.MONTH_TITLE,
  );
  readonly context = computed<ReportContext | null>(() => {
    const review = this.review();
    return (
      review && {
        start: review.start,
        end: review.end,
        draft: review.draft,
        sources: this.evidence(),
        notes: this.notes(),
        acceptedSuggestions: this._accepted(review),
      }
    );
  });
  private readonly _sections = computed(() => {
    const context = this.context();
    if (!context) return [];
    return this.template().sections.map((section) => {
      const lines = this._lines(section.source, context);
      return {
        section,
        lines,
        groups: section.groupByProject ? groupReportLines(lines) : null,
        editKey:
          section.source === 'completed' ||
          section.source === 'progress' ||
          section.source === 'pending' ||
          section.source === 'focus' ||
          section.source === 'outcomes'
            ? section.source
            : null,
      };
    });
  });
  /** The review page has a separate card for accepting suggested tasks. */
  readonly sectionView = computed(() =>
    this._sections().filter((view) => view.section.source !== 'suggestions'),
  );
  readonly reportSections = computed(() =>
    this._sections().filter((view) => view.lines.length),
  );
  readonly report = computed(() => {
    const context = this.context();
    if (!context) return null;
    const translate = (key: string): string => this._translate.instant(key) as string;
    const text = renderReport(this.template(), context, translate);
    return {
      header: reportHeader(this.template(), context, translate),
      text,
      count: Array.from(text.replace(/\s/g, '')).length,
      range:
        context.start === context.end
          ? context.start
          : `${context.start} – ${context.end}`,
    };
  });
  readonly suggestions = computed(() => {
    const review = this.review();
    return review ? reportSuggestions(review.draft) : [];
  });
  readonly suggestionTitle = computed(
    () =>
      this.template().sections.find((section) => section.source === 'suggestions')
        ?.title ||
      (this.kind() === 'day'
        ? T.DM.WORK_REVIEW.TOMORROW
        : this.kind() === 'week'
          ? T.DM.WORK_REVIEW.NEXT_WEEK
          : T.DM.REPORT.NEXT_MONTH_PLAN),
  );
  readonly facts = computed(() => {
    const review = this.review();
    if (!review) return null;
    return {
      completed: review.draft.completed.length,
      progress: review.draft.progress.length,
      minutes: this.evidence()
        .filter((source) => source.kind === 'completed' || source.kind === 'progress')
        .reduce((sum, source) => sum + source.minutes, 0),
      notes: this.notes().length,
      segments: this.evidence().filter((source) => source.kind === 'activity').length,
      recordMinutes: this.evidence()
        .filter((source) => source.kind === 'activity')
        .reduce((sum, source) => sum + source.minutes, 0),
    };
  });
  /** One line per day: a confirmed daily review, else what the task records show. */
  readonly weekDays = computed(() => {
    if (this.kind() !== 'week') return [];
    const { start, end } = this.period();
    const daily = new Map(this.dailyList().map((review) => [review.start, review]));
    return periodDays(start, end).map((day) => {
      const review = daily.get(day);
      const confirmed = !!review?.confirmed;
      const text = confirmed
        ? review!.draft.intro || review!.draft.completed[0]?.text || ''
        : this._dayText(day);
      const state: DayState =
        day > this.today() ? 'future' : confirmed ? 'confirmed' : text ? 'auto' : 'none';
      return { day, weekday: this._weekday(day), state, text };
    });
  });
  readonly monthDays = computed(() => {
    if (this.kind() !== 'month') return [];
    const { start, end } = this.period();
    const confirmed = new Set(
      this.dailyList()
        .filter((review) => review.confirmed)
        .map((review) => review.start),
    );
    const recorded = new Set(this.sources().map((source) => source.day));
    return periodDays(start, end).map((day) => ({
      day,
      state: (day > this.today()
        ? 'future'
        : confirmed.has(day)
          ? 'confirmed'
          : recorded.has(day)
            ? 'auto'
            : 'none') as DayState,
    }));
  });
  readonly autoDays = computed(
    () => this.monthDays().filter((entry) => entry.state === 'auto').length,
  );
  readonly projectTime = computed(() => {
    if (this.kind() !== 'month') return [];
    const totals = new Map<string, number>();
    for (const source of this.sources())
      if ((source.kind === 'completed' || source.kind === 'progress') && source.minutes)
        totals.set(source.project, (totals.get(source.project) || 0) + source.minutes);
    const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
    return [...totals.entries()]
      .sort((a, b) => Number(!a[0]) - Number(!b[0]) || b[1] - a[1])
      .map(([project, minutes]) => ({
        project,
        minutes,
        percent: total ? Math.round((minutes * 100) / total) : 0,
      }));
  });
  readonly monthWeeks = computed(() => {
    if (this.kind() !== 'month') return [];
    const { start, end } = this.period();
    const weekly = new Map(this.weeklyList().map((review) => [review.start, review]));
    const daily = this.dailyList()
      .filter((review) => review.confirmed)
      .sort((a, b) => a.start.localeCompare(b.start));
    const weeks: {
      index: number;
      start: string;
      end: string;
      text: string;
      weekly: boolean;
      future: boolean;
    }[] = [];
    let monday = reviewPeriod(start, 'week').start;
    for (let index = 1; monday <= end && index <= 6; index++) {
      const sunday = reviewPeriod(monday, 'week').end;
      const review = weekly.get(monday);
      const text = review
        ? review.draft.intro || review.draft.completed[0]?.text || ''
        : daily
            .filter((entry) => entry.start >= monday && entry.start <= sunday)
            .map((entry) => entry.draft.intro)
            .find(Boolean) || '';
      weeks.push({
        index,
        start: monday,
        end: sunday,
        text,
        weekly: !!review,
        future: monday > this.today(),
      });
      const next = new Date(`${monday}T12:00:00`);
      next.setDate(next.getDate() + 7);
      monday = getDbDateStr(next);
    }
    return weeks;
  });
  private readonly _textSections = [
    { key: 'completed', label: T.DM.WORK_REVIEW.COMPLETED },
    { key: 'progress', label: T.DM.WORK_REVIEW.PROGRESS },
    { key: 'pending', label: T.DM.WORK_REVIEW.PENDING },
  ] as const;
  readonly sections = this._textSections;
  noteText = '';
  noteProject = '';
  noteStart = '';
  noteEnd = '';
  noteDay = '';
  readonly today = (): string => this._date.todayStr();
  private _generation = 0;
  private _requestId?: string;
  private _persistQueue: Promise<void> = Promise.resolve();

  constructor() {
    void this._loadTemplates();
    effect(() => {
      const { start, end } = this.period();
      untracked(() => void this.load(start, end));
    });
  }

  ngOnDestroy(): void {
    this._panelRef?.close();
    ++this._generation;
    this.cancel();
  }

  cancel(): void {
    if (this._requestId)
      void window.ea?.cancelVoiceOrganization(this._requestId).catch(() => undefined);
    this._requestId = undefined;
    this.busy.set(false);
  }

  async load(start = this.period().start, end = this.period().end): Promise<void> {
    this._panelRef?.close();
    const generation = ++this._generation;
    this.cancel();
    this.loading.set(true);
    this.failed.set(false);
    this.status.set('');
    this.review.set(null);
    this.editing.set(false);
    this.addingNote.set(false);
    try {
      const key = reviewKey(this.range(), start);
      const kind = reviewKind(this.range());
      await this._persistQueue;
      const last = end < this.today() ? end : this.today();
      const offset = this._date.getStartOfNextDayDiffMs();
      const [tasks, notes, saved, daily, weekly, summaries] = await Promise.all([
        this._tasks.getAllTasksEverywhere(),
        this._store.notes(start, end),
        this._store.get(key),
        this._store.dailyReviews(start, end),
        kind === 'month'
          ? this._store.weeklyReviews(start, end)
          : Promise.resolve([] as SavedWorkReview[]),
        // Every period reads work records; long periods are trimmed to fit one request.
        this._activity.available && start <= last
          ? this._activity
              .summaries(
                activityPeriod(start, 1, offset).start,
                activityPeriod(last, 1, offset).end,
              )
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      if (generation !== this._generation) return;
      const projectNames = new Map(
        this.projects.list().map((project) => [project.id, project.title]),
      );
      const sources = reviewTaskSources(tasks, start, last, offset, projectNames);
      sources.push(...notes.map(reviewNoteSource));
      const interval =
        (this._activity.state()?.screenshots?.intervalSeconds ?? 300) * 1000;
      sources.push(
        ...reviewActivitySources(summaries, start, last, offset, {
          intervalMs: interval,
          tasks: new Map(
            tasks.map((task) => [
              task.id,
              {
                title: task.title,
                project: projectNames.get(task.projectId || '') || '',
              },
            ]),
          ),
          maxSegments: kind === 'day' ? 250 : 150,
        }),
      );
      this.gaps.set(kind === 'day' ? recordGaps(summaries, interval) : []);
      if (kind !== 'day') {
        for (const review of daily.filter((entry) => entry.confirmed)) {
          sources.push({
            id: `review:${review.start}`,
            day: review.start,
            kind: 'review',
            text: this.reviewText(review.draft),
            project: '',
            minutes: 0,
          });
        }
      }
      // Monthly reports build on confirmed weekly reviews instead of rereading every day.
      for (const review of weekly.filter((entry) => entry.confirmed)) {
        sources.push({
          id: `review:${review.key}`,
          day: review.start < start ? start : review.start,
          kind: 'review',
          text: this.reviewText(review.draft),
          project: '',
          minutes: 0,
        });
      }
      this.confirmedDays.set(daily.filter((review) => review.confirmed).length);
      this.dailyList.set(daily);
      this.weeklyList.set(weekly);
      this.notes.set(notes);
      this.sources.set(sources);
      this.review.set(
        saved || {
          key,
          start,
          end,
          // Before generation, use work segments and completed tasks as progress.
          draft: this.observe()
            ? {
                ...localReviewDraft(sources),
                focus: sources
                  .filter((source) => source.kind === 'activity')
                  .map((source) => ({ text: source.text, sourceIds: [source.id] })),
                outcomes: localReviewDraft(sources).completed,
              }
            : localReviewDraft(sources),
          sources,
          confirmed: false,
          updated: Date.now(),
        },
      );
    } catch {
      if (generation === this._generation) {
        this.failed.set(true);
        this.status.set(T.DM.WORK_REVIEW.LOAD_ERROR);
      }
    } finally {
      if (generation === this._generation) this.loading.set(false);
    }
  }

  async generate(): Promise<void> {
    if (this.busy() || !this.review()) return;
    const requestedKey = this.review()!.key;
    const confirmed = await firstValueFrom(
      this._dialog
        .open(DialogConfirmComponent, {
          data: { title: T.DM.WORK_REVIEW.GENERATE, message: T.DM.WORK_REVIEW.CONSENT },
        })
        .afterClosed(),
    );
    if (!confirmed || this.review()?.key !== requestedKey) return;
    const generation = this._generation;
    const review = this.review()!;
    const sources = this.sources();
    if (!sources.length) {
      this.status.set(T.DM.WORK_REVIEW.EMPTY);
      return;
    }
    if (
      sources.length > 500 ||
      sources.some((source) => source.text.length > 12000) ||
      JSON.stringify(sources).length > 95000
    ) {
      this.status.set(T.DM.WORK_REVIEW.TOO_LARGE);
      return;
    }
    const id = crypto.randomUUID();
    this._requestId = id;
    this.editing.set(false);
    this.busy.set(true);
    this.status.set('');
    try {
      const style = this.template().style.trim();
      const result = await window.ea.generateWorkReview({
        id,
        start: review.start,
        end: review.end,
        sources,
        language: this._translate.currentLang || 'zh',
        maxSuggestions: 3,
        mode: this.observe() ? 'observe' : 'tasks',
        ...(style ? { style } : {}),
      });
      if (generation !== this._generation || this._requestId !== id) return;
      if (result.status === 'ok') {
        this.review.set({
          ...review,
          draft: result.draft,
          sources,
          confirmed: false,
          suggestionTaskId: undefined,
          acceptedSuggestions: undefined,
        });
        await this.persist(false);
        if (generation === this._generation && this._requestId === id) this.preview();
      } else
        this.status.set(
          result.status === 'disabled'
            ? T.DM.WORK_REVIEW.AI_DISABLED
            : T.DM.WORK_REVIEW.AI_ERROR,
        );
    } catch {
      if (generation === this._generation && this._requestId === id)
        this.status.set(T.DM.WORK_REVIEW.AI_ERROR);
    } finally {
      if (this._requestId === id) {
        this._requestId = undefined;
        this.busy.set(false);
      }
    }
  }

  async persist(confirmed: boolean): Promise<void> {
    const review = this.review();
    if (!review) return;
    const next = structuredClone({ ...review, confirmed, updated: Date.now() });
    if (confirmed) this.saving.set(true);
    const operation = this._persistQueue.then(() => this._store.save(next));
    this._persistQueue = operation.catch(() => undefined);
    try {
      await operation;
      if (this.review() === review) {
        this.review.set(next);
        this.status.set(
          confirmed ? T.DM.WORK_REVIEW.SAVED : T.DM.WORK_REVIEW.DRAFT_SAVED,
        );
      }
    } catch {
      this.status.set(T.DM.WORK_REVIEW.SAVE_ERROR);
    } finally {
      this.saving.set(false);
    }
  }

  updateIntro(text: string): void {
    this.review.update(
      (review) =>
        review && {
          ...review,
          confirmed: false,
          draft: { ...review.draft, intro: text },
        },
    );
    void this.persist(false);
  }
  updateItem(
    key: 'completed' | 'progress' | 'pending' | 'focus' | 'outcomes',
    index: number,
    text: string,
  ): void {
    this.review.update(
      (review) =>
        review && {
          ...review,
          confirmed: false,
          draft: {
            ...review.draft,
            [key]: (review.draft[key] || []).map((item, i) =>
              i === index ? { ...item, text } : item,
            ),
          },
        },
    );
    void this.persist(false);
  }

  startNote(): void {
    this.noteText = '';
    this.noteProject = '';
    this.noteStart = '';
    this.noteEnd = '';
    this.noteDay = [this.day(), this.period().end, this.today()].sort()[0];
    this.addingNote.set(true);
  }
  appendVoice(text: string): void {
    this.noteText = [this.noteText, text].filter(Boolean).join('\n');
  }
  async saveNote(): Promise<void> {
    if (
      !this.noteText.trim() ||
      (this.noteStart && this.noteEnd && this.noteEnd <= this.noteStart) ||
      !this.noteDay ||
      this.noteDay < this.period().start ||
      this.noteDay > this.period().end ||
      this.noteDay > this.today()
    )
      return;
    const generation = this._generation;
    const note: ReviewNote = {
      id: crypto.randomUUID(),
      day: this.noteDay,
      text: this.noteText.trim(),
      project: this.noteProject,
      start: this.noteStart,
      end: this.noteEnd,
    };
    this.saving.set(true);
    try {
      await this._store.saveNote(note);
      if (generation !== this._generation) return;
      this.notes.update((notes) => [...notes, note]);
      const source = reviewNoteSource(note);
      this.sources.update((sources) => [...sources, source]);
      this.review.update(
        (review) =>
          review && { ...review, confirmed: false, sources: [...review.sources, source] },
      );
      this.addingNote.set(false);
      await this.persist(false);
    } catch {
      this.status.set(T.DM.WORK_REVIEW.SAVE_ERROR);
    } finally {
      this.saving.set(false);
    }
  }

  isAccepted(item: WorkReviewItem): boolean {
    const review = this.review();
    return !!review && this._accepted(review).includes(item.text);
  }

  async acceptSuggestion(item: WorkReviewItem): Promise<void> {
    const review = this.review();
    if (!review || this._accepted(review).includes(item.text) || this.saving()) return;
    const date = this._nextPeriodStart();
    const confirmed = await firstValueFrom(
      this._dialog
        .open(DialogConfirmComponent, {
          data: {
            title: T.DM.WORK_REVIEW.ACCEPT,
            message: T.DM.WORK_REVIEW.ACCEPT_MESSAGE,
            translateParams: { date: getDbDateStr(date) },
          },
        })
        .afterClosed(),
    );
    const current = this.review();
    if (
      !confirmed ||
      !current ||
      current.key !== review.key ||
      this._accepted(current).includes(item.text)
    )
      return;
    const id = this._tasks.add(
      item.text,
      false,
      { dueDay: getDbDateStr(date) },
      true,
      true,
    );
    this.review.set({
      ...current,
      suggestionTaskId: current.suggestionTaskId || id,
      acceptedSuggestions: [...this._accepted(current), item.text],
    });
    await this.persist(current.confirmed);
  }

  selectTemplate(event: MatSelectChange): void {
    if (event.value === MANAGE_TEMPLATES) {
      event.source.value = this.template().id;
      void this.openTemplates();
      return;
    }
    this._selectTemplate(event.value as string);
  }

  async openTemplates(): Promise<void> {
    const data: ReportTemplatesDialogData = {
      templates: this.templates(),
      selectedId: this.template().id,
      kind: this.kind(),
      context: this.context(),
    };
    const result = await firstValueFrom(
      this._dialog
        .open<
          DialogReportTemplatesComponent,
          ReportTemplatesDialogData,
          ReportTemplatesDialogResult
        >(DialogReportTemplatesComponent, {
          data,
          width: '1100px',
          maxWidth: '96vw',
        })
        .afterClosed(),
    );
    if (!result) return;
    this.templates.set(result.templates);
    const chosen = result.templates.find((template) => template.id === result.selectedId);
    if (chosen?.kind === this.kind()) this._selectTemplate(chosen.id);
  }

  duration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours
      ? this._translate.instant(T.DM.REPORT.DURATION_HM, { hours, minutes: rest })
      : this._translate.instant(T.DM.REPORT.DURATION_M, { minutes: rest });
  }
  sourceLabel(source: ReportSectionSource): string {
    return reportSourceLabel(source);
  }
  dayStateLabel(state: DayState): string {
    return {
      confirmed: T.DM.REPORT.DAY_CONFIRMED,
      auto: T.DM.REPORT.DAY_AUTO,
      none: T.DM.REPORT.DAY_NONE,
      future: T.DM.REPORT.DAY_NONE,
    }[state];
  }
  /** Unfinished work whose first record in this period is two or more weeks old. */
  isStale(line: ReportLine): boolean {
    if (!line.day) return false;
    const last = this.period().end < this.today() ? this.period().end : this.today();
    return (
      new Date(`${last}T12:00:00`).getTime() -
        new Date(`${line.day}T12:00:00`).getTime() >=
      14 * 86400000
    );
  }

  preview(): void {
    if (!this.review() || this._panelRef) return;
    this.panelEditing.set(false);
    this.showSources.set(false);
    this._panelRef = this._dialog.open(this._panel(), {
      position: { top: '0', right: '0' },
      width: 'clamp(760px, 67vw, 1000px)',
      maxWidth: '100vw',
      height: '100dvh',
      maxHeight: '100dvh',
      panelClass: 'work-report-dialog',
      backdropClass: 'work-report-backdrop',
      autoFocus: 'dialog',
      ariaLabelledBy: 'work-report-title',
    });
    this._panelRef.afterClosed().subscribe(() => (this._panelRef = undefined));
  }

  reportLead(text: string): string {
    return text.match(/^[^：:\n]{1,36}(?:：|: )/)?.[0] || '';
  }

  async copy(): Promise<void> {
    const text = this.report()?.text;
    if (!text) return;
    this.status.set(
      this._clipboard.copy(text) ? T.DM.WORK_REVIEW.COPIED : T.DM.WORK_REVIEW.COPY_ERROR,
    );
  }
  async exportReport(): Promise<void> {
    const text = this.report()?.text;
    const review = this.review();
    if (!text || !review) return;
    const extension = this.template().format === 'markdown' ? 'md' : 'txt';
    try {
      await download(`DailyMirror-${this.kind()}-${review.start}.${extension}`, text);
    } catch {
      this.status.set(this.W.SAVE_ERROR);
    }
  }

  async export(): Promise<void> {
    try {
      await download(
        `DailyMirror-review-${this.review()?.start}.json`,
        JSON.stringify({ review: this.review(), notes: this.notes() }, null, 2),
      );
    } catch {
      this.status.set(T.DM.WORK_REVIEW.SAVE_ERROR);
    }
  }
  private _lines(source: ReportSectionSource, context: ReportContext): ReportLine[] {
    return reportLines(source, context);
  }
  private _accepted(review: SavedWorkReview): string[] {
    if (review.acceptedSuggestions) return review.acceptedSuggestions;
    // Reviews saved before multiple suggestions recorded only the first accepted task.
    const first = reportSuggestions(review.draft)[0];
    return review.suggestionTaskId && first ? [first.text] : [];
  }
  private _nextPeriodStart(): Date {
    const date = new Date(`${this.today()}T12:00:00`);
    if (this.kind() === 'day') date.setDate(date.getDate() + 1);
    else if (this.kind() === 'week')
      date.setDate(date.getDate() + 7 - ((date.getDay() + 6) % 7));
    else date.setMonth(date.getMonth() + 1, 1);
    return date;
  }
  private _dayText(day: string): string {
    return this.sources()
      .filter(
        (source) =>
          source.day === day &&
          (source.kind === 'completed' ||
            source.kind === 'progress' ||
            source.kind === 'note'),
      )
      .slice(0, 2)
      .map((source) => source.text)
      .join(' · ');
  }
  private _weekday(day: string): string {
    return new Intl.DateTimeFormat(this._translate.currentLang || undefined, {
      weekday: 'short',
    }).format(new Date(`${day}T12:00:00`));
  }
  private _selectTemplate(id: string): void {
    const kind = this.kind();
    this._selectedTemplates.update((selected) => ({ ...selected, [kind]: id }));
    this._store.setLastTemplate(kind, id);
  }
  private async _loadTemplates(): Promise<void> {
    const selected: Partial<Record<ReviewKind, string>> = {};
    for (const kind of ['day', 'week', 'month'] as const) {
      const id = this._store.lastTemplate(kind);
      if (id) selected[kind] = id;
    }
    this._selectedTemplates.set(selected);
    try {
      const custom = (await this._store.templates())
        .filter(validReportTemplate)
        .sort((a, b) => a.updated - b.updated);
      this.templates.set([...BUILTIN_REPORT_TEMPLATES, ...custom]);
    } catch {
      // Built-in templates keep the review usable when template storage is unavailable.
    }
  }
  private reviewText(draft: WorkReviewDraft): string {
    // Confirmed observation days feed weekly reports with what was actually worked on.
    if (draft.outcomes)
      return [
        draft.intro,
        ...[...(draft.focus || []), ...draft.outcomes].map((item) => `• ${item.text}`),
      ].join('\n');
    return [
      draft.intro,
      ...this._textSections.flatMap((section) => [
        this._translate.instant(section.label),
        ...draft[section.key].map((item) => `• ${item.text}`),
      ]),
    ].join('\n');
  }
}
