import {
  WorkReviewDraft,
  WorkReviewItem,
  WorkReviewSource,
} from '../../../../electron/shared-with-frontend/work-review.model';
import { ReviewKind, ReviewNote } from './work-review.util';
import { T } from '../../t.const';

/** Where a report section takes its lines from. Only existing record types are allowed. */
export type ReportSectionSource =
  | 'completed'
  | 'progress'
  | 'pending'
  | 'carryover'
  | 'notes'
  | 'suggestions'
  | 'focus'
  | 'outcomes';
export const REPORT_SECTION_SOURCES: ReportSectionSource[] = [
  'completed',
  'progress',
  'pending',
  'carryover',
  'notes',
  'suggestions',
  'focus',
  'outcomes',
];
export interface ReportSection {
  id: string;
  /** Plain text, or a translation key for built-in templates. */
  title: string;
  source: ReportSectionSource;
  groupByProject: boolean;
}
export interface ReportTemplate {
  id: string;
  name: string;
  kind: ReviewKind;
  builtin?: boolean;
  header: string;
  sections: ReportSection[];
  showMinutes: boolean;
  format: 'text' | 'markdown';
  /** Optional wording preference, sent to AI only after the usual confirmation. */
  style: string;
  updated: number;
}
export interface ReportLine {
  text: string;
  minutes: number;
  project: string;
  day: string;
}
export interface ReportGroup {
  project: string;
  minutes: number;
  lines: ReportLine[];
}
export interface ReportContext {
  start: string;
  end: string;
  draft: WorkReviewDraft;
  sources: WorkReviewSource[];
  notes: ReviewNote[];
  acceptedSuggestions: string[];
}
export type Translate = (key: string) => string;

const R = T.DM.REPORT;
const section = (
  id: string,
  title: string,
  source: ReportSectionSource,
  groupByProject = false,
): ReportSection => ({ id, title, source, groupByProject });

const observation = (kind: ReviewKind, header: string): ReportTemplate => ({
  id: `builtin:${kind}-observe`,
  name: R.OBSERVE,
  kind,
  builtin: true,
  header,
  sections: [
    section('focus', R.FOCUS, 'focus'),
    section('outcomes', R.OUTCOMES, 'outcomes'),
    section('suggestions', R.NEXT_FOCUS, 'suggestions'),
  ],
  showMinutes: false,
  format: 'text',
  style: '',
  updated: 0,
});

/** Templates with these sections are written from work records, not task status. */
export const isObservationTemplate = (template: ReportTemplate): boolean =>
  template.sections.some(
    (entry) => entry.source === 'focus' || entry.source === 'outcomes',
  );

export const BUILTIN_REPORT_TEMPLATES: ReportTemplate[] = [
  observation('day', R.HEADER_DAY),
  observation('week', R.HEADER_WEEK),
  observation('month', R.HEADER_MONTH),
  {
    id: 'builtin:day-default',
    name: R.DAY_DEFAULT,
    kind: 'day',
    builtin: true,
    header: R.HEADER_RANGE,
    sections: [
      section('completed', T.DM.WORK_REVIEW.COMPLETED, 'completed'),
      section('progress', T.DM.WORK_REVIEW.PROGRESS, 'progress'),
      section('pending', T.DM.WORK_REVIEW.PENDING, 'pending'),
      section('notes', T.DM.WORK_REVIEW.NOTES, 'notes'),
    ],
    showMinutes: false,
    format: 'text',
    style: '',
    updated: 0,
  },
  {
    id: 'builtin:day-company',
    name: R.DAY_COMPANY,
    kind: 'day',
    builtin: true,
    header: R.HEADER_DAY,
    sections: [
      section('completed', R.TODAY_DONE, 'completed'),
      section('progress', R.IN_PROGRESS, 'progress'),
      section('notes', R.PROBLEMS, 'notes'),
      section('suggestions', R.TOMORROW_PLAN, 'suggestions'),
    ],
    showMinutes: true,
    format: 'text',
    style: '',
    updated: 0,
  },
  {
    id: 'builtin:day-standup',
    name: R.DAY_STANDUP,
    kind: 'day',
    builtin: true,
    header: '',
    sections: [
      section('completed', R.STANDUP_DONE, 'completed'),
      section('suggestions', R.STANDUP_NEXT, 'suggestions'),
      section('notes', R.STANDUP_BLOCKED, 'notes'),
    ],
    showMinutes: false,
    format: 'text',
    style: '',
    updated: 0,
  },
  {
    id: 'builtin:week-project',
    name: R.WEEK_PROJECT,
    kind: 'week',
    builtin: true,
    header: R.HEADER_WEEK,
    sections: [
      section('completed', R.WEEK_DONE, 'completed', true),
      section('progress', T.DM.WORK_REVIEW.PROGRESS, 'progress'),
      section('notes', R.RISKS, 'notes'),
      section('suggestions', R.NEXT_WEEK_PLAN, 'suggestions'),
    ],
    showMinutes: true,
    format: 'text',
    style: '',
    updated: 0,
  },
  {
    id: 'builtin:month-summary',
    name: R.MONTH_SUMMARY,
    kind: 'month',
    builtin: true,
    header: R.HEADER_MONTH,
    sections: [
      section('completed', R.MONTH_DONE, 'completed', true),
      section('carryover', R.CARRYOVER, 'carryover'),
      section('suggestions', R.NEXT_MONTH_PLAN, 'suggestions'),
    ],
    showMinutes: false,
    format: 'text',
    style: '',
    updated: 0,
  },
];

