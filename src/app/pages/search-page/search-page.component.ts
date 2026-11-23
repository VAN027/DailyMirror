import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  OnInit,
  viewChild,
} from '@angular/core';
import { T } from '../../t.const';
import { ReactiveFormsModule, UntypedFormControl } from '@angular/forms';
import { Observable } from 'rxjs';
import { startWith } from 'rxjs/operators';
import { TaskService } from '../../features/tasks/task.service';
import { Task } from '../../features/tasks/task.model';
import { SearchItem } from './search-page.model';
import { SearchService } from './search.service';
import { AsyncPipe } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { MatIconButton } from '@angular/material/button';
import { MatInput } from '@angular/material/input';
import { IssueIconPipe } from '../../features/issue/issue-icon/issue-icon.pipe';
import { TranslatePipe } from '@ngx-translate/core';
import { TagComponent } from '../../features/tag/tag/tag.component';
import { MatList, MatListItem } from '@angular/material/list';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatDialog } from '@angular/material/dialog';
import { DialogViewArchivedTaskComponent } from '../../features/tasks/dialog-view-archived-task/dialog-view-archived-task.component';
import { Log } from '../../core/log';
import { MatCheckbox } from '@angular/material/checkbox';

@Component({
  selector: 'search-page',
  templateUrl: './search-page.component.html',
  styleUrls: ['./search-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    MatIcon,
    ReactiveFormsModule,
    MatIconButton,
    MatInput,
    IssueIconPipe,
    TranslatePipe,
    TagComponent,
    MatList,
    MatListItem,
    MatFormField,
    MatLabel,
    MatCheckbox,
  ],
})
export class SearchPageComponent implements OnInit {
  private _taskService = inject(TaskService);
  private _searchService = inject(SearchService);
  private _matDialog = inject(MatDialog);

  readonly inputEl = viewChild.required<ElementRef>('inputEl');

  T: typeof T = T;
  searchForm: UntypedFormControl = new UntypedFormControl('');
  includeCompletedForm: UntypedFormControl = new UntypedFormControl(false);
  filteredResults$: Observable<SearchItem[]> = new Observable();

  ngOnInit(): void {
    this.filteredResults$ = this._searchService.results$(
      this.searchForm.valueChanges.pipe(startWith('')),
      this.includeCompletedForm.valueChanges.pipe(startWith(false)),
    );

    // Focus the input after view init
    setTimeout(() => {
      this.inputEl().nativeElement.focus();
    }, 100);
  }

  navigateToItem(item: SearchItem): void {
    this._searchService.navigateToItem(item);
  }

  clearSearch(): void {
    this.searchForm.setValue('');
    this.inputEl().nativeElement.focus();
  }

  async viewArchivedTaskDetails(item: SearchItem, event: MouseEvent): Promise<void> {
    event.stopPropagation();
    let task: Task;
    try {
      task = await this._taskService.getByIdFromEverywhere(item.id, true);
    } catch (e) {
      Log.warn('Could not load archived task', e);
      return;
    }
    this._matDialog.open(DialogViewArchivedTaskComponent, {
      restoreFocus: true,
      data: { task },
    });
  }

  trackByFn(i: number, item: SearchItem): string {
    return item.id;
  }
}
