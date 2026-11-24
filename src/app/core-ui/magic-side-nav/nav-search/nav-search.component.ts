import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocomplete,
  MatAutocompleteTrigger,
  MatOption,
} from '@angular/material/autocomplete';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { debounceTime, first, map, startWith, switchMap } from 'rxjs/operators';
import { T } from '../../../t.const';
import { SearchService } from '../../../pages/search-page/search.service';
import { SearchItem } from '../../../pages/search-page/search-page.model';
import { TagComponent } from '../../../features/tag/tag/tag.component';
import {
  GLOBAL_GENERAL_FORM_CONFIG,
  GLOBAL_IMEX_FORM_CONFIG,
  GLOBAL_PLUGINS_FORM_CONFIG,
  GLOBAL_PRODUCTIVITY_FORM_CONFIG,
  GLOBAL_TASKS_FORM_CONFIG,
  GLOBAL_TIME_TRACKING_FORM_CONFIG,
} from '../../../features/config/global-config-form-config.const';
import {
  searchSettings,
  SettingsSearchTab,
  SettingsSearchTarget,
} from '../../../features/config/settings-search.util';

// Same tab order as the settings page, whose tab index the results jump to.
const SETTINGS_TABS: SettingsSearchTab[] = [
  { labelKey: T.PS.TABS.GENERAL, sections: GLOBAL_GENERAL_FORM_CONFIG },
  { labelKey: T.PS.TABS.TASKS, sections: GLOBAL_TASKS_FORM_CONFIG },
  { labelKey: T.PS.TABS.TIME_TRACKING, sections: GLOBAL_TIME_TRACKING_FORM_CONFIG },
  { labelKey: T.PS.TABS.PRODUCTIVITY, sections: GLOBAL_PRODUCTIVITY_FORM_CONFIG },
  { labelKey: T.PS.TABS.PLUGINS, sections: GLOBAL_PLUGINS_FORM_CONFIG },
  { labelKey: T.PS.TABS.SYNC_BACKUP, sections: GLOBAL_IMEX_FORM_CONFIG },
];
type NavSearchPick = SearchItem | SettingsSearchTarget;

/** Sidebar search: results open below the field, the current page stays. */
@Component({
  selector: 'dm-nav-search',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatAutocomplete,
    MatAutocompleteTrigger,
    MatOption,
    MatIcon,
    TranslatePipe,
    TagComponent,
  ],
  template: `
    <label class="nav-search">
      <mat-icon>search</mat-icon>
      <input
        #inputEl
        type="search"
        [formControl]="query"
        [matAutocomplete]="auto"
        [placeholder]="T.MH.SEARCH | translate"
        [attr.aria-label]="T.MH.SEARCH | translate"
        (keydown.escape)="query.setValue(''); inputEl.blur()"
      />
    </label>
    <mat-autocomplete
      #auto="matAutocomplete"
      panelWidth="420px"
      [displayWith]="emptyText"
      (optionSelected)="pick($event.option.value); inputEl.blur()"
    >
      @for (item of results(); track item.id) {
        <mat-option [value]="item">
          <span class="nav-search-result">
            <span class="nav-search-title">{{ item.title }}</span>
            @if (item.ctx) {
              <tag [tag]="item.ctx"></tag>
            }
          </span>
        </mat-option>
      }
      @for (target of settingsResults(); track $index) {
        <mat-option [value]="target">
          <span class="nav-search-result">
            <mat-icon class="nav-search-setting">settings</mat-icon>
            <span class="nav-search-title">{{ target.labelKey | translate }}</span>
            <span class="nav-search-path"
              >{{ target.tabLabelKey | translate }}
              @if (target.matchedLabelKey) {
                › {{ target.matchedLabelKey | translate }}
              }
            </span>
          </span>
        </mat-option>
      }
      @if (hasQuery() && !results().length && !settingsResults().length) {
        <mat-option disabled>{{ T.F.SEARCH_BAR.NO_RESULTS | translate }}</mat-option>
      }
    </mat-autocomplete>
  `,
  styles: `
    :host {
      display: block;
      padding: 0 var(--s);
      margin-bottom: var(--s);
    }
    /* Desktop full mode: share the top row with the collapse toggle (absolute, top-right),
       pulling the field up into the list's 48px top padding. */
    :host-context(.nav-sidenav.fullMode:not(.mobile)) {
      margin-top: calc(var(--s) - 1px - var(--s6));
      padding-right: calc(var(--s6) + var(--s));
    }
    :host-context(.isMac.isElectron .nav-sidenav.fullMode:not(.mobile)) {
      margin-top: calc(var(--s) - 1px - var(--s6) + var(--mac-title-bar-padding, 0px));
    }
    .nav-search {
      display: flex;
      align-items: center;
      gap: var(--s);
      height: 36px;
      padding: 0 var(--s);
      border-radius: var(--radius-md);
      background: var(--input-bg);
      color: var(--text-color-muted);
      cursor: text;
    }
    input {
      flex: 1;
      min-width: 0;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--sidenav-text);
      font: inherit;
    }
    .nav-search-result {
      display: flex;
      align-items: center;
      gap: var(--s);
      min-width: 0;
    }
    .nav-search-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nav-search-setting {
      flex: none;
      color: var(--text-color-muted);
    }
    .nav-search-path {
      flex: none;
      color: var(--text-color-muted);
      font-size: 12px;
    }
  `,
})
export class NavSearchComponent {
  readonly T = T;
  private readonly _search = inject(SearchService);
  private readonly _router = inject(Router);
  private readonly _translate = inject(TranslateService);
  readonly picked = output<void>();
  readonly query = new FormControl<string | NavSearchPick>('', { nonNullable: true });
  // Selecting an option writes the item object into the control; only strings are queries.
  private readonly _term$ = (): Observable<string> =>
    this.query.valueChanges.pipe(
      startWith(this.query.value),
      map((value) => (typeof value === 'string' ? value : '')),
    );
  readonly results = toSignal(
    this._term$().pipe(
      // Load tasks and the archive on the first search, not when the app starts.
      first((term) => !!term.trim()),
      switchMap(() => this._search.results$(this._term$(), of(false))),
    ),
    { initialValue: [] as SearchItem[] },
  );
  // Same debounce as the results, so "no results" does not flash while typing.
  readonly hasQuery = toSignal(
    this._term$().pipe(
      debounceTime(150),
      map((term) => !!term.trim()),
    ),
    { initialValue: false },
  );
  /** Settings matches, after the task and note results. */
  readonly settingsResults = toSignal(
    this._term$().pipe(
      debounceTime(150),
      map((term) =>
        searchSettings(SETTINGS_TABS, term, (key) => this._translate.instant(key)).slice(
          0,
          5,
        ),
      ),
    ),
    { initialValue: [] as SettingsSearchTarget[] },
  );
  readonly emptyText = (): string => '';

  pick(item: NavSearchPick): void {
    this.query.setValue('');
    if ('scrollSelector' in item) {
      void this._router.navigate(['/config'], {
        queryParams: {
          tab: item.tabIndex,
          section: item.sectionKey ?? null,
          scroll: item.scrollSelector,
          // A repeated pick of the same setting must still scroll.
          at: Date.now(),
        },
      });
    } else this._search.navigateToItem(item);
    this.picked.emit();
  }
}
