import { TestBed } from '@angular/core/testing';
import { VoiceTaskButtonComponent } from './voice-task-button.component';
import { SnackService } from '../../../core/snack/snack.service';

describe('VoiceTaskButtonComponent recording lifecycle', () => {
  let component: VoiceTaskButtonComponent;
  let stopTrack: jasmine.Spy;
  let stream: MediaStream;
  let stopRecorder: jasmine.Spy;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: SnackService, useValue: { open: jasmine.createSpy('open') } },
      ],
    });
    component = TestBed.runInInjectionContext(() => new VoiceTaskButtonComponent());
    stopTrack = jasmine.createSpy('stop');
    stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    stopRecorder = jasmine.createSpy('stop');
    spyOn(window, 'MediaRecorder').and.returnValue({
      start: () => undefined,
      stop: stopRecorder,
      state: 'recording',
    } as unknown as MediaRecorder);
  });
  afterEach(() => {
    component.ngOnDestroy();
    delete (window as unknown as { ea?: unknown }).ea;
  });
  const finishRecording = async (): Promise<void> => {
    spyOn(navigator.mediaDevices, 'getUserMedia').and.resolveTo(stream);
    spyOn(window, 'AudioContext').and.returnValue({
      decodeAudioData: async () => ({ duration: 1 }),
      close: async () => undefined,
    } as unknown as AudioContext);
    spyOn(window, 'OfflineAudioContext').and.returnValue({
      createBufferSource: () => ({ connect: () => undefined, start: () => undefined }),
      destination: {},
      startRendering: async () => ({ getChannelData: () => new Float32Array([0]) }),
    } as unknown as OfflineAudioContext);
    await component.toggle();
    const recorder = (window.MediaRecorder as unknown as jasmine.Spy).calls.mostRecent()
      .returnValue as MediaRecorder;
    recorder.onstop?.call(recorder, new Event('stop'));
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 15; i++)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
  };
  it('transcription-only mode does not call task AI or rewrite work records', async () => {
    const fixture = TestBed.createComponent(VoiceTaskButtonComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('transcribeOnly', true);
    const organize = jasmine.createSpy();
    (window as unknown as { ea: unknown }).ea = {
      transcribeVoice: async () => ({ text: '下午协助客户排查问题' }),
      organizeVoice: organize,
    };
    const recognized = jasmine.createSpy();
    component.recognized.subscribe(recognized);
    await finishRecording();
    await settle();
    expect(recognized).toHaveBeenCalledWith('下午协助客户排查问题');
    expect(organize).not.toHaveBeenCalled();
  });
  it('cancels organization and ignores a late result', async () => {
    let finish!: (value: unknown) => void;
    const cancel = jasmine.createSpy().and.resolveTo();
    (window as unknown as { ea: unknown }).ea = {
      transcribeVoice: async () => ({ text: '晚上七点钟喊我去吃饭' }),
      organizeVoice: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      cancelVoiceOrganization: cancel,
    };
    const organized = jasmine.createSpy();
    component.organized.subscribe(organized);
    await finishRecording();
    await settle();
    expect(component.status()).toBe('organizing');
    component.cancel();
    finish({
      status: 'ok',
      draft: {
        title: '吃饭',
        date: '2026-11-02',
        time: '19:00',
        remind: true,
        needsTimeConfirmation: false,
      },
    });
    await settle();
    expect(cancel).toHaveBeenCalled();
    expect(organized).not.toHaveBeenCalled();
    expect(component.status()).toBe('idle');
  });
  it('keeps recognized text on AI failure and can retry organization', async () => {
    const organize = jasmine
      .createSpy()
      .and.resolveTo({ status: 'error', error: 'NETWORK' });
    (window as unknown as { ea: unknown }).ea = {
      transcribeVoice: async () => ({ text: '晚上七点钟喊我去吃饭' }),
      organizeVoice: organize,
    };
    const recognized = jasmine.createSpy();
    component.recognized.subscribe(recognized);
    const organized = jasmine.createSpy();
    component.organized.subscribe(organized);
    await finishRecording();
    await settle();
    expect(recognized).toHaveBeenCalledOnceWith('晚上七点钟喊我去吃饭');
    expect(component.canRetry()).toBeTrue();
    organize.and.resolveTo({
      status: 'ok',
      draft: {
        title: '吃饭',
        date: '2026-11-02',
        time: '19:00',
        remind: true,
        needsTimeConfirmation: false,
      },
    });
    await component.retry();
    expect(organized).toHaveBeenCalledTimes(1);
    expect(component.canRetry()).toBeFalse();
  });
  it('releases a microphone granted after cancellation', async () => {
    let grant!: (value: MediaStream) => void;
    spyOn(navigator.mediaDevices, 'getUserMedia').and.returnValue(
      new Promise((resolve) => {
        grant = resolve;
      }),
    );
    const pending = component.toggle();
    component.cancel();
    grant(stream);
    await pending;
    expect(stopTrack).toHaveBeenCalled();
    expect(component.status()).toBe('idle');
  });
  it('releases recording resources on destroy and creates no task draft', async () => {
    spyOn(navigator.mediaDevices, 'getUserMedia').and.resolveTo(stream);
    const recognized = jasmine.createSpy('recognized');
    component.recognized.subscribe(recognized);
    await component.toggle();
    expect(component.status()).toBe('recording');
    component.ngOnDestroy();
    expect(stopTrack).toHaveBeenCalled();
    expect(stopRecorder).toHaveBeenCalled();
    expect(recognized).not.toHaveBeenCalled();
  });
  it('recovers from denied microphone access', async () => {
    spyOn(navigator.mediaDevices, 'getUserMedia').and.rejectWith(new Error('denied'));
    await component.toggle();
    expect(component.status()).toBe('idle');
    expect(TestBed.inject(SnackService).open).toHaveBeenCalled();
  });
});
