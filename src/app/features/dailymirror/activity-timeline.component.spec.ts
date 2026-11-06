import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { ActivityTimelineComponent } from './activity-timeline.component';
import { ActivityRecordingService } from './activity-recording.service';
import { DateService } from '../../core/date/date.service';
import { GlobalThemeService } from '../../core/theme/global-theme.service';
import { TaskService } from '../tasks/task.service';
import { ActivityDay } from '../../../../electron/shared-with-frontend/activity-recording.model';

describe('ActivityTimelineComponent', () => {
  const day = '2026-11-06';
  const midnight = new Date(2026, 10, 6).getTime();
  let recorder: {
    available: boolean;
    state: ReturnType<typeof signal>;
    refresh: jasmine.Spy;
    day: jasmine.Spy;
    annotate: jasmine.Spy;
  };
  beforeEach(() => {
    recorder = {
      available: true,
      state: signal({ available: true }),
      refresh: jasmine.createSpy().and.resolveTo(undefined),
      day: jasmine.createSpy().and.resolveTo({ slices: [], truncated: false }),
      annotate: jasmine.createSpy().and.resolveTo(undefined),
    };
    TestBed.configureTestingModule({
      imports: [ActivityTimelineComponent],
      providers: [
        { provide: ActivityRecordingService, useValue: recorder },
        {
          provide: DateService,
          useValue: { todayStr: () => day, getStartOfNextDayDiffMs: () => 0 },
        },
        { provide: GlobalThemeService, useValue: { isDarkTheme: signal(false) } },
        { provide: TaskService, useValue: { allTasks$: of([]) } },
        { provide: TranslateService, useValue: { instant: (value: string) => value } },
      ],
    }).overrideComponent(ActivityTimelineComponent, {
      set: { template: '', imports: [] },
    });
  });
  const setup = (): ReturnType<
    typeof TestBed.createComponent<ActivityTimelineComponent>
  > => {
    const fixture = TestBed.createComponent(ActivityTimelineComponent);
    fixture.componentRef.setInput('day', day);
    fixture.detectChanges();
    return fixture;
  };
  it('ignores an older request that completes after a range change', fakeAsync(() => {
    let resolveOld!: (value: ActivityDay) => void;
    recorder.day.and.returnValues(
      new Promise<ActivityDay>((resolve) => {
        resolveOld = resolve;
      }),
      Promise.resolve({ slices: [], truncated: true }),
    );
    const fixture = setup();
    flushMicrotasks();
    fixture.componentRef.setInput('days', 7);
    fixture.detectChanges();
    flushMicrotasks();
    resolveOld({
      slices: [
        { id: 'old', start: midnight, end: midnight + 1000, app: 'Old', afk: false },
      ],
      truncated: false,
    });
    flushMicrotasks();
    expect(fixture.componentInstance.slices()).toEqual([]);
    expect(fixture.componentInstance.truncated()).toBeTrue();
    fixture.destroy();
  }));
  it('keeps the selected-day annotation attached to a midnight-crossing range', fakeAsync(() => {
    recorder.day.and.resolveTo({
      slices: [
        {
          id: `1:${midnight - 1000}`,
          start: midnight - 1000,
          end: midnight + 1000,
          app: 'Excel',
          afk: null,
        },
      ],
      truncated: false,
      annotations: { [`1:${midnight}`]: { taskId: null, note: 'kept' } },
    });
    const fixture = setup();
    fixture.componentRef.setInput('days', 7);
    fixture.detectChanges();
    flushMicrotasks();
    const component = fixture.componentInstance;
    expect(component.selected()?.id).toBe(`1:${midnight}`);
    expect(component.selected()?.annotation?.note).toBe('kept');
    component.edit(component.selected()!);
    component.note = 'updated';
    void component.save(component.selected()!);
    flushMicrotasks();
    expect(recorder.annotate).toHaveBeenCalledWith(`1:${midnight}`, {
      taskId: null,
      note: 'updated',
    });
    expect(component.selected()?.annotation?.note).toBe('updated');
    fixture.destroy();
  }));
  it('reports failure without presenting an empty result as success and supports retry', fakeAsync(() => {
    recorder.day.and.rejectWith(new Error('offline'));
    const fixture = setup();
    flushMicrotasks();
    expect(fixture.componentInstance.failed()).toBeTrue();
    expect(fixture.componentInstance.loading()).toBeFalse();
    recorder.day.and.resolveTo({ slices: [], truncated: false });
    void fixture.componentInstance.load();
    flushMicrotasks();
    expect(fixture.componentInstance.failed()).toBeFalse();
    fixture.destroy();
  }));
});
