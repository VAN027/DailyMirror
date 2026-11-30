import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  OnInit,
  inject,
  input,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormControl, FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatOption } from '@angular/material/select';
import { MatDialog } from '@angular/material/dialog';
import { DialogConfirmComponent } from '../../ui/dialog-confirm/dialog-confirm.component';
import { firstValueFrom } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import { interval } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CollapsibleComponent } from '../../ui/collapsible/collapsible.component';
import { FormlySlideToggleComponent } from '../../ui/formly-slide-toggle/formly-slide-toggle.component';
import { T } from '../../t.const';
import { ActivityRecordingService } from './activity-recording.service';

@Component({
  selector: 'dm-activity-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    DatePipe,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSelect,
    MatOption,
    TranslatePipe,
    CollapsibleComponent,
    FormlySlideToggleComponent,
  ],
  styleUrls: ['../config/config-section/config-section.component.scss'],
  styles: [
    '.activity-fields { display: grid; gap: var(--s); } .activity-privacy { margin-top: var(--s2); } .activity-status { color: var(--text-color-muted); }',
  ],
  templateUrl: './activity-settings.component.html',
})
export class ActivitySettingsComponent implements OnInit {
  readonly T = T;
  readonly recorder = inject(ActivityRecordingService);
  readonly isExpanded = input(false);
  /** Opens the scheduled screenshot block too, e.g. when arriving from search. */
  readonly expandCapture = input(false);
  readonly enabled = new FormControl(false, { nonNullable: true });
  readonly screenshotEnabled = new FormControl(false, { nonNullable: true });
  readonly screenshotSummarize = new FormControl(false, { nonNullable: true });
  captureInterval = 300;
  captureDisplay = '';
  captureModel = '';
  private readonly _dialog = inject(MatDialog);
  private readonly _cd = inject(ChangeDetectorRef);
  readonly busy = signal(false);
  readonly directoryFailed = signal(false);
  readonly directoryChanged = signal(false);
  excluded = '';
  private readonly _destroy = inject(DestroyRef);
  ngOnInit(): void {
    void this.load();
    interval(5000)
      .pipe(takeUntilDestroyed(this._destroy))
      .subscribe(() => {
        if (this.busy()) return;
        void this.recorder.refresh().then(() => this._syncDisplay());
      });
  }
  private async load(): Promise<void> {
    await this.recorder.refresh();
    this.enabled.setValue(this.recorder.state()?.enabled ?? false);
    this.excluded = this.recorder.state()?.excludedApps.join('\n') ?? '';
    this.screenshotEnabled.setValue(this.recorder.state()?.screenshots?.enabled ?? false);
    this.screenshotSummarize.setValue(
      this.recorder.state()?.screenshots?.summarize ?? false,
    );
    this.captureModel = this.recorder.state()?.screenshots?.model ?? '';
    this.captureInterval = this.recorder.state()?.screenshots?.intervalSeconds ?? 300;
    this.displayTouched = false;
    this._syncDisplay();
    // The values arrive after the first render; redraw so the toggles show them.
    this._cd.markForCheck();
  }
  /** True while the user picked a display but has not saved it yet. */
  displayTouched = false;
  /** Shows the display the recorder actually uses, unless the user is choosing one. */
  private _syncDisplay(): void {
    if (this.displayTouched) return;
    const displays = this.recorder.state()?.displays || [];
    const shots = this.recorder.state()?.screenshots;
    const next =
      [shots?.activeDisplayId, shots?.displayId].find(
        (id) => !!id && displays.some((display) => display.id === id),
      ) ||
      displays[0]?.id ||
      '';
    if (next !== this.captureDisplay) {
      this.captureDisplay = next;
      this._cd.markForCheck();
    }
  }
  captureError(code?: string): string {
    return (
      {
        SCREENSHOT_DISPLAY: T.DM.CAPTURE.ERROR_DISPLAY,
        SCREENSHOT_DISK: T.DM.CAPTURE.ERROR_DISK,
        SCREENSHOT_PATH: T.DM.CAPTURE.ERROR_PATH,
      }[code || ''] || T.DM.CAPTURE.ERROR
    );
  }
  statusKey(status: string): string {
    const keys: Record<string, string> = {
      off: T.DM.ACTIVITY.OFF,
      starting: T.DM.ACTIVITY.STARTING,
      recording: T.DM.ACTIVITY.RECORDING,
      paused: T.DM.ACTIVITY.PAUSED,
      error: T.DM.ACTIVITY.STATUS_ERROR,
    };
    return keys[status] || T.DM.ACTIVITY.ERROR;
  }
  async saveScreenshots(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if (
        this.screenshotEnabled.value &&
        (!this.recorder.state()?.screenshots?.enabled ||
          this.captureDisplay !== this.recorder.state()?.screenshots?.displayId)
      ) {
        const confirmed = await firstValueFrom(
          this._dialog
            .open(DialogConfirmComponent, {
              data: { title: T.DM.CAPTURE.TITLE, message: T.DM.CAPTURE.CONSENT },
            })
            .afterClosed(),
        );
        if (!confirmed) {
          this.screenshotEnabled.setValue(
            this.recorder.state()?.screenshots?.enabled ?? false,
          );
          return;
        }
      }
      const saved = this.recorder.state()?.screenshots;
      if (
        this.screenshotEnabled.value &&
        this.screenshotSummarize.value &&
        !(saved?.enabled && saved.summarize)
      ) {
        const upload = await firstValueFrom(
          this._dialog
            .open(DialogConfirmComponent, {
              data: {
                title: T.DM.CAPTURE.SUMMARIZE,
                message: T.DM.CAPTURE.SUMMARY_CONSENT,
              },
            })
            .afterClosed(),
        );
        // Declining the AI upload still saves the plain screenshot choice.
        if (!upload) this.screenshotSummarize.setValue(false);
      }
      await this.recorder.saveScreenshots(
        this.screenshotEnabled.value,
        this.screenshotEnabled.value
          ? this.captureInterval
          : Number.isInteger(this.captureInterval) &&
              this.captureInterval >= 30 &&
              this.captureInterval <= 3600
            ? this.captureInterval
            : (this.recorder.state()?.screenshots?.intervalSeconds ?? 300),
        this.captureDisplay,
        this.screenshotSummarize.value,
        this.captureModel.trim(),
      );
      this.displayTouched = false;
    } catch {
      this.screenshotEnabled.setValue(
        this.recorder.state()?.screenshots?.enabled ?? false,
      );
      this.screenshotSummarize.setValue(
        this.recorder.state()?.screenshots?.summarize ?? false,
      );
      this.recorder.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
  async openScreenshots(): Promise<void> {
    try {
      await this.recorder.openScreenshotFolder();
    } catch {
      this.recorder.failed.set(true);
    }
  }
  async save(saveExclusions = false): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.recorder.save({
        enabled: this.enabled.value,
        paused: saveExclusions ? (this.recorder.state()?.paused ?? false) : false,
        excludedApps: saveExclusions
          ? this.excluded
              .split(/\r?\n/)
              .map((name) => name.trim())
              .filter(Boolean)
          : (this.recorder.state()?.excludedApps ?? []),
      });
      this.enabled.setValue(this.recorder.state()?.enabled ?? false);
    } finally {
      this.busy.set(false);
    }
  }
  async pause(paused: boolean): Promise<void> {
    const state = this.recorder.state();
    if (!state || this.busy()) return;
    this.busy.set(true);
    try {
      await this.recorder.save({
        enabled: state.enabled,
        paused,
        excludedApps: state.excludedApps,
      });
    } finally {
      this.busy.set(false);
    }
  }
  async manage(type: 'folder' | 'export' | 'clear' | 'directory'): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.directoryFailed.set(false);
    this.directoryChanged.set(false);
    try {
      if (type === 'directory') {
        const previous = this.recorder.state()?.dataPath;
        await this.recorder.chooseDirectory();
        this.directoryChanged.set(this.recorder.state()?.dataPath !== previous);
      } else if (type === 'clear') await this.recorder.clear();
      else if (type === 'export') await this.recorder.export();
      else await this.recorder.openFolder();
    } catch {
      if (type === 'directory') {
        this.directoryFailed.set(true);
        await this.recorder.refresh();
      } else this.recorder.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
