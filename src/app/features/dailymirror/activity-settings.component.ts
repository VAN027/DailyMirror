import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormControl, FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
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
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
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
  readonly enabled = new FormControl(false, { nonNullable: true });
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
        if (!this.busy()) void this.recorder.refresh();
      });
  }
  private async load(): Promise<void> {
    await this.recorder.refresh();
    this.enabled.setValue(this.recorder.state()?.enabled ?? false);
    this.excluded = this.recorder.state()?.excludedApps.join('\n') ?? '';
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
