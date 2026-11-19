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
import { MatDialog } from '@angular/material/dialog';
import { DisplayPreferencesService, DM_DISPLAY_KEY } from './display-preferences.service';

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
    localStorage.removeItem(DM_DISPLAY_KEY);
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
        {
          provide: MatDialog,
          useValue: { open: () => ({ afterClosed: () => of('工作浏览器') }) },
        },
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
  afterEach(() => localStorage.removeItem(DM_DISPLAY_KEY));
  it('does not claim healthy recording when a live sample is stale or excluded', fakeAsync(() => {
    const fixture = setup();
    flushMicrotasks();
    const component = fixture.componentInstance;
    const sample = { app: 'et.exe', receivedAt: Date.now(), at: Date.now(), state: 'ok' };
    recorder.state.set({
      available: true,
      enabled: true,
      paused: false,
      status: 'recording',
      sample,
    });
    component.now.set(sample.at);
    expect(component.liveStatus()).toBe('DM.ACTIVITY.RECORDING');
    component.now.set(sample.at + 15000);
    expect(component.liveStatus()).toBe('DM.CAPTURE.STALE');
    recorder.state.set({
      available: true,
      enabled: true,
      paused: false,
      status: 'recording',
      sample: { ...sample, state: 'excluded' },
    });
    component.now.set(sample.at);
    expect(component.liveStatus()).toBe('DM.CAPTURE.EXCLUDED');
    fixture.destroy();
  }));
  it('updates all labels without changing raw app identities or durations', fakeAsync(() => {
    recorder.day.and.resolveTo({
      slices: [
        {
          id: 'edge',
          app: 'msedge.exe',
          start: midnight,
          end: midnight + 60000,
          afk: false,
        },
        {
          id: 'other',
          app: 'custom.exe',
          start: midnight + 60000,
          end: midnight + 120000,
          afk: false,
        },
      ],
      truncated: false,
    });
    const fixture = setup();
    flushMicrotasks();
    const component = fixture.componentInstance;
    expect(component.apps().find((entry) => entry.app === 'msedge.exe')!.name).toBe(
      'Microsoft Edge',
    );
    const total = component.summary().total;
    void component.rename('msedge.exe');
    flushMicrotasks();
    expect(component.apps().find((entry) => entry.app === 'msedge.exe')!.name).toBe(
      '工作浏览器',
    );
    expect(
      component.chart().datasets.find((dataset) => dataset.label === '工作浏览器')?.label,
    ).toBe('工作浏览器');
    expect(component.daySlices()[0].name).toBe('工作浏览器');
    TestBed.inject(DisplayPreferencesService).update({
      appAliases: { ['msedge.exe']: '相同名称', ['custom.exe']: '相同名称' },
    });
    expect(component.apps().length).toBe(2);
    expect(component.summary().total).toBe(total);
    expect(component.slices()[0].app).toBe('msedge.exe');
    fixture.destroy();
  }));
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
  it('collapses secondary timeline apps without deleting slices or changing totals', fakeAsync(() => {
    recorder.day.and.resolveTo({
      slices: Array.from({ length: 8 }, (_, i) => ({
        id: `slice-${i}`,
        app: `app${i}.exe`,
        start: midnight + Math.imul(i, 60000),
        end: midnight + Math.imul(i + 1, 60000),
        afk: false,
      })),
      truncated: false,
    });
    const fixture = setup();
    flushMicrotasks();
    const component = fixture.componentInstance;
    expect(component.visibleApps().length).toBe(6);
    expect(component.daySlices().length).toBe(8);
    expect(
      component
        .daySlices()
        .filter((slice) => slice.displayColor === 'var(--text-color-muted)').length,
    ).toBe(2);
    component.showAllApps.set(true);
    expect(component.visibleApps().length).toBe(8);
    expect(component.summary().total).toBe(480000);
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
