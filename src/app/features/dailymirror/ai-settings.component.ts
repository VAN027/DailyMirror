import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormControl, FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatFormField, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CollapsibleComponent } from '../../ui/collapsible/collapsible.component';
import { FormlySlideToggleComponent } from '../../ui/formly-slide-toggle/formly-slide-toggle.component';
import { SnackService } from '../../core/snack/snack.service';
import { T } from '../../t.const';
import { IS_ELECTRON } from '../../app.constants';
import { AiSettingsState } from '../../../../electron/shared-with-frontend/ai-settings.model';

@Component({
  selector: 'dm-ai-settings',
  standalone: true,
  imports: [
    FormsModule,
    MatButton,
    MatIconButton,
    MatFormField,
    MatLabel,
    MatSuffix,
    MatInput,
    MatIcon,
    TranslatePipe,
    CollapsibleComponent,
    FormlySlideToggleComponent,
  ],
  styleUrls: ['../config/config-section/config-section.component.scss'],
  styles: ['mat-form-field { width: 100%; }'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <collapsible
      [title]="T.DM.AI.TITLE | translate"
      [isIconBefore]="true"
      [isExpanded]="isExpanded()"
    >
      <div class="form-wrapper">
        @if (!available) {
          <p>{{ T.DM.AI.DESKTOP_ONLY | translate }}</p>
        } @else {
          <p>{{ T.DM.AI.PRIVACY | translate }}</p>
          @if (state()) {
            <formly-field-mat-slide-toggle
              [field]="{
                formControl: enabledControl,
                props: {
                  label: T.DM.AI.ENABLE | translate,
                  disabled: !state()?.storageAvailable || testing(),
                  icon: 'auto_awesome',
                },
              }"
              (changed)="save()"
            />
            @if (!state()?.storageAvailable) {
              <p role="alert">{{ T.DM.AI.STORAGE | translate }}</p>
            }
            <mat-form-field>
              <mat-label>{{ T.DM.AI.BASE_URL | translate }}</mat-label>
              <input
                matInput
                type="url"
                [(ngModel)]="baseUrl"
                (blur)="save()"
                [disabled]="!state()?.storageAvailable"
                placeholder="https://example.com/v1"
                autocomplete="off"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>{{ T.DM.AI.KEY | translate }}</mat-label>
              <input
                matInput
                [type]="showKey() ? 'text' : 'password'"
                [(ngModel)]="apiKey"
                (blur)="save()"
                [disabled]="!state()?.storageAvailable"
                [placeholder]="
                  (state()?.hasKey ? T.DM.AI.KEY_SAVED : T.DM.AI.KEY_HINT) | translate
                "
                autocomplete="new-password"
              />
              <button
                mat-icon-button
                matSuffix
                type="button"
                (mousedown)="$event.preventDefault()"
                (click)="showKey.set(!showKey())"
                [attr.aria-label]="T.DM.AI.SHOW_KEY | translate"
              >
                <mat-icon>{{ showKey() ? 'visibility_off' : 'visibility' }}</mat-icon>
              </button>
            </mat-form-field>
            @if (state()?.hasKey) {
              <button
                mat-button
                type="button"
                (click)="clearKey()"
              >
                {{ T.DM.AI.CLEAR_KEY | translate }}
              </button>
            }
            <mat-form-field>
              <mat-label>{{ T.DM.AI.MODEL | translate }}</mat-label>
              <input
                matInput
                [(ngModel)]="model"
                (blur)="save()"
                [disabled]="!state()?.storageAvailable"
                autocomplete="off"
              />
            </mat-form-field>
            <button
              mat-stroked-button
              type="button"
              (click)="test()"
              [disabled]="testing() || !state()?.storageAvailable"
            >
              {{ (testing() ? T.DM.AI.TESTING : T.DM.AI.TEST) | translate }}
            </button>
            @if (message()) {
              <p role="status">{{ message() | translate }}</p>
            }
          } @else {
            <p role="status">{{ T.DM.AI.LOAD_HINT | translate }}</p>
            <button
              mat-button
              (click)="load()"
            >
              {{ T.DM.AI.RETRY | translate }}
            </button>
          }
        }
      </div>
    </collapsible>
  `,
})
export class AiSettingsComponent implements OnInit {
  readonly T = T;
  readonly isExpanded = input(false);
  readonly available = IS_ELECTRON && !!window.ea?.getAiSettings;
  readonly state = signal<AiSettingsState | null>(null);
  readonly enabledControl = new FormControl(false, { nonNullable: true });
  readonly showKey = signal(false);
  readonly testing = signal(false);
  readonly message = signal('');
  baseUrl = '';
  model = '';
  apiKey = '';
  private readonly _snack = inject(SnackService);
  private _saving: Promise<boolean> = Promise.resolve(true);

  ngOnInit(): void {
    if (this.available) void this.load();
  }

  async load(): Promise<void> {
    try {
      const settings = await window.ea.getAiSettings();
      this.state.set(settings);
      this.baseUrl = settings.baseUrl;
      this.model = settings.model;
      this.enabledControl.setValue(settings.enabled);
    } catch {
      this._snack.open({ msg: T.DM.AI.STORAGE, type: 'ERROR' });
    }
  }

  save(clearKey = false): Promise<boolean> {
    if (!this.state()?.storageAvailable) return Promise.resolve(false);
    const key = this.apiKey;
    const update = {
      enabled: this.enabledControl.value,
      baseUrl: this.baseUrl,
      model: this.model,
      ...(clearKey ? { apiKey: '' } : key ? { apiKey: key } : {}),
    };
    this._saving = this._saving.then(async () => {
      try {
        this.state.set(await window.ea.saveAiSettings(update));
        if (this.apiKey === key) this.apiKey = '';
        this.message.set(T.DM.AI.SAVED);
        return true;
      } catch {
        this.enabledControl.setValue(this.state()?.enabled ?? false);
        this.message.set(T.DM.AI.SAVE_ERROR);
        return false;
      }
    });
    return this._saving;
  }

  clearKey(): void {
    this.apiKey = '';
    void this.save(true);
  }

  async test(): Promise<void> {
    if (this.testing()) return;
    this.testing.set(true);
    this.message.set('');
    try {
      if (!(await this.save())) return;
      const result = await window.ea.testAiConnection();
      this.message.set(
        result.ok
          ? T.DM.AI.CONNECTED
          : result.error === 'AUTH'
            ? T.DM.AI.AUTH_ERROR
            : T.DM.AI.CONNECTION_ERROR,
      );
    } catch {
      this.message.set(T.DM.AI.CONNECTION_ERROR);
    } finally {
      this.testing.set(false);
    }
  }
}
