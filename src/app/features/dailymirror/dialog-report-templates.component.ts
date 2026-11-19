import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatCheckbox } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatOption, MatSelect } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { T } from '../../t.const';
import {
  copyReportTemplate,
  defaultReportTemplateId,
  newReportTemplate,
  renderReport,
  ReportContext,
  ReportSection,
  REPORT_SECTION_SOURCES,
  ReportSectionSource,
  reportKindLabel,
  reportSourceLabel,
  ReportTemplate,
} from './report-template.util';
import { ReviewKind } from './work-review.util';
import { WorkReviewStorageService } from './work-review-storage.service';

export interface ReportTemplatesDialogData {
  templates: ReportTemplate[];
  selectedId: string;
  kind: ReviewKind;
  /** Records of the period currently open, used only for the live preview. */
  context: ReportContext | null;
}
export interface ReportTemplatesDialogResult {
  templates: ReportTemplate[];
  selectedId: string;
}

@Component({
  selector: 'dm-dialog-report-templates',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    MatButton,
    MatIconButton,
    MatButtonToggle,
    MatButtonToggleGroup,
    MatCheckbox,
    MatDialogActions,
    MatDialogContent,
    MatDialogTitle,
    MatFormField,
    MatHint,
    MatLabel,
    MatIcon,
    MatInput,
    MatOption,
    MatSelect,
    TranslatePipe,
  ],
  templateUrl: './dialog-report-templates.component.html',
  styleUrl: './dialog-report-templates.component.scss',
})
export class DialogReportTemplatesComponent {
  readonly T = T;
  readonly R = T.DM.REPORT;
  readonly data = inject<ReportTemplatesDialogData>(MAT_DIALOG_DATA);
  private readonly _ref =
    inject<MatDialogRef<DialogReportTemplatesComponent, ReportTemplatesDialogResult>>(
      MatDialogRef,
    );
  private readonly _store = inject(WorkReviewStorageService);
  private readonly _translate = inject(TranslateService);
  readonly kinds: ReviewKind[] = ['day', 'week', 'month'];
  readonly sources = REPORT_SECTION_SOURCES;
  readonly templates = signal<ReportTemplate[]>(structuredClone(this.data.templates));
  readonly selectedId = signal(this.data.selectedId);
  readonly selected = computed(
    () =>
      this.templates().find((template) => template.id === this.selectedId()) ||
      this.templates()[0],
  );
  readonly groups = computed(() =>
    this.kinds.map((kind) => ({
      kind,
      items: this.templates().filter((template) => template.kind === kind),
    })),
  );
  readonly preview = computed(() => {
    const template = this.selected();
    return this.data.context && template
      ? renderReport(template, this.data.context, this.translate)
      : '';
  });
  readonly saving = signal(false);
  readonly failed = signal(false);
  readonly translate = (key: string): string => this._translate.instant(key) as string;

  kindLabel(kind: ReviewKind): string {
    return reportKindLabel(kind);
  }
  sourceLabel(source: ReportSectionSource): string {
    return reportSourceLabel(source);
  }

  update(patch: Partial<ReportTemplate>): void {
    const current = this.selected();
    if (!current || current.builtin) return;
    this.templates.update((list) =>
      list.map((template) =>
        template.id === current.id
          ? { ...template, ...patch, updated: Date.now() }
          : template,
      ),
    );
  }
  updateSection(index: number, patch: Partial<ReportSection>): void {
    const current = this.selected();
    if (!current || current.builtin) return;
    this.update({
      sections: current.sections.map((section, i) =>
        i === index ? { ...section, ...patch } : section,
      ),
    });
  }
  moveSection(index: number, delta: number): void {
    const current = this.selected();
    const target = index + delta;
    if (!current || current.builtin || target < 0 || target >= current.sections.length)
      return;
    const sections = [...current.sections];
    [sections[index], sections[target]] = [sections[target], sections[index]];
    this.update({ sections });
  }
  removeSection(index: number): void {
    const current = this.selected();
    if (!current || current.builtin || current.sections.length <= 1) return;
    this.update({ sections: current.sections.filter((_, i) => i !== index) });
  }
  addSection(): void {
    const current = this.selected();
    if (!current || current.builtin) return;
    this.update({
      sections: [
        ...current.sections,
        {
          id: crypto.randomUUID(),
          title: this.translate(T.DM.WORK_REVIEW.NOTES),
          source: 'notes',
          groupByProject: false,
        },
      ],
    });
  }
  create(): void {
    const template = newReportTemplate(
      this.selected()?.kind || this.data.kind,
      this.translate,
    );
    this.templates.update((list) => [...list, template]);
    this.selectedId.set(template.id);
  }
  duplicate(): void {
    const current = this.selected();
    if (!current) return;
    const template = copyReportTemplate(current, this.translate);
    this.templates.update((list) => [...list, template]);
    this.selectedId.set(template.id);
  }
  remove(): void {
    const current = this.selected();
    if (!current || current.builtin) return;
    this.templates.update((list) =>
      list.filter((template) => template.id !== current.id),
    );
    this.selectedId.set(defaultReportTemplateId(current.kind));
  }
  cancel(): void {
    this._ref.close();
  }
  async save(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.failed.set(false);
    const custom = this.templates().filter((template) => !template.builtin);
    const kept = new Set(custom.map((template) => template.id));
    try {
      for (const template of custom) await this._store.saveTemplate(template);
      for (const template of this.data.templates)
        if (!template.builtin && !kept.has(template.id))
          await this._store.deleteTemplate(template.id);
      this._ref.close({ templates: this.templates(), selectedId: this.selectedId() });
    } catch {
      this.failed.set(true);
    } finally {
      this.saving.set(false);
    }
  }
}
