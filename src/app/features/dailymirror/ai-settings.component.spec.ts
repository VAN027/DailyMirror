import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FormlyModule } from '@ngx-formly/core';
import { TranslateModule } from '@ngx-translate/core';
import { AiSettingsComponent } from './ai-settings.component';
import { SnackService } from '../../core/snack/snack.service';
import { AiSettingsState } from '../../../../electron/shared-with-frontend/ai-settings.model';

describe('AiSettingsComponent', () => {
  const initial: AiSettingsState = {
    enabled: false,
    baseUrl: 'https://model.example/v1',
    model: 'model',
    hasKey: true,
    storageAvailable: true,
  };
  let component: AiSettingsComponent;
  let save: jasmine.Spy;
  let testConnection: jasmine.Spy;
  beforeEach(() => {
    save = jasmine.createSpy();
    save.and.callFake(async (value) => ({
      ...initial,
      ...value,
      hasKey: value.apiKey !== '',
    }));
    testConnection = jasmine.createSpy().and.resolveTo({ ok: true });
    (window as unknown as { ea: unknown }).ea = {
      getAiSettings: async () => initial,
      saveAiSettings: save,
      testAiConnection: testConnection,
    };
    TestBed.configureTestingModule({
      imports: [AiSettingsComponent, FormlyModule.forRoot(), TranslateModule.forRoot()],
      providers: [
        provideNoopAnimations(),
        { provide: SnackService, useValue: { open: jasmine.createSpy() } },
      ],
    });
    component = TestBed.createComponent(AiSettingsComponent).componentInstance;
  });
  afterEach(() => {
    delete (window as unknown as { ea?: unknown }).ea;
  });
  it('loads only key presence and leaves the input empty', async () => {
    await component.load();
    expect(component.apiKey).toBe('');
    expect(component.state()?.hasKey).toBeTrue();
    expect(component.enabledControl.value).toBeFalse();
  });
  it('preserves a saved key when another field changes', async () => {
    await component.load();
    component.model = 'new-model';
    await component.save();
    expect(save.calls.mostRecent().args[0].apiKey).toBeUndefined();
    expect(save.calls.mostRecent().args[0].model).toBe('new-model');
  });
  it('clears the typed secret after saving and explicitly removes saved keys', async () => {
    await component.load();
    component.apiKey = 'new-key';
    await component.save();
    expect(component.apiKey).toBe('');
    await component.save(true);
    expect(save.calls.mostRecent().args[0].apiKey).toBe('');
  });
  it('tests only after saving the current connection', async () => {
    await component.load();
    await component.test();
    expect(save).toHaveBeenCalled();
    expect(testConnection).toHaveBeenCalled();
    expect(component.message()).toBe(component.T.DM.AI.CONNECTED);
  });
  it('does not test after a failed save and rolls back the switch', async () => {
    await component.load();
    save.and.rejectWith(new Error('STORAGE'));
    component.enabledControl.setValue(true);
    await component.test();
    expect(testConnection).not.toHaveBeenCalled();
    expect(component.enabledControl.value).toBeFalse();
  });
  it('renders the reused settings controls without a plaintext saved key', async () => {
    const fixture = TestBed.createComponent(AiSettingsComponent);
    Object.defineProperty(fixture.componentInstance, 'available', { value: true });
    fixture.componentRef.setInput('isExpanded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('formly-field-mat-slide-toggle'),
    ).not.toBeNull();
    expect(fixture.nativeElement.querySelector('input[type=password]').value).toBe('');
  });
});
