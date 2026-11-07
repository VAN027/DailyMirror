import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  OnDestroy,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatOption } from '@angular/material/select';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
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
import {
  localReviewDraft,
  reviewNoteSource,
  reviewPeriod,
  reviewTaskSources,
  ReviewNote,
  ReviewRange,
  SavedWorkReview,
} from './work-review.util';
import { getDbDateStr } from '../../util/get-db-date-str';
import { download } from '../../util/download';
import { T } from '../../t.const';

@Component({
  selector: 'dm-work-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSelect,
    MatOption,
    RouterLink,
    TranslatePipe,
    CollapsibleComponent,
    VoiceTaskButtonComponent,
  ],
  templateUrl: './work-review.component.html',
  styleUrl: './work-review.component.scss',
})
export class WorkReviewComponent implements OnDestroy {
  readonly T = T;
  readonly day = input.required<string>();
  readonly range = input<ReviewRange>('day');
  readonly projects = inject(ProjectService);
  private readonly _tasks = inject(TaskService);
  private readonly _date = inject(DateService);
  private readonly _store = inject(WorkReviewStorageService);
  private readonly _dialog = inject(MatDialog);
  private readonly _translate = inject(TranslateService);
  private readonly _clipboard = inject(Clipboard);
  readonly available = IS_ELECTRON && !!window.ea?.generateWorkReview;
  readonly period = computed(() => reviewPeriod(this.day(), this.range()));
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
  readonly sections = [
    { key: 'completed', label: T.DM.WORK_REVIEW.COMPLETED },
    { key: 'progress', label: T.DM.WORK_REVIEW.PROGRESS },
    { key: 'pending', label: T.DM.WORK_REVIEW.PENDING },
  ] as const;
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
    effect(() => {
      const { start, end } = this.period();
      untracked(() => void this.load(start, end));
    });
  }

  ngOnDestroy(): void {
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
    const generation = ++this._generation;
    this.cancel();
    this.loading.set(true);
    this.failed.set(false);
    this.status.set('');
    this.review.set(null);
    this.editing.set(false);
    this.addingNote.set(false);
    try {
      const key = `${this.range() === 'day' ? 'day' : 'week'}:${start}`;
      await this._persistQueue;
      const [tasks, notes, saved, daily] = await Promise.all([
        this._tasks.getAllTasksEverywhere(),
        this._store.notes(start, end),
        this._store.get(key),
        this._store.dailyReviews(start, end),
      ]);
      if (generation !== this._generation) return;
      const sources = reviewTaskSources(
        tasks,
        start,
        end < this.today() ? end : this.today(),
        this._date.getStartOfNextDayDiffMs(),
        new Map(this.projects.list().map((project) => [project.id, project.title])),
      );
      sources.push(...notes.map(reviewNoteSource));
      if (this.range() !== 'day') {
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
      this.confirmedDays.set(daily.filter((review) => review.confirmed).length);
      this.notes.set(notes);
      this.sources.set(sources);
      this.review.set(
        saved || {
          key,
          start,
          end,
          draft: localReviewDraft(sources),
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
      const result = await window.ea.generateWorkReview({
        id,
        start: review.start,
        end: review.end,
        sources,
        language: this._translate.currentLang || 'zh',
      });
      if (generation !== this._generation || this._requestId !== id) return;
      if (result.status === 'ok') {
        this.review.set({
          ...review,
          draft: result.draft,
          sources,
          confirmed: false,
          suggestionTaskId: undefined,
        });
        await this.persist(false);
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
    key: 'completed' | 'progress' | 'pending',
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
            [key]: review.draft[key].map((item, i) =>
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

  async acceptSuggestion(item: WorkReviewItem): Promise<void> {
    const review = this.review();
    if (!review || review.suggestionTaskId || this.saving()) return;
    const date = new Date(`${this.today()}T12:00:00`);
    date.setDate(
      date.getDate() + (this.range() === 'day' ? 1 : 7 - ((date.getDay() + 6) % 7)),
    );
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
    if (
      !confirmed ||
      this.review()?.key !== review.key ||
      this.review()?.suggestionTaskId
    )
      return;
    const id = this._tasks.add(
      item.text,
      false,
      { dueDay: getDbDateStr(date) },
      true,
      true,
    );
    this.review.set({ ...review, suggestionTaskId: id });
    await this.persist(review.confirmed);
  }

  async copy(): Promise<void> {
    const review = this.review();
    if (review)
      this.status.set(
        this._clipboard.copy(
          `${review.start} — ${review.end}\n${this.reviewText(review.draft)}\n${this.notes()
            .map((note) => note.text)
            .join('\n')}`,
        )
          ? T.DM.WORK_REVIEW.COPIED
          : T.DM.WORK_REVIEW.COPY_ERROR,
      );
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
  private reviewText(draft: WorkReviewDraft): string {
    return [
      draft.intro,
      ...this.sections.flatMap((section) => [
        this._translate.instant(section.label),
        ...draft[section.key].map((item) => `• ${item.text}`),
      ]),
    ].join('\n');
  }
}