export const defaultReportTemplateId = (kind: ReviewKind): string =>
  `builtin:${kind}-observe`;

export const reportSourceLabel = (source: ReportSectionSource): string =>
  ({
    completed: R.SOURCE_COMPLETED,
    progress: R.SOURCE_PROGRESS,
    pending: R.SOURCE_PENDING,
    carryover: R.SOURCE_CARRYOVER,
    notes: R.SOURCE_NOTES,
    suggestions: R.SOURCE_SUGGESTIONS,
    focus: R.SOURCE_FOCUS,
    outcomes: R.SOURCE_OUTCOMES,
  })[source];

export const reportKindLabel = (kind: ReviewKind): string =>
  ({ day: R.KIND_DAY, week: R.KIND_WEEK, month: R.KIND_MONTH })[kind];

/** Built-in templates store translation keys; custom templates store plain text. */
export const reportLabel = (text: string, translate: Translate): string =>
  text.startsWith('DM.') ? translate(text) : text;

export const reportSuggestions = (draft: WorkReviewDraft): WorkReviewItem[] =>
  draft.suggestions?.length
    ? draft.suggestions
    : draft.suggestion
      ? [draft.suggestion]
      : [];

export const reportLines = (
  source: ReportSectionSource,
  context: ReportContext,
): ReportLine[] => {
  const byId = new Map(context.sources.map((entry) => [entry.id, entry]));
  const fromItems = (items: WorkReviewItem[]): ReportLine[] =>
    items.map((item) => {
      const found = item.sourceIds
        .map((id) => byId.get(id))
        .filter((entry): entry is WorkReviewSource => !!entry);
      return {
        text: item.text,
        minutes: found.reduce((sum, entry) => sum + entry.minutes, 0),
        project: found.find((entry) => entry.project)?.project || '',
        day: found.map((entry) => entry.day).sort()[0] || '',
      };
    });
  switch (source) {
    case 'completed':
    case 'progress':
    case 'pending':
      return fromItems(context.draft[source]);
    case 'carryover':
      return fromItems([...context.draft.progress, ...context.draft.pending]);
    case 'focus':
    case 'outcomes':
      return fromItems(context.draft[source] || []);
    case 'notes':
      return context.notes.map((note) => ({
        text: note.text,
        minutes: 0,
        project: note.project,
        day: note.day,
      }));
    case 'suggestions':
      return (
        reportSuggestions(context.draft)
          // Observation reports list their next steps as written; task reviews only accepted ones.
          .filter(
            (item) =>
              !!context.draft.outcomes || context.acceptedSuggestions.includes(item.text),
          )
          .map((item) => ({ text: item.text, minutes: 0, project: '', day: '' }))
      );
  }
};

