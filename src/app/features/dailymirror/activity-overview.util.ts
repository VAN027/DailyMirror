import { ActivitySlice } from '../../../../electron/shared-with-frontend/activity-recording.model';
import { getDbDateStr } from '../../util/get-db-date-str';

export type ActivityRangeDays = 1 | 7 | 30;
export interface ActivityBucket {
  start: number;
  end: number;
}
export interface ActivityPeriod extends ActivityBucket {
  dayStart: number;
  buckets: ActivityBucket[];
}

export const activityPeriod = (
  day: string,
  days: ActivityRangeDays,
  offset: number,
): ActivityPeriod => {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    ![1, 7, 30].includes(days) ||
    !Number.isFinite(offset) ||
    offset < 0 ||
    offset >= 86400000
  )
    throw new Error('ACTIVITY_DATE');
  const [year, month, date] = day.split('-').map(Number);
  if (getDbDateStr(new Date(year, month - 1, date, 12)) !== day)
    throw new Error('ACTIVITY_DATE');
  const hours = Math.floor(offset / 3600000);
  const minutes = (offset % 3600000) / 60000;
  const atDay = (delta: number): number =>
    new Date(year, month - 1, date + delta, hours, minutes).getTime();
  const start = atDay(1 - days);
  const end = atDay(1);
  const buckets: ActivityBucket[] = [];
  if (days === 1) {
    for (let cursor = start; cursor < end; cursor += 3600000)
      buckets.push({ start: cursor, end: Math.min(cursor + 3600000, end) });
  } else {
    for (let delta = 1 - days; delta < 1; delta++)
      buckets.push({ start: atDay(delta), end: atDay(delta + 1) });
  }
  return { start, end, dayStart: atDay(0), buckets };
};

export const summarizeActivity = (
  input: ActivitySlice[],
  period: ActivityPeriod,
): {
  slices: ActivitySlice[];
  apps: { app: string; duration: number; buckets: number[] }[];
  total: number;
  active: number;
  afk: number;
  unknown: number;
  locked: number;
  foreground: number;
} => {
  const slices: ActivitySlice[] = [];
  let cursor = period.start;
  // Retry/overlap intervals must not turn one minute into two counted minutes.
  for (const slice of input
    .filter(
      (row) =>
        Number.isFinite(row.start) &&
        Number.isFinite(row.end) &&
        row.start < row.end &&
        !!row.app,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id))) {
    const start = Math.max(cursor, slice.start);
    const end = Math.min(period.end, slice.end);
    if (start >= end) continue;
    slices.push({ ...slice, start, end });
    cursor = end;
  }
  const byApp = new Map<string, { app: string; duration: number; buckets: number[] }>();
  let active = 0;
  let afk = 0;
  let unknown = 0;
  let locked = 0;
  for (const slice of slices) {
    const duration = slice.end - slice.start;
    if (slice.app.toLowerCase() === 'lockapp.exe') {
      locked += duration;
      continue;
    }
    if (slice.afk === true) afk += duration;
    else if (slice.afk === false) active += duration;
    else unknown += duration;
    let app = byApp.get(slice.app);
    if (!app) {
      app = { app: slice.app, duration: 0, buckets: period.buckets.map(() => 0) };
      byApp.set(slice.app, app);
    }
    app.duration += duration;
    period.buckets.forEach((bucket, index) => {
      app!.buckets[index] += Math.max(
        0,
        Math.min(slice.end, bucket.end) - Math.max(slice.start, bucket.start),
      );
    });
  }
  return {
    slices,
    apps: [...byApp.values()].sort(
      (a, b) => b.duration - a.duration || a.app.localeCompare(b.app),
    ),
    total: active + afk + unknown + locked,
    foreground: active + afk + unknown,
    locked,
    active,
    afk,
    unknown,
  };
};
