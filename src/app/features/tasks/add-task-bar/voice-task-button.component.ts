import {
  AiVoiceDraft,
  AiVoiceSchedule,
} from '../../../../../electron/shared-with-frontend/ai-settings.model';
import {
  computed,
  input,
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  inject,
  output,
  signal,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import { IS_ELECTRON } from '../../../app.constants';
import { SnackService } from '../../../core/snack/snack.service';
import { T } from '../../../t.const';

export interface VoiceTaskContext extends AiVoiceSchedule {
  title: string;
}
export interface OrganizedVoiceTask {
  draft: AiVoiceDraft;
  drafts?: AiVoiceDraft[];
  context: VoiceTaskContext;
}

@Component({
  selector: 'voice-task-button',
  standalone: true,
  imports: [MatIconButton, MatIcon, MatTooltip, TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (available) {
      <button
        mat-icon-button
        type="button"
        [disabled]="disabled() || (isBusy() && status() !== 'recording')"
        [attr.aria-label]="
          (status() === 'recording' ? T.DM.VOICE.STOP : T.DM.VOICE.START) | translate
        "
        [attr.aria-pressed]="status() === 'recording'"
        [matTooltip]="
          (status() === 'recording' ? T.DM.VOICE.STOP : T.DM.VOICE.START) | translate
        "
        (click)="toggle()"
      >
        <mat-icon>{{ status() === 'recording' ? 'stop' : 'mic' }}</mat-icon>
      </button>
      @if (status() !== 'idle') {
        <span role="status">{{
          (status() === 'organizing'
            ? T.DM.AI.ORGANIZING
            : status() === 'processing'
              ? T.DM.VOICE.PROCESSING
              : T.DM.VOICE.RECORDING
          ) | translate
        }}</span>
        <button
          mat-icon-button
          type="button"
          [attr.aria-label]="T.G.CANCEL | translate"
          (click)="cancel()"
        >
          <mat-icon>close</mat-icon>
        </button>
      }
    }
  `,
})
export class VoiceTaskButtonComponent implements OnDestroy {
  readonly T = T;
  readonly available = IS_ELECTRON && !!window.ea?.transcribeVoice;
  readonly recognized = output<string>();
  readonly disabled = input(false);
  readonly transcribeOnly = input(false);
  readonly organized = output<OrganizedVoiceTask>();
  readonly transcribed = output<string>();
  readonly today = input<() => string>(() => '');
  readonly context = input<VoiceTaskContext>({
    title: '',
    date: null,
    time: null,
    remind: false,
  });
  readonly canRetry = signal(false);
  readonly isBusy = computed(() => this.status() !== 'idle');
  private _lastText = '';
  private _requestId?: string;
  private _recordContext?: VoiceTaskContext;
  readonly status = signal<
    'idle' | 'starting' | 'recording' | 'processing' | 'organizing'
  >('idle');
  private readonly _snack = inject(SnackService);
  private _stream?: MediaStream;
  private _recorder?: MediaRecorder;
  private _timer?: ReturnType<typeof setTimeout>;
  private _generation = 0;

  async toggle(): Promise<void> {
    if (this.status() === 'recording') {
      this._recorder?.stop();
      this._releaseMicrophone();
      return;
    }
    if (this.status() !== 'idle' || this.disabled()) return;
    const generation = ++this._generation;
    this._recordContext = { ...this.context() };
    this.canRetry.set(false);
    this.status.set('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation !== this._generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this._stream = stream;
      const recorder = new MediaRecorder(stream);
      this._recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onerror = () => {
        this.cancel();
        this._snack.open({ msg: T.DM.VOICE.MIC_ERROR, type: 'ERROR' });
      };
      recorder.onstop = () => {
        this._releaseMicrophone();
        if (generation === this._generation)
          void this._recognize(new Blob(chunks), generation);
      };
      recorder.start();
      this.status.set('recording');
      this._timer = setTimeout(() => {
        if (generation === this._generation && this.status() === 'recording')
          void this.toggle();
      }, 29000);
    } catch {
      if (generation !== this._generation) return;
      this.cancel();
      this._snack.open({ msg: T.DM.VOICE.MIC_ERROR, type: 'ERROR' });
    }
  }

  cancel(): void {
    ++this._generation;
    if (this._requestId && window.ea?.cancelVoiceOrganization) {
      void window.ea.cancelVoiceOrganization(this._requestId).catch(() => undefined);
    }
    this._requestId = undefined;
    if (this._recorder?.state === 'recording') this._recorder.stop();
    this._releaseMicrophone();
    this.status.set('idle');
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  async retry(context = { ...this.context() }): Promise<void> {
    if (this.isBusy() || !this._lastText) return;
    const generation = ++this._generation;
    try {
      await this._organize(this._lastText, generation, context);
    } finally {
      if (generation === this._generation) this.status.set('idle');
    }
  }

  private async _organize(
    text: string,
    generation: number,
    context: VoiceTaskContext,
  ): Promise<void> {
    this.canRetry.set(false);
    if (this.transcribeOnly()) {
      this.recognized.emit(text);
      return;
    }
    if (!window.ea?.organizeVoice) {
      this.recognized.emit(text);
      return;
    }
    this.status.set('organizing');
    this._requestId = crypto.randomUUID();
    try {
      const result = await window.ea.organizeVoice({
        id: this._requestId,
        text,
        today: this.today()(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(context.title.trim()
          ? {
              existingSchedule: {
                date: context.date,
                time: context.time,
                remind: context.remind,
                deadlineDate: context.deadlineDate,
                deadlineTime: context.deadlineTime,
              },
            }
          : {}),
      });
      if (generation !== this._generation) return;
      if (JSON.stringify(this.context()) !== JSON.stringify(context)) {
        this._snack.open(T.DM.AI.DRAFT_CHANGED);
        return;
      }
      if (result.status === 'ok') {
        this.organized.emit({
          draft: result.draft,
          ...(result.drafts ? { drafts: result.drafts } : {}),
          context,
        });
        this._snack.open(T.DM.VOICE.REVIEW);
      } else if (result.status === 'disabled') {
        this.recognized.emit(text);
        this._snack.open(T.DM.VOICE.REVIEW);
      } else if (result.error !== 'CANCELLED') {
        this.canRetry.set(true);
        this.recognized.emit(text);
        this._snack.open({ msg: T.DM.AI.FALLBACK, type: 'WARNING' });
      }
    } catch {
      if (generation !== this._generation) return;
      this.canRetry.set(true);
      this.recognized.emit(text);
      this._snack.open({ msg: T.DM.AI.FALLBACK, type: 'WARNING' });
    } finally {
      if (generation === this._generation) this._requestId = undefined;
    }
  }

  private _releaseMicrophone(): void {
    clearTimeout(this._timer);
    this._stream?.getTracks().forEach((track) => track.stop());
    this._stream = undefined;
  }

  private async _recognize(blob: Blob, generation: number): Promise<void> {
    this.status.set('processing');
    try {
      const context = new AudioContext();
      let decoded: AudioBuffer;
      try {
        decoded = await context.decodeAudioData(await blob.arrayBuffer());
      } finally {
        await context.close();
      }
      const length = Math.min(480000, Math.ceil(decoded.duration * 16000));
      if (!length) throw new Error('Empty recording');
      const offline = new OfflineAudioContext(1, length, 16000);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start();
      const audio = await offline.startRendering();
      if (generation !== this._generation) return;
      const samples = Array.from(audio.getChannelData(0), (n) =>
        Math.round(Math.max(-1, Math.min(1, n)) * 32767),
      );
      const result = await window.ea.transcribeVoice(samples);
      if (generation !== this._generation) return;
      if (result.error) {
        this._snack.open({
          msg: result.error === 'SETUP' ? T.DM.VOICE.SETUP_ERROR : T.DM.VOICE.ERROR,
          type: 'ERROR',
        });
      } else if (result.text) {
        this._lastText = result.text;
        this.transcribed.emit(result.text);
        await this._organize(
          result.text,
          generation,
          this._recordContext || this.context(),
        );
      } else this._snack.open(T.DM.VOICE.EMPTY);
    } catch {
      if (generation === this._generation)
        this._snack.open({ msg: T.DM.VOICE.ERROR, type: 'ERROR' });
    } finally {
      if (generation === this._generation) this.status.set('idle');
    }
  }
}