export const groupReportLines = (lines: ReportLine[]): ReportGroup[] => {
  const groups = new Map<string, ReportGroup>();
  for (const line of lines) {
    const group = groups.get(line.project) || {
      project: line.project,
      minutes: 0,
      lines: [],
    };
    group.lines.push(line);
    group.minutes += line.minutes;
    groups.set(line.project, group);
  }
  return [...groups.values()].sort(
    (a, b) => Number(!a.project) - Number(!b.project) || b.lines.length - a.lines.length,
  );
};

export const compactMinutes = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h${rest ? `${rest}m` : ''}` : `${rest}m`;
};

export const reportHeader = (
  template: ReportTemplate,
  context: ReportContext,
  translate: Translate,
): string => {
  const range =
    context.start === context.end ? context.start : `${context.start} — ${context.end}`;
  return reportLabel(template.header, translate)
    .replace(/\{(?:date|日期)\}/g, context.start)
    .replace(/\{(?:start|开始)\}/g, context.start)
    .replace(/\{(?:end|结束)\}/g, context.end)
    .replace(/\{(?:range|范围)\}/g, range)
    .trim();
};

export const renderReport = (
  template: ReportTemplate,
  context: ReportContext,
  translate: Translate,
): string => {
  const markdown = template.format === 'markdown';
  const header = reportHeader(template, context, translate);
  const output: string[] = [];
  if (header) output.push(markdown ? `# ${header}` : header);
  if (context.draft.intro.trim()) output.push(context.draft.intro.trim());
  const line = (entry: ReportLine, index: number): string => {
    const text =
      template.showMinutes && entry.minutes
        ? `${entry.text} (${compactMinutes(entry.minutes)})`
        : entry.text;
    return markdown ? `- ${text}` : `${index + 1}. ${text}`;
  };
  for (const entry of template.sections) {
    const lines = reportLines(entry.source, context);
    if (!lines.length) continue;
    const title = reportLabel(entry.title, translate);
    output.push('', markdown ? `## ${title}` : title);
    if (!entry.groupByProject) {
      output.push(...lines.map(line));
      continue;
    }
    for (const group of groupReportLines(lines)) {
      const project = group.project || translate(R.NO_PROJECT);
      output.push(
        markdown ? `### ${project}` : `【${project}】`,
        ...group.lines.map(line),
      );
    }
  }
  return output.join('\n').trim();
};

export const newReportTemplate = (
  kind: ReviewKind,
  translate: Translate,
): ReportTemplate => ({
  id: `custom:${crypto.randomUUID()}`,
  name: translate(R.NEW_NAME),
  kind,
  header: '',
  sections: [
    section(
      crypto.randomUUID(),
      translate(T.DM.WORK_REVIEW.COMPLETED),
      'completed',
      kind !== 'day',
    ),
  ],
  showMinutes: true,
  format: 'text',
  style: '',
  updated: Date.now(),
});

export const copyReportTemplate = (
  template: ReportTemplate,
  translate: Translate,
): ReportTemplate => ({
  ...structuredClone(template),
  id: `custom:${crypto.randomUUID()}`,
  builtin: false,
  name: `${reportLabel(template.name, translate)} ${translate(R.COPY_SUFFIX)}`,
  header: reportLabel(template.header, translate),
  sections: template.sections.map((entry) => ({
    ...entry,
    id: crypto.randomUUID(),
    title: reportLabel(entry.title, translate),
  })),
  updated: Date.now(),
});

export const validReportTemplate = (value: unknown): value is ReportTemplate => {
  const template = value as Partial<ReportTemplate> | null;
  return (
    !!template &&
    typeof template.id === 'string' &&
    template.id.startsWith('custom:') &&
    typeof template.name === 'string' &&
    (template.kind === 'day' || template.kind === 'week' || template.kind === 'month') &&
    typeof template.header === 'string' &&
    Array.isArray(template.sections) &&
    template.sections.length > 0 &&
    template.sections.every(
      (entry) =>
        !!entry &&
        typeof entry.id === 'string' &&
        typeof entry.title === 'string' &&
        REPORT_SECTION_SOURCES.includes(entry.source),
    ) &&
    (template.format === 'text' || template.format === 'markdown')
  );
};
