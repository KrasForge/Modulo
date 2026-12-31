import type { Delivery, Pull, Stage, SwePackage, Transition } from './sweApi';
import { STAGES } from './sweApi';

/** How work flows: from the stages that packages went through, and from the pull requests of the repository. */
const DAY = 86_400_000, HOUR = 3_600_000;
export const dayOf = (at: number) => { const date = new Date(at); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
const nextDay = (day: number) => { const date = new Date(day); date.setDate(date.getDate() + 1); return date.getTime(); };

/** Nearest rank: always one of the values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

interface Step { stage: Stage; from: number; until: number }
/** The stages of one package with the time in each. */
export function history(transitions: readonly Transition[], id: string, now: number): Step[] {
  const own = transitions.filter((one) => one.package_id === id).map((one) => ({ stage: one.to_status, at: Date.parse(one.at) })).sort((a, b) => a.at - b.at);
  return own.map((one, index) => ({ stage: one.stage, from: one.at, until: own[index + 1]?.at ?? Math.max(now, one.at) }));
}

/** When a package was merged for good. */
export function mergedAt(steps: readonly Step[]): number | null {
  const last = steps[steps.length - 1];
  return last?.stage === 'merged' ? last.from : null;
}

function days(from: number, to: number): number[] {
  const found: number[] = [];
  for (let day = dayOf(from); day <= to; day = nextDay(day)) found.push(day);
  return found.slice(-120);
}

export interface FlowDay { day: number; stages: Record<Stage, number>; scope: number; done: number }
/** Packages in each stage at the end of each day, and the expected hours in scope and done. */
export function daily(packages: readonly SwePackage[], transitions: readonly Transition[], hours: (one: SwePackage) => number, now: number): FlowDay[] {
  const all = packages.map((one) => ({ one, steps: history(transitions, one.package_id, now) })).filter(({ steps }) => steps.length);
  if (!all.length) return [];
  return days(Math.min(...all.map(({ steps }) => steps[0].from)), now).map((day) => {
    const end = Math.min(now, nextDay(day) - 1);
    const found: FlowDay = { day, stages: Object.fromEntries(STAGES.map((stage) => [stage, 0])) as Record<Stage, number>, scope: 0, done: 0 };
    for (const { one, steps } of all) {
      const step = [...steps].reverse().find((each) => each.from <= end);
      if (!step) continue;
      found.stages[step.stage] += 1;
      found.scope += hours(one);
      if (step.stage === 'merged') found.done += hours(one);
    }
    return found;
  });
}

export interface Cycle { item: SwePackage; at: number; hours: number }
/** From the first start of work to the merge. */
export function cycles(packages: readonly SwePackage[], transitions: readonly Transition[], now: number): { done: Cycle[]; aging: Cycle[] } {
  const done: Cycle[] = [], aging: Cycle[] = [];
  for (const item of packages) {
    const steps = history(transitions, item.package_id, now);
    const start = steps.find((step) => step.stage === 'in_progress')?.from;
    if (start === undefined) continue;
    const end = mergedAt(steps);
    if (end !== null) done.push({ item, at: end, hours: (end - start) / HOUR });
    else if (steps[steps.length - 1].stage !== 'framing' && steps[steps.length - 1].stage !== 'ready') aging.push({ item, at: now, hours: (now - start) / HOUR });
  }
  return { done: done.sort((a, b) => a.at - b.at), aging: aging.sort((a, b) => b.hours - a.hours) };
}

/** Somebody works on a package in these stages. In the others it waits. */
export const ACTIVE: ReadonlySet<Stage> = new Set<Stage>(['in_progress', 'verifying']);
export function valueStream(packages: readonly SwePackage[], transitions: readonly Transition[], now: number): { stages: { stage: Stage; hours: number; active: boolean }[]; efficiency: number } | null {
  const merged = packages.map((one) => history(transitions, one.package_id, now)).filter((steps) => mergedAt(steps) !== null);
  if (!merged.length) return null;
  const stages = STAGES.filter((stage) => stage !== 'merged').map((stage) => ({
    stage, active: ACTIVE.has(stage), hours: merged.reduce((sum, steps) => sum + steps.filter((step) => step.stage === stage).reduce((total, step) => total + step.until - step.from, 0), 0) / HOUR / merged.length,
  }));
  const total = stages.reduce((sum, one) => sum + one.hours, 0);
  return { stages, efficiency: total ? stages.filter((one) => one.active).reduce((sum, one) => sum + one.hours, 0) / total : 0 };
}

// ---------------------------------------------------------------- forecast

/** Always the same numbers for the same seed, so a forecast changes only when its data does. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const WALKS = 25_000;
export const LEAST_MERGES = 5;
export interface Forecast { p50: number; p85: number; p95: number; histogram: { day: number; walks: number }[]; merges: number; window: number }
/** Packages merged on each of the last days, zeros included. */
export function throughput(done: readonly Cycle[], now: number, first: number, most = 60): number[] {
  const counts = new Map<number, number>();
  for (const one of done) counts.set(dayOf(one.at), (counts.get(dayOf(one.at)) ?? 0) + 1);
  return days(first, now).slice(-most).map((day) => counts.get(day) ?? 0);
}

/** Days until the rest is done, if each day to come is like one of the days that were. Null when there is too little to go by. */
export function forecast(perDay: readonly number[], remaining: number, walks = WALKS, seed = 20_261_231): Forecast | null {
  const merges = perDay.reduce((sum, n) => sum + n, 0);
  if (merges < LEAST_MERGES || remaining <= 0) return null;
  const next = random(seed), found = new Map<number, number>(), results = new Array<number>(walks);
  for (let walk = 0; walk < walks; walk += 1) {
    let left = remaining, day = 0;
    while (left > 0 && day < 730) { left -= perDay[Math.floor(next() * perDay.length)]; day += 1; }
    results[walk] = day;
    found.set(day, (found.get(day) ?? 0) + 1);
  }
  return { p50: percentile(results, 50)!, p85: percentile(results, 85)!, p95: percentile(results, 95)!, merges, window: perDay.length, histogram: [...found].map(([day, count]) => ({ day, walks: count })).sort((a, b) => a.day - b.day) };
}

// -------------------------------------------------------------------- DORA

export interface Dora { weeks: { week: number; merges: number; leadHours: number | null }[]; perWeek: number; leadHours: number | null; failureRate: number | null; restoreHours: number | null; merges: number; reverts: number }
/** A change failed when a later pull request reverted it. Lead time starts when a pull request is opened. */
export function dora(delivery: Delivery, now: number, weeks = 12): Dora {
  const merged = delivery.pulls.filter((pull): pull is Pull & { merged_at: string } => pull.merged_at !== null);
  const main = merged.filter((pull) => ['main', 'master'].includes(pull.base));
  const since = now - weeks * 7 * DAY;
  const recent = (main.length ? main : merged).filter((pull) => Date.parse(pull.merged_at) > since);
  const lead = (pull: Pull & { merged_at: string }) => (Date.parse(pull.merged_at) - Date.parse(pull.created_at)) / HOUR;
  const reverts = recent.filter((pull) => pull.reverts !== null);
  const changes = recent.filter((pull) => pull.reverts === null);
  const byNumber = new Map(merged.map((pull) => [pull.number, pull]));
  const restored = reverts.map((pull) => ({ pull, bad: byNumber.get(pull.reverts!) })).filter((one) => one.bad).map(({ pull, bad }) => (Date.parse(pull.merged_at) - Date.parse(bad!.merged_at)) / HOUR);
  return {
    weeks: Array.from({ length: weeks }, (_, index) => {
      const start = since + index * 7 * DAY;
      const inside = recent.filter((pull) => Date.parse(pull.merged_at) > start && Date.parse(pull.merged_at) <= start + 7 * DAY);
      return { week: start, merges: inside.length, leadHours: percentile(inside.map(lead), 50) };
    }),
    perWeek: recent.length / weeks, leadHours: percentile(recent.map(lead), 50), merges: recent.length, reverts: reverts.length,
    failureRate: changes.length ? Math.min(1, reverts.length / changes.length) : null, restoreHours: percentile(restored, 50),
  };
}

/** Reverts of the last weeks: each one is a reason for a post-mortem. */
export const reverts = (delivery: Delivery) => delivery.pulls.filter((pull) => pull.reverts !== null && pull.merged_at !== null);

/** Open pull requests that build on each other, the lowest first. */
export function stacks(pulls: readonly Pull[]): Pull[][] {
  const open = pulls.filter((pull) => pull.merged_at === null);
  const heads = new Set(open.map((pull) => pull.head));
  const walk = (pull: Pull, seen: ReadonlySet<number>): Pull[][] => {
    const next = open.filter((one) => one.base === pull.head && !seen.has(one.number));
    return next.length ? next.flatMap((one) => walk(one, new Set([...seen, one.number])).map((rest) => [pull, ...rest])) : [[pull]];
  };
  return open.filter((pull) => !heads.has(pull.base)).flatMap((pull) => walk(pull, new Set([pull.number])));
}

/** At most 40 bars. */
export function bins(histogram: { day: number; walks: number }[]) {
  const first = histogram[0].day, last = histogram[histogram.length - 1].day, width = Math.max(1, Math.ceil((last - first + 1) / 40));
  return Array.from({ length: Math.floor((last - first) / width) + 1 }, (_, index) => { const from = first + index * width, to = from + width - 1; return { from, to, name: width === 1 ? `${from} days` : `${from} to ${to} days`, walks: histogram.filter((one) => one.day >= from && one.day <= to).reduce((sum, one) => sum + one.walks, 0) }; });
}
