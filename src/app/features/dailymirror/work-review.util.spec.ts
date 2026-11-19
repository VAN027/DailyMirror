import {
  periodDays,
  reviewKey,
  reviewPeriod,
  reviewTaskSources,
  localReviewDraft,
} from './work-review.util';
import { createTask } from '../tasks/task.test-helper';

describe('work review sources', () => {
  it('uses calendar weeks, including the previous week across a year boundary', () => {
    expect(reviewPeriod('2026-01-01', 'week')).toEqual({
      start: '2025-12-29',
      end: '2026-01-04',
    });
    expect(reviewPeriod('2026-01-01', 'lastWeek')).toEqual({
      start: '2025-12-22',
      end: '2025-12-28',
    });
  });
  it('uses calendar months, including the previous month across a year boundary', () => {
    expect(reviewPeriod('2026-02-15', 'month')).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    });
    expect(reviewPeriod('2026-01-31', 'lastMonth')).toEqual({
      start: '2025-12-01',
      end: '2025-12-31',
    });
    expect(reviewKey('lastMonth', '2025-12-01')).toBe('month:2025-12-01');
    expect(reviewKey('lastWeek', '2025-12-22')).toBe('week:2025-12-22');
    expect(periodDays('2026-02-27', '2026-03-02')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
  });
  it('includes completed archived tasks only on their actual logical completion day', () => {
    const done = createTask({
      id: 'a',
      title: '完成事项',
      isDone: true,
      doneOn: new Date('2026-11-07T01:00:00').getTime(),
    });
    expect(
      reviewTaskSources([done], '2026-11-06', '2026-11-06', 4 * 3600000, new Map())[0]
        .kind,
    ).toBe('completed');
    expect(reviewTaskSources([done], '2026-11-05', '2026-11-05', 0, new Map())).toEqual(
      [],
    );
  });
  it('counts child time once and separates progress from completion', () => {
    const parent = createTask({
      id: 'p',
      subTaskIds: ['c'],
      timeSpentOnDay: { ['2026-11-06']: 60000 },
    });
    const child = createTask({
      id: 'c',
      title: '子任务',
      parentId: 'p',
      projectId: 'project',
      timeSpentOnDay: { ['2026-11-06']: 60000 },
    });
    const sources = reviewTaskSources(
      [parent, child, child],
      '2026-11-06',
      '2026-11-06',
      0,
      new Map([['project', '客户支持']]),
    );
    expect(sources.length).toBe(1);
    expect(sources[0]).toEqual(
      jasmine.objectContaining({
        id: 'task:c',
        minutes: 1,
        kind: 'progress',
        project: '客户支持',
      }),
    );
    expect(localReviewDraft(sources).completed).toEqual([]);
  });
  it('includes due tasks without suggesting that they were worked on', () => {
    const sources = reviewTaskSources(
      [createTask({ dueDay: '2026-11-06' })],
      '2026-11-06',
      '2026-11-06',
      0,
      new Map(),
    );
    expect(sources[0].kind).toBe('pending');
    expect(localReviewDraft(sources).progress).toEqual([]);
  });
  it('does not include an old completion just because its task still exists', () => {
    const sources = reviewTaskSources(
      [createTask({ isDone: true, doneOn: new Date('2026-10-01T12:00:00').getTime() })],
      '2026-11-06',
      '2026-11-06',
      0,
      new Map(),
    );
    expect(sources).toEqual([]);
  });
});
