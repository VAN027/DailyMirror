import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { DialogConfirmComponent } from '../../ui/dialog-confirm/dialog-confirm.component';
import { Clipboard } from '@angular/cdk/clipboard';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { WorkReviewComponent } from './work-review.component';
import { WorkReviewStorageService } from './work-review-storage.service';
import { TaskService } from '../tasks/task.service';
import { ProjectService } from '../project/project.service';
import { DateService } from '../../core/date/date.service';
import { SnackService } from '../../core/snack/snack.service';
import { createTask } from '../tasks/task.test-helper';
import { localReviewDraft, SavedWorkReview, ReviewNote } from './work-review.util';

describe('WorkReviewComponent', () => {
  const saved = new Map<string, SavedWorkReview>();
  let notes: ReviewNote[];
  let consent = true;
  let generated: jasmine.Spy;
  let add: jasmine.Spy;
  let failStorage = false;
  let copied: jasmine.Spy;
  let originalEa: typeof window.ea;
  beforeEach(() => {
    saved.clear();
    notes = [];
    consent = true;
    failStorage = false;
    originalEa = window.ea;
    generated = jasmine.createSpy().and.resolveTo({
      status: 'ok',
      draft: { ...localReviewDraft([]), intro: '今日进展' },
    });
    add = jasmine.createSpy().and.returnValue('new-task');
    copied = jasmine.createSpy().and.returnValue(true);
    window.ea = {
      generateWorkReview: generated,
      cancelVoiceOrganization: async () => undefined,
    } as unknown as typeof window.ea;
    TestBed.configureTestingModule({
      imports: [WorkReviewComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        {
          provide: TaskService,
          useValue: {
            getAllTasksEverywhere: async () => [
              createTask({
                id: 'done',
                title: '提交周报',
                isDone: true,
                doneOn: new Date('2026-11-06T12:00:00').getTime(),
              }),
            ],
            add,
          },
        },
        { provide: ProjectService, useValue: { list: signal([]) } },
        {
          provide: DateService,
          useValue: { todayStr: () => '2026-11-06', getStartOfNextDayDiffMs: () => 0 },
        },
        { provide: Clipboard, useValue: { copy: copied } },
        { provide: SnackService, useValue: { open: () => undefined } },
        {
          provide: WorkReviewStorageService,
          useValue: {
            get: async (key: string) => saved.get(key),
            notes: async () => notes,
            dailyReviews: async () => [],
            weeklyReviews: async () => [],
            templates: async () => [],
            saveTemplate: async () => undefined,
            deleteTemplate: async () => undefined,
            lastTemplate: () => undefined,
            setLastTemplate: () => undefined,
            save: async (review: SavedWorkReview) => {
              if (failStorage) throw new Error('storage');
              saved.set(review.key, review);
            },
            saveNote: async (note: ReviewNote) => {
              notes = [...notes, note];
            },
          },
        },
      ],
    });
  });
  afterEach(() => {
    window.ea = originalEa;
  });
  const setup = async (): Promise<{
    fixture: ComponentFixture<WorkReviewComponent>;
    component: WorkReviewComponent;
  }> => {
    spyOn(TestBed.inject(MatDialog), 'open')
      .and.callThrough()
      .withArgs(DialogConfirmComponent, jasmine.anything())
      .and.returnValue({
        afterClosed: () => of(consent),
      } as MatDialogRef<DialogConfirmComponent>);
    const fixture = TestBed.createComponent(WorkReviewComponent);
    fixture.componentRef.setInput('day', '2026-11-06');
    fixture.detectChanges();
    await fixture.whenStable();
    await fixture.componentInstance.load();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
  };
  it('renders real completed tasks and saves a confirmed review', async () => {
    const { fixture, component } = await setup();
    expect(fixture.nativeElement.textContent).toContain('提交周报');
    await component.persist(true);
    expect(saved.get('day:2026-11-06')?.confirmed).toBeTrue();
  });
  it('never calls AI without user confirmation', async () => {
    const { component } = await setup();
    consent = false;
    await component.generate();
    expect(generated).not.toHaveBeenCalled();
  });
  it('retains saved evidence even if a source task no longer exists', async () => {
    const { component } = await setup();
    await component.persist(true);
    component.sources.set([]);
    expect(component.evidence()[0].text).toBe('提交周报');
  });
  it('preserves the existing draft when AI fails', async () => {
    const { component } = await setup();
    const before = component.review();
    generated.and.resolveTo({ status: 'error', error: 'NETWORK' });
    await component.generate();
    expect(component.review()).toBe(before);
  });
  it('stores AI drafts separately from confirmation and never sends app activity', async () => {
    const { component } = await setup();
    await component.generate();
    expect(saved.get('day:2026-11-06')?.confirmed).toBeFalse();
    expect(component.review()?.draft.intro).toBe('今日进展');
    expect(Object.keys(generated.calls.mostRecent().args[0]).sort()).toEqual([
      'end',
      'id',
      'language',
      'maxSuggestions',
      'mode',
      'sources',
      'start',
    ]);
    expect(add).not.toHaveBeenCalled();
  });
  it('keeps the draft in memory and reports a storage failure', async () => {
    const { component } = await setup();
    failStorage = true;
    await component.persist(true);
    expect(component.review()?.confirmed).toBeFalse();
    expect(component.status()).toContain('SAVE_ERROR');
  });
  it('supplements work without creating a task and persists it', async () => {
    const { component } = await setup();
    component.startNote();
    component.noteText = '临时会议';
    await component.saveNote();
    expect(notes[0].text).toBe('临时会议');
    expect(component.sources().some((source) => source.kind === 'note')).toBeTrue();
    expect(add).not.toHaveBeenCalled();
  });
  it('creates one task only after confirmation, without interpreting task short syntax', async () => {
    const { component } = await setup();
    const suggestion = { text: '筛选案例 #原文', sourceIds: ['task:done'] };
    component.review.update(
      (review) => review && { ...review, draft: { ...review.draft, suggestion } },
    );
    consent = false;
    await component.acceptSuggestion(suggestion);
    expect(add).not.toHaveBeenCalled();
    consent = true;
    await component.acceptSuggestion(suggestion);
    await component.acceptSuggestion(suggestion);
    expect(add).toHaveBeenCalledOnceWith(
      '筛选案例 #原文',
      false,
      { dueDay: '2026-11-07' },
      true,
      true,
    );
  });
  it('ignores late AI results after navigating to a different period', async () => {
    const { fixture, component } = await setup();
    let finish!: (value: unknown) => void;
    generated.and.returnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = component.generate();
    await Promise.resolve();
    await Promise.resolve();
    fixture.componentRef.setInput('day', '2026-11-05');
    fixture.detectChanges();
    await fixture.whenStable();
    await component.load();
    finish({ status: 'ok', draft: { ...localReviewDraft([]), intro: 'stale' } });
    await pending;
    expect(component.review()?.start).toBe('2026-11-05');
    expect(component.review()?.draft.intro).not.toBe('stale');
  });
  it('opens the report on success, edits the draft and copies it without source details', async () => {
    const { component, fixture } = await setup();
    generated.and.resolveTo({
      status: 'ok',
      draft: {
        ...localReviewDraft([]),
        intro: '今日进展',
        focus: [{ text: '项目：整理资料', sourceIds: ['task:done'] }],
      },
    });
    await component.generate();
    fixture.detectChanges();
    await fixture.whenStable();
    const panel = document.querySelector<HTMLElement>('.report-panel')!;
    expect(panel.querySelector('li strong')?.textContent).toBe('项目：');
    expect(panel.textContent).not.toContain('提交周报');
    panel.querySelector<HTMLButtonElement>('.report-meta button')!.click();
    fixture.detectChanges();
    expect(panel.querySelector('aside')?.textContent).toContain('提交周报');
    const buttons = panel.querySelectorAll<HTMLButtonElement>('footer button');
    buttons[0].click();
    fixture.detectChanges();
    const field = panel.querySelectorAll('textarea')[1];
    field.value = '调整后的正文';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    buttons[1].click();
    await fixture.whenStable();
    expect(copied).toHaveBeenCalledWith(component.report()!.text);
    expect(component.report()!.text).toContain('调整后的正文');
    expect(component.report()!.text).not.toContain('提交周报');
    expect(saved.get(component.review()!.key)?.draft.focus?.[0].text).toBe(
      '调整后的正文',
    );
    expect(generated).toHaveBeenCalledTimes(1);
  });
  it('copies the report in the selected template format', async () => {
    const { component } = await setup();
    component.selectTemplate({
      value: 'builtin:day-company',
      source: {},
    } as unknown as Parameters<WorkReviewComponent['selectTemplate']>[0]);
    await component.copy();
    const text = copied.calls.mostRecent().args[0] as string;
    expect(text).toContain('DM.REPORT.TODAY_DONE');
    expect(text).toContain('1. 提交周报');
  });
  it('lets each of several suggestions be confirmed once', async () => {
    const { component } = await setup();
    const first = { text: '筛选案例', sourceIds: ['task:done'] };
    const second = { text: '整理周报', sourceIds: ['task:done'] };
    component.review.update(
      (review) =>
        review && {
          ...review,
          draft: { ...review.draft, suggestion: first, suggestions: [first, second] },
        },
    );
    await component.acceptSuggestion(first);
    await component.acceptSuggestion(second);
    await component.acceptSuggestion(second);
    expect(add).toHaveBeenCalledTimes(2);
    expect(component.isAccepted(second)).toBeTrue();
    expect(component.context()?.acceptedSuggestions).toEqual(['筛选案例', '整理周报']);
  });
  it('loads a calendar month and keeps it under its own key', async () => {
    const { fixture, component } = await setup();
    fixture.componentRef.setInput('range', 'month');
    fixture.detectChanges();
    await component.load();
    expect(component.review()?.key).toBe('month:2026-11-01');
    expect(component.monthDays().length).toBe(30);
    expect(component.template().id).toBe('builtin:month-observe');
  });

  it('defaults to the observation report and asks the AI for it', async () => {
    const { component } = await setup();
    expect(component.observe()).toBeTrue();
    expect(component.review()?.draft.outcomes?.map((item) => item.text)).toEqual([
      '提交周报',
    ]);
    await component.generate();
    expect(generated.calls.mostRecent().args[0].mode).toBe('observe');
    component.selectTemplate({
      value: 'builtin:day-default',
      source: {},
    } as unknown as Parameters<WorkReviewComponent['selectTemplate']>[0]);
    expect(component.observe()).toBeFalse();
  });
});
