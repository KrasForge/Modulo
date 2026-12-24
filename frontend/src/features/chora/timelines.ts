import type { Timeline, TimelineEvent } from '@/vendor/chora';

export interface Payment { id: string; date: string; amount: number; lane: string; label: string }
export interface CashTimeline { timeline: Timeline; dayOf: (id: string) => number; at: (day: number) => string | undefined }
const DAY = 86_400_000;
const MOST_LANES = 12;

/** One position for each day: what came in, what went out, the sum since the start, and each payment as an event. */
export function cashTimeline(payments: readonly Payment[], unit: string): CashTimeline | undefined {
  const dated = payments.map((one) => ({ ...one, time: Date.parse(`${one.date.slice(0, 10)}T00:00:00Z`) })).filter((one) => Number.isFinite(one.time)).sort((a, b) => a.time - b.time);
  if (!dated.length) return undefined;
  const first = dated[0].time;
  const length = Math.round((dated[dated.length - 1].time - first) / DAY) + 1;
  const [came, went, sum] = [new Float64Array(length), new Float64Array(length), new Float64Array(length)];
  const count = new Map<string, number>();
  for (const { lane } of dated) count.set(lane, (count.get(lane) ?? 0) + 1);
  const lanes = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MOST_LANES).map(([lane]) => lane);
  const kept = new Set(lanes), days = new Map<string, number>(), firstOn = new Map<number, string>();
  const events = dated.map((one): TimelineEvent => {
    const at = Math.round((one.time - first) / DAY);
    (one.amount < 0 ? went : came)[at] += one.amount;
    days.set(one.id, at);
    if (!firstOn.has(at)) firstOn.set(at, one.id);
    return { at, lane: kept.has(one.lane) ? one.lane : 'Other', label: one.label, detail: one.date, bad: false };
  });
  let total = 0;
  for (let i = 0; i < length; i += 1) { total += came[i] + went[i]; sum[i] = total; }
  return {
    timeline: {
      source: 'chora', length, events, lanes: [...lanes, ...(count.size > lanes.length ? ['Other'] : [])], marks: [],
      series: [{ name: 'Sum since the start', unit, values: sum }, { name: 'In', unit, values: came }, { name: 'Out', unit, values: went }],
      where: (day) => new Date(first + day * DAY).toISOString().slice(0, 10),
    },
    dayOf: (id) => days.get(id) ?? -1,
    at: (day) => firstOn.get(day),
  };
}
