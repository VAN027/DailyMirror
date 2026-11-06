import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { MatCard } from '@angular/material/card';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CollapsibleComponent } from '../../../ui/collapsible/collapsible.component';
import { DateTimeFormatService } from '../../../core/date-time-format/date-time-format.service';
import { T } from '../../../t.const';
import { AddTaskBarState } from './add-task-bar.const';

export interface VoiceReviewRow {
  id: string;
  title: string;
  state: AddTaskBarState;
  selected: boolean;
  createdId?: string;
  needsTime: boolean;
  needsReview: boolean;
  project: string;
}

@Component({
  selector: 'voice-task-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    CdkTextareaAutosize,
    MatCard,
    MatCheckbox,
    MatButton,
    MatIconButton,
    MatIcon,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger,
    TranslateModule,
    CollapsibleComponent,
  ],
  templateUrl: './voice-task-review.component.html',
  styleUrl: './voice-task-review.component.scss',
})
export class VoiceTaskReviewComponent {
  readonly T = T;
  readonly rows = input.required<VoiceReviewRow[]>();
  readonly original = input('');
  readonly today = input.required<string>();
  readonly busy = input(false);
  readonly reorganizeDisabled = input(false);
  readonly selectedCount = computed(
    () =>
      this.rows().filter(
        (row) =>
          row.selected &&
          !row.createdId &&
          row.title.trim() &&
          !row.needsTime &&
          !row.needsReview,
      ).length,
  );
  readonly titleChanged = output<{ id: string; title: string }>();
  readonly selected = output<{ id: string; selected: boolean }>();
  readonly action = output<{
    id: string;
    type: 'date' | 'deadline' | 'advanced' | 'remove' | 'split' | 'reviewed' | 'noTime';
  }>();
  readonly submitTasks = output<void>();
  readonly cancelReview = output<void>();
  readonly rerecord = output<void>();
  readonly retry = output<void>();
  private readonly _format = inject(DateTimeFormatService);
  private readonly _translate = inject(TranslateService);

  dateLabel(day: string | null): string {
    if (!day) return this._translate.instant(T.DM.UNPLANNED);
    if (day === this.today()) return this._translate.instant(T.DM.TODAY);
    const tomorrow = new Date(`${this.today()}T12:00:00`);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (new Date(`${day}T12:00:00`).getTime() === tomorrow.getTime())
      return this._translate.instant(T.F.TASK.ADD_TASK_BAR.TOMORROW);
    return new Date(`${day}T12:00:00`).toLocaleDateString(this._format.textLocale(), {
      month: 'short',
      day: 'numeric',
    });
  }
}
