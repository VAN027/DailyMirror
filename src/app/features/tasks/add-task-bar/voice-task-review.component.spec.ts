import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { DateTimeFormatService } from '../../../core/date-time-format/date-time-format.service';
import { INITIAL_ADD_TASK_BAR_STATE } from './add-task-bar.const';
import { VoiceReviewRow, VoiceTaskReviewComponent } from './voice-task-review.component';

describe('VoiceTaskReviewComponent', () => {
  const row: VoiceReviewRow = {
    id: 'first',
    title: '确认报价',
    state: { ...INITIAL_ADD_TASK_BAR_STATE, date: '2026-11-06', time: '15:00' },
    selected: true,
    needsTime: false,
    needsReview: false,
    project: '收件箱',
  };
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        VoiceTaskReviewComponent,
        NoopAnimationsModule,
        TranslateModule.forRoot(),
      ],
      providers: [
        { provide: DateTimeFormatService, useValue: { textLocale: () => 'zh-CN' } },
      ],
    }).compileComponents();
  });
  const setup = (rows = [row]): ComponentFixture<VoiceTaskReviewComponent> => {
    const fixture = TestBed.createComponent(VoiceTaskReviewComponent);
    fixture.componentRef.setInput('rows', rows);
    fixture.componentRef.setInput('today', '2026-11-05');
    fixture.componentRef.setInput('original', 'private raw recording text');
    fixture.detectChanges();
    return fixture;
  };
  it('keeps raw text collapsed and shows one editable card per task', () => {
    const fixture = setup([row, { ...row, id: 'second', title: '交周报' }]);
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('mat-card').length).toBe(2);
    expect(root.querySelectorAll('textarea').length).toBe(2);
    expect(root.querySelector('.source-text')).toBeNull();
    expect(root.querySelectorAll('mat-menu').length).toBe(2);
  });
  it('counts only selected, ready and uncreated drafts', () => {
    const fixture = setup([
      row,
      { ...row, id: 'unchecked', selected: false },
      { ...row, id: 'uncertain', needsTime: true },
      { ...row, id: 'created', createdId: 'task' },
    ]);
    expect(fixture.componentInstance.selectedCount()).toBe(1);
  });
  it('emits the edited draft id without changing another draft', () => {
    const fixture = setup();
    const changed = jasmine.createSpy('changed');
    fixture.componentInstance.titleChanged.subscribe(changed);
    const input: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
    input.value = '找张三确认报价';
    input.dispatchEvent(new Event('input'));
    expect(changed).toHaveBeenCalledWith({ id: 'first', title: '找张三确认报价' });
    expect(row.title).toBe('确认报价');
  });
  it('disables submission and editing during organization', async () => {
    const fixture = setup();
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').disabled).toBeTrue();
    expect(
      fixture.nativeElement.querySelector('footer button:last-child').disabled,
    ).toBeTrue();
  });
});
