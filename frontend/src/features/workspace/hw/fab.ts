import type { Snapshot } from '../swe/sweApi';
import { criticalChain, criticalPath, expected, type Link, type Placement } from '../swe/schedule';
import type { HwLink, HwTask } from './hwApi';
import type { BomLine } from './kitting';

/** Fabrication in calendar days: a fab and a parcel work on Sunday too, or at least nobody can tell. */
export type FabMode = 'cpm' | 'chain';
export const TASK_KINDS = { work: 'Own work', fab: 'Fab', distributor: 'Distributor', shipping: 'Shipping' } as const;
const estimate = (one: HwTask) => ({ optimistic: one.optimistic_days, likely: one.likely_days, pessimistic: one.pessimistic_days });
const linksOf = (links: readonly HwLink[]): Link[] => links.map((one) => ({ from: one.predecessor_id, to: one.successor_id, type: one.relation_type, lag: one.lag_days }));

export function plan(tasks: readonly HwTask[], all: readonly HwLink[], mode: FabMode) {
  // One person does the work. For a wait, there is always room: two suppliers work side by side.
  const work = tasks.map((one) => ({ id: one.task_id, duration: expected(estimate(one)), resource: one.task_kind === 'work' ? 'human' as const : 'agent' as const, estimate: estimate(one) }));
  const links = linksOf(all), network = criticalPath(work, links), chain = network.cyclic.length ? null : criticalChain(work, links, { human: 1, agent: 1e6 });
  const placement: Placement = mode === 'chain' && chain ? { start: chain.start, finish: chain.length } : { start: new Map([...network.times].map(([id, time]) => [id, time.es])), finish: network.finish };
  const duration = (id: string) => { const one = work.find((each) => each.id === id)!; return mode === 'chain' ? one.estimate.likely : one.duration; };
  return { work, network, chain, placement, duration };
}
export type FabPlan = ReturnType<typeof plan>;

export const frozen = (now: FabPlan, start: string): Snapshot => ({
  start, minutesPerDay: 1, finish: now.placement.finish, projectBuffer: now.chain?.projectBuffer ?? 0,
  packages: Object.fromEntries(now.work.map(({ id }) => [id, { es: now.placement.start.get(id)!, ef: now.placement.start.get(id)! + now.duration(id) }])),
  chain: (now.chain?.chain ?? []).map((id) => ({ id, duration: now.work.find((one) => one.id === id)!.estimate.likely })),
});

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const addDays = (iso: string, days: number) => new Date(utc(iso) + Math.ceil(days - 1e-9) * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => (utc(to) - utc(from)) / DAY;

/** The same numbers for the same plan, so a figure does not move while nobody changes anything. */
function random(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const triangle = (u: number, { optimistic: a, likely: m, pessimistic: b }: ReturnType<typeof estimate>) => (b <= a ? a : u < (m - a) / (b - a) ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m)));

export interface Odds { p50: number; p85: number; p95: number; /** Share of walks that end by the promised day. */ inTime: number | null; histogram: { name: string; value: number }[]; walks: number }
/** Days are counted from `start`. What is done ended on its day; what is open cannot end before `today`. */
export function odds(tasks: readonly HwTask[], all: readonly HwLink[], { start, today, promised }: { start: string; today: string; promised: string | null }, walks = 2000): Odds | null {
  const next = random(20_261_231), done = new Set(tasks.filter((one) => one.done_on).map((one) => one.task_id)), limit = promised ? daysBetween(start, promised) : null;
  if (!tasks.some((one) => one.pessimistic_days > 0) || criticalPath(tasks.map((one) => ({ id: one.task_id, duration: 1 })), linksOf(all)).cyclic.length) return null;
  const now = { id: 'today', duration: Math.max(0, daysBetween(start, today)) };
  const links: Link[] = [...linksOf(all).filter((one) => !done.has(one.to)), ...tasks.filter((one) => !one.done_on).map((one) => ({ from: now.id, to: one.task_id, type: 'FF' as const, lag: 0 }))];
  const work = () => [...(done.size < tasks.length ? [now] : []), ...tasks.map((one) => ({ id: one.task_id, duration: one.done_on ? Math.max(0, daysBetween(start, one.done_on)) : triangle(next(), estimate(one)) }))];
  const ends = Array.from({ length: walks }, () => criticalPath(work(), links).finish).sort((a, b) => a - b);
  const at = (share: number) => ends[Math.min(walks - 1, Math.floor(share * walks))], low = Math.floor(ends[0]), size = Math.max(1, Math.ceil((ends[walks - 1] - low) / 16));
  const bars = new Map<number, number>();
  for (const end of ends) { const bin = Math.floor((end - low) / size); bars.set(bin, (bars.get(bin) ?? 0) + 1); }
  return { p50: at(0.5), p85: at(0.85), p95: at(0.95), walks, inTime: limit === null ? null : ends.filter((one) => one <= limit + 1e-9).length / walks,
    histogram: Array.from({ length: Math.max(...bars.keys()) + 1 }, (_, bin) => ({ name: `Day ${low + bin * size}`, value: (bars.get(bin) ?? 0) / walks })) };
}

// --------------------------------------------------------------------- BOM

export interface Risk { line: BomLine; severity: 'fail' | 'warn'; text: string }
const GONE = /\b(eol|end[ -]of[ -]life|obsolete|discontinued|last[ -]time[ -]buy)\b/i, LEAVING = /\b(nrnd|not recommended)\b/i;
/** What can stop an order. A column that the file does not have says nothing, so it raises nothing. */
export function bomRisks(lines: readonly BomLine[], columns: readonly string[], boards: number): Risk[] {
  const has = (name: string) => columns.includes(name);
  return lines.flatMap((line) => {
    const found: Risk[] = [], add = (severity: Risk['severity'], text: string) => found.push({ line, severity, text });
    const needed = line.quantity * boards, moq = Number(line.moq.replace(/[^\d.]/g, ''));
    if (GONE.test(line.lifecycle)) add('fail', `No longer made (${line.lifecycle})`); else if (LEAVING.test(line.lifecycle)) add('warn', `Not for new designs (${line.lifecycle})`);
    if (has('mpn') && !line.mpn) add('warn', 'No part number, so nobody can order it');
    if (has('alternates') && line.mpn && !line.alternates) add('warn', 'One source, no alternate');
    if (moq > needed) add('warn', `Smallest order is ${moq}, ${needed} needed`);
    if (/^[3-6]a?$/i.test(line.msl.trim().replace(/^msl\s*/i, ''))) add('warn', `MSL ${line.msl.trim().replace(/^msl\s*/i, '')}: bake after the floor life`);
    return found;
  }).sort((a, b) => Number(b.severity === 'fail') - Number(a.severity === 'fail'));
}
