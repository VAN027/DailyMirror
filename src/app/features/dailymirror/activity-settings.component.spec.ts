import { signal } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FormlyModule } from '@ngx-formly/core';
import { TranslateModule } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { ActivitySettingsComponent } from './activity-settings.component';
import { ActivityRecordingService } from './activity-recording.service';
import {
  ActivityRecordingSettings,
  ActivityRecordingState,
} from '../../../../electron/shared-with-frontend/activity-recording.model';

describe('ActivitySettingsComponent', () => {
  let fixture: ComponentFixture<ActivitySettingsComponent>;
  let component: ActivitySettingsComponent;
  const initial: ActivityRecordingState = {
    enabled: false,
    paused: true,
    excludedApps: [],
    available: true,
    status: 'off',
    dataPath: 'original',
  };
  const state = signal<ActivityRecordingState>(initial);
  let save: jasmine.Spy;
  let choose: jasmine.Spy;
  let consent = false;
  let captureSave: jasmine.Spy;
  beforeEach(async () => {
    consent = false;
    captureSave = jasmine.createSpy().and.resolveTo();
    state.set(initial);
    save = jasmine
      .createSpy()
      .and.callFake(async (settings: ActivityRecordingSettings) =>
        state.set({ ...state(), ...settings }),
      );
    choose = jasmine
      .createSpy()
      .and.callFake(async () =>
        state.set({ ...state(), dataPath: 'selected', paused: true }),
      );
    TestBed.configureTestingModule({
      imports: [
        ActivitySettingsComponent,
        FormlyModule.forRoot(),
        TranslateModule.forRoot(),
      ],
      providers: [
        {
          provide: MatDialog,
          useValue: { open: () => ({ afterClosed: () => of(consent) }) },
        },
        provideNoopAnimations(),
        {
          provide: ActivityRecordingService,
          useValue: {
            available: true,
            state,
            failed: signal(false),
            refresh: async () => {},
            save,
            chooseDirectory: choose,
            saveScreenshots: captureSave,
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ActivitySettingsComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('isExpanded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());
  it('does not enable screenshots when the full-screen consent is cancelled', async () => {
    component.screenshotEnabled.setValue(true);
    component.captureDisplay = '1';
    await component.saveScreenshots();
    expect(captureSave).not.toHaveBeenCalled();
    expect(component.screenshotEnabled.value).toBeFalse();
  });
  it('passes the explicitly chosen display and interval after consent', async () => {
    consent = true;
    component.screenshotEnabled.setValue(true);
    component.captureDisplay = '1';
    component.captureInterval = 60;
    await component.saveScreenshots();
    expect(captureSave).toHaveBeenCalledWith(true, 60, '1', false, '');
  });
  it('allows preparing an interval while capture remains disabled', async () => {
    component.captureInterval = 60;
    component.captureDisplay = '1';
    await component.saveScreenshots();
    expect(captureSave).toHaveBeenCalledWith(false, 60, '1', false, '');
  });
  it('saves capture with summaries off when the AI upload consent is cancelled', async () => {
    state.set({
      ...initial,
      screenshots: {
        enabled: true,
        intervalSeconds: 300,
        displayId: '1',
        path: '',
        error: false,
      },
    });
    component.screenshotEnabled.setValue(true);
    component.screenshotSummarize.setValue(true);
    component.captureDisplay = '1';
    component.captureInterval = 60;
    await component.saveScreenshots();
    expect(captureSave).toHaveBeenCalledWith(true, 60, '1', false, '');
    expect(component.screenshotSummarize.value).toBeFalse();
  });
  it('keeps exclusions and paths collapsed and only uses existing disclosure chevrons', () => {
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(fixture.nativeElement.querySelector('.activity-data input')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('formly-field-mat-slide-toggle mat-icon'),
    ).toBeNull();
    fixture.nativeElement
      .querySelector('.activity-exclusions .collapsible-header')
      .click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea')).not.toBeNull();
  });
  it('does not save unfinished exclusions when enabling and resumes a previously paused setup', async () => {
    component.excluded = 'unfinished.exe';
    component.enabled.setValue(true);
    await component.save();
    expect(save).toHaveBeenCalledWith({ enabled: true, paused: false, excludedApps: [] });
  });
  it('saves exclusions separately without resuming a paused recorder', async () => {
    component.excluded = 'private.exe\n\n other.exe ';
    await component.save(true);
    expect(save).toHaveBeenCalledWith({
      enabled: false,
      paused: true,
      excludedApps: ['private.exe', 'other.exe'],
    });
  });
  it('shows completion only when the directory changed', async () => {
    await component.manage('directory');
    expect(component.directoryChanged()).toBeTrue();
    expect(component.busy()).toBeFalse();
    choose.and.resolveTo();
    await component.manage('directory');
    expect(component.directoryChanged()).toBeFalse();
  });
  it('shows a directory-specific error and keeps the original path on failure', async () => {
    choose.and.rejectWith(new Error('ACTIVITY_DIRECTORY_OCCUPIED'));
    await component.manage('directory');
    expect(component.directoryFailed()).toBeTrue();
    expect(component.directoryChanged()).toBeFalse();
    expect(state().dataPath).toBe('original');
    expect(component.busy()).toBeFalse();
  });

  it('shows the display being captured, but keeps an unsaved choice', () => {
    state.set({
      ...initial,
      displays: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      screenshots: {
        enabled: true,
        intervalSeconds: 300,
        displayId: 'gone',
        activeDisplayId: 'b',
        path: '',
        error: false,
      },
    });
    const sync = (): void =>
      (component as unknown as { _syncDisplay: () => void })._syncDisplay();
    sync();
    expect(component.captureDisplay).toBe('b');
    component.captureDisplay = 'a';
    component.displayTouched = true;
    sync();
    expect(component.captureDisplay).toBe('a');
  });
});
