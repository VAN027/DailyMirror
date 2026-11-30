import {
  BUILTIN_REPORT_TEMPLATES,
  copyReportTemplate,
  renderReport,
  ReportContext,
  reportLines,
  validReportTemplate,
  defaultReportTemplateId,
  isObservationTemplate,
} from './report-template.util';
import { localReviewDraft } from './work-review.util';

describe('report templates', () => {
  const translate = (key: string): string => `<${key}>`;
  const context = (): ReportContext => ({
    start: '2026-11-16',
    end: '2026-11-22',
    draft: {
      ...localReviewDraft([]),
      intro: '名额算法定稿',
      completed: [
        { text: '修订可约名额公式', sourceIds: ['task:a'] },
        { text: '完成冰箱品类', sourceIds: ['task:b'] },
      ],
      progress: [{ text: '空调品类', sourceIds: ['task:c'] }],
      suggestion: { text: '补附加时长', sourceIds: ['task:c'] },
      suggestions: [
        { text: '补附加时长', sourceIds: ['task:c'] },
        { text: '确认 P-17', sourceIds: ['task:a'] },
      ],
    },
    sources: [
      {
        id: 'task:a',
        day: '2026-11-19',
        kind: 'completed',
        text: 'a',
        project: '调度',
        minutes: 130,
      },
      {
        id: 'task:b',
        day: '2026-11-17',
        kind: 'completed',
        text: 'b',
        project: '时长',
        minutes: 45,
      },
      {
        id: 'task:c',
        day: '2026-11-18',
        kind: 'progress',
        text: 'c',
        project: '时长',
        minutes: 20,
      },
    ],
    notes: [
      { id: 'n', day: '2026-11-19', text: '口径未定', project: '', start: '', end: '' },
    ],
    acceptedSuggestions: ['确认 P-17'],
  });
  const weekly = BUILTIN_REPORT_TEMPLATES.find(
    (template) => template.id === 'builtin:week-project',
  )!;

  it('renders sections in template order with header variables, groups and minutes', () => {
    const text = renderReport(
      { ...weekly, header: '【周报】{start} — {end}' },
      context(),
      translate,
    );
    expect(text.split('\n')[0]).toBe('【周报】2026-11-16 — 2026-11-22');
    expect(text).toContain('名额算法定稿');
    expect(text).toContain('【调度】\n1. 修订可约名额公式 (2h10m)');
    expect(text.indexOf('<DM.REPORT.WEEK_DONE>')).toBeLessThan(
      text.indexOf('<DM.REPORT.RISKS>'),
    );
    expect(text).toContain('1. 口径未定');
  });
  it('only copies suggestions the user confirmed', () => {
    const lines = reportLines('suggestions', context());
    expect(lines.map((line) => line.text)).toEqual(['确认 P-17']);
    expect(renderReport(weekly, context(), translate)).not.toContain('补附加时长');
  });
  it('renders markdown and skips empty sections', () => {
    const text = renderReport(
      { ...weekly, format: 'markdown', showMinutes: false },
      { ...context(), notes: [] },
      translate,
    );
    expect(text).toContain('## <DM.REPORT.WEEK_DONE>');
    expect(text).toContain('### 调度\n- 修订可约名额公式');
    expect(text).not.toContain('<DM.REPORT.RISKS>');
  });
  it('turns a built-in template into an editable custom copy with plain text', () => {
    const copy = copyReportTemplate(weekly, translate);
    expect(copy.builtin).toBeFalse();
    expect(copy.id).toMatch(/^custom:/);
    expect(copy.sections[0].title).toBe('<DM.REPORT.WEEK_DONE>');
    expect(validReportTemplate(copy)).toBeTrue();
    expect(validReportTemplate(weekly)).toBeFalse();
    expect(validReportTemplate({ ...copy, sections: [] })).toBeFalse();
  });
});

describe('observation templates', () => {
  it('are the default for every period with focus, outcomes and next steps', () => {
    for (const kind of ['day', 'week', 'month'] as const) {
      const template = BUILTIN_REPORT_TEMPLATES.find(
        (entry) => entry.id === defaultReportTemplateId(kind),
      )!;
      expect(isObservationTemplate(template)).toBeTrue();
      expect(template.sections.map((entry) => entry.source)).toEqual([
        'focus',
        'outcomes',
        'suggestions',
      ]);
    }
    expect(
      isObservationTemplate(
        BUILTIN_REPORT_TEMPLATES.find((entry) => entry.id === 'builtin:day-default')!,
      ),
    ).toBeFalse();
  });
});
