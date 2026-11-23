import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocomplete,
  MatAutocompleteTrigger,
  MatOption,
} from '@angular/material/autocomplete';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { debounceTime, first, map, startWith, switchMap } from 'rxjs/operators';
import { T } from '../../../t.const';
import { SearchService } from '../../../pages/search-page/search.service';
import { SearchItem } from '../../../pages/search-page/search-page.model';
import { TagComponent } from '../../../features/tag/tag/tag.component';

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
      @if (hasQuery() && !results().length) {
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
  `,
})
export class NavSearchComponent {
  readonly T = T;
  private readonly _search = inject(SearchService);
  readonly picked = output<void>();
  readonly query = new FormControl<string | SearchItem>('', { nonNullable: true });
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
  readonly emptyText = (): string => '';

  pick(item: SearchItem): void {
    this.query.setValue('');
    this._search.navigateToItem(item);
    this.picked.emit();
  }
}
