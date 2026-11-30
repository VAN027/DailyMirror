import {
  categoryTime,
  estimateTaskTime,
  missingTime,
  summarySpans,
  taskTimeSuggestions,
} from './screenshot-time.util';
import { createTask } from '../tasks/task.test-helper';
import { ActivitySlice } from '../../../../electron/shared-with-frontend/activity-recording.model';

describe('screenshot time estimate', () => {
  const m = 60000;
  const slice = (
    start: number,
    end: number,
    afk: boolean,
    taskId?: string,
  ): ActivitySlice => ({
    id: `${start}:${end}`,
    app: 'a.exe',
    start: start * m,
    end: end * m,
    afk,
    annotation: taskId ? { taskId, note: '' } : undefined,
  });
  const summary = (
    at: number,
    text: string,
  ): {
    at: number;
    app: string;
    summary: string;
    category: string;
  } => ({ at: at * m, app: 'a.exe', summary: text, category: '编码' });

  it('splits active time between neighbours and skips idle and hand-linked slices', () => {
    const estimates = estimateTaskTime(
      [
        summary(10, '写规格'),
        summary(12, '修测试'),
        summary(20, '写规格'),
        summary(30, '闲聊'),
      ],
      ['a', 'b', 'a', null],
      [
        slice(0, 15, false),
        slice(15, 18, true),
        slice(18, 20, false),
        slice(20, 25, false, 'c'),
      ],
      5 * m,
    );
    expect(estimates.get('a')!.ms).toBe(5.5 * m);
    expect(estimates.get('a')!.samples).toEqual(['写规格']);
    expect(estimates.get('b')!.ms).toBe(3.5 * m);
    expect(estimates.get('c')!.ms).toBe(5 * m);
    expect(estimates.size).toBe(3);
  });

  it('suggests only additions of five minutes or more', () => {
    const day = '2026-11-23';
    const estimates = new Map([
      ['a', { ms: 40 * m, from: 0, to: 1, samples: [] }],
      ['b', { ms: 23 * m, from: 0, to: 1, samples: [] }],
      ['c', { ms: 10 * m, from: 0, to: 1, samples: [] }],
    ]);
    const tasks = [
      createTask({ id: 'a', timeSpentOnDay: { [day]: 10 * m } }),
      createTask({ id: 'b', timeSpentOnDay: { [day]: 20 * m } }),
      createTask({ id: 'c', timeSpentOnDay: { [day]: 30 * m } }),
    ];
    const suggestions = taskTimeSuggestions(estimates, tasks, day);
    expect(suggestions.map((item) => [item.task.id, item.delta])).toEqual([
      ['a', 30 * m],
    ]);
  });

  it('totals active time per category, ignoring task links', () => {
    const times = categoryTime(
      [summary(10, '写规格'), { ...summary(12, '查资料'), category: '资料' }],
      [slice(0, 20, false, 'x')],
      5 * m,
    );
    expect([...times.entries()]).toEqual([
      ['编码', 3.5 * m],
      ['资料', 3.5 * m],
    ]);
  });

  it('adds whole minutes only when five or more are missing', () => {
    expect(missingTime(27.6 * m, 10 * m)).toBe(18 * m);
    expect(missingTime(14.4 * m, 10 * m)).toBe(0);
    expect(missingTime(5 * m, 10 * m)).toBe(0);
  });

  it('gives each record half an interval each side, cut at the neighbours', () => {
    const spans = summarySpans(
      [summary(20, 'c'), summary(10, 'a'), summary(12, 'b')],
      5 * m,
    );
    expect(spans).toEqual([
      { start: 17.5 * m, end: 22.5 * m },
      { start: 7.5 * m, end: 11 * m },
      { start: 11 * m, end: 14.5 * m },
    ]);
  });
});
