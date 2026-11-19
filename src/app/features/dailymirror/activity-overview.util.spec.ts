import { activityPeriod, summarizeActivity } from './activity-overview.util';
import { ActivitySlice } from '../../../../electron/shared-with-frontend/activity-recording.model';

describe('activity overview aggregation', () => {
  it('separates lock-screen records without deleting them or ranking them as applications', () => {
    const period = activityPeriod('2026-11-06', 1, 0);
    const summary = summarizeActivity(
      [
        {
          id: 'locked',
          app: 'LockApp.exe',
          start: period.start,
          end: period.start + 60000,
          afk: false,
        },
        {
          id: 'wps',
          app: 'et.exe',
          start: period.start + 60000,
          end: period.start + 120000,
          afk: false,
        },
      ],
      period,
    );
    expect(summary.total).toBe(120000);
    expect(summary.locked).toBe(60000);
    expect(summary.foreground).toBe(60000);
    expect(summary.active).toBe(60000);
    expect(summary.apps.map((entry) => entry.app)).toEqual(['et.exe']);
    expect(summary.slices.length).toBe(2);
  });
  const hour = 3600000;
  const halfHour = hour / 2;
  const oneAndHalfHours = hour * 1.5;
  const twoHours = hour * 2;
  const threeHours = hour * 3;
  const fourHours = hour * 4;
  const day = '2026-11-06';
  const timestamp = (date: number, hours = 0): number =>
    new Date(2026, 10, date, hours).getTime();
  const slice = (
    start: number,
    end: number,
    afk: boolean | null = false,
    app = 'Excel',
  ): ActivitySlice => ({ id: `event:${start}`, start, end, afk, app });

  it('uses local calendar days and the configured day boundary', () => {
    const period = activityPeriod(day, 7, 4 * hour);
    expect(period.start).toBe(timestamp(0, 4)); // Oct 31, using November day zero
    expect(period.dayStart).toBe(timestamp(6, 4));
    expect(period.end).toBe(timestamp(7, 4));
    expect(period.buckets.length).toBe(7);
    expect(activityPeriod(day, 30, 0).buckets.length).toBe(30);
    expect(() => activityPeriod('2026-02-30', 1, 0)).toThrow();
    expect(() => activityPeriod(day, 1, -1)).toThrow();
  });

  it('splits intervals across hours, clips boundaries, and keeps unknown distinct', () => {
    const period = activityPeriod(day, 1, 0);
    const start = period.start;
    const result = summarizeActivity(
      [
        slice(start - hour, start + halfHour),
        slice(start + halfHour, start + oneAndHalfHours, true),
        slice(start + twoHours, start + threeHours, null),
        slice(period.end - halfHour, period.end + hour),
      ],
      period,
    );
    expect(result.total).toBe(3 * hour);
    expect(result.active).toBe(hour);
    expect(result.afk).toBe(hour);
    expect(result.unknown).toBe(hour);
    expect(result.apps[0].buckets.slice(0, 4)).toEqual([hour, hour / 2, hour, 0]);
    expect(result.apps[0].buckets.reduce((total, value) => total + value, 0)).toBe(
      result.total,
    );
  });

  it('does not count duplicates, overlapping retries, gaps or invalid rows twice', () => {
    const period = activityPeriod(day, 1, 0);
    const start = period.start;
    const first = slice(start, start + hour);
    const result = summarizeActivity(
      [
        first,
        first,
        slice(start + halfHour, start + twoHours, true, 'Chrome'),
        slice(start + threeHours, start + fourHours, null),
        slice(NaN, start + hour),
        slice(start, start - 1),
      ],
      period,
    );
    expect(result.total).toBe(3 * hour);
    expect(result.apps.map((app) => app.duration).reduce((a, b) => a + b, 0)).toBe(
      result.total,
    );
    expect(result.active + result.afk + result.unknown).toBe(result.total);
    expect(result.apps.find((app) => app.app === 'Chrome')?.duration).toBe(hour);
  });

  it('splits a midnight interval between calendar-day buckets', () => {
    const period = activityPeriod(day, 7, 0);
    const result = summarizeActivity([slice(timestamp(5, 23), timestamp(6, 2))], period);
    expect(result.apps[0].buckets.slice(-2)).toEqual([hour, 2 * hour]);
  });

  it('keeps calendar buckets correct across summer-time changes', () => {
    for (const date of ['2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01']) {
      const period = activityPeriod(date, 1, 0);
      const result = summarizeActivity([slice(period.start, period.end)], period);
      expect(result.total).toBe(period.end - period.start);
      expect(result.apps[0].buckets.every((value) => value === hour)).toBeTrue();
      expect(period.buckets.length * hour).toBe(period.end - period.start);
      expect(activityPeriod(date, 30, 0).buckets.length).toBe(30);
    }
  });
});
