import { ActivitySlice } from '../shared-with-frontend/activity-recording.model';

export interface AwEvent {
  id: number;
  timestamp: string;
  duration: number;
  data: Record<string, unknown>;
}
export interface ActivityGap {
  start: number;
  end: number | null;
}
const interval = (event: AwEvent, start: number, end: number): [number, number] => {
  const from = Date.parse(event.timestamp);
  const duration = event.duration * 1000;
  return [Math.max(start, from), Math.min(end, from + duration)];
};

// Window presence and AFK are independent evidence, never two additive clocks.
export const activityTimeline = (
  windows: AwEvent[],
  afk: AwEvent[],
  gaps: ActivityGap[],
  start: number,
  end: number,
): ActivitySlice[] => {
  const result: ActivitySlice[] = [];
  // Month views must not scan the entire AFK history for every window event.
  const afkRanges = afk
    .map((event, priority) => ({ event, priority, range: interval(event, start, end) }))
    .filter((item) => item.range[0] < item.range[1])
    .sort((a, b) => a.range[0] - b.range[0]);
  let afkIndex = 0;
  for (const event of [...windows].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  )) {
    if (
      typeof event.data?.app !== 'string' ||
      !Number.isFinite(event.duration) ||
      event.duration < 0
    )
      continue;
    const [from, to] = interval(event, start, end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) continue;
    while (afkIndex < afkRanges.length && afkRanges[afkIndex].range[1] <= from)
      afkIndex++;
    const statuses = [];
    for (let index = afkIndex; index < afkRanges.length; index++) {
      const item = afkRanges[index];
      if (item.range[0] >= to) break;
      if (item.range[1] > from)
        statuses.push({
          ...item,
          range: [Math.max(from, item.range[0]), Math.min(to, item.range[1])],
        });
    }
    statuses.sort((a, b) => a.priority - b.priority);
    const boundaries = new Set([from, to]);
    for (const item of statuses) {
      boundaries.add(item.range[0]);
      boundaries.add(item.range[1]);
    }
    for (const gap of gaps) {
      if (gap.start < to && (gap.end ?? end) > from) {
        boundaries.add(Math.max(from, gap.start));
        boundaries.add(Math.min(to, gap.end ?? end));
      }
    }
    const points = [...boundaries].sort((a, b) => a - b);
    for (let index = 0; index < points.length - 1; index++) {
      const left = points[index];
      const right = points[index + 1];
      if (gaps.some((gap) => gap.start <= left && (gap.end ?? end) >= right)) continue;
      const status = statuses.find(
        (item) => item.range[0] <= left && item.range[1] >= right,
      )?.event.data.status;
      result.push({
        id: `${event.id}:${left}`,
        app: event.data.app.slice(0, 200),
        start: left,
        end: right,
        afk: status === 'afk' ? true : status === 'not-afk' ? false : null,
      });
    }
  }
  return result.sort((a, b) => a.start - b.start);
};
