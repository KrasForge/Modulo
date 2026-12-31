/**
 * Schedule of work packages: critical path with all four kinds of link, PERT, critical chain with buffers, and levelling.
 * Pure functions in minutes of work. A cycle is an answer, never a loop.
 */
export type Relation = 'FS' | 'SS' | 'FF' | 'SF';
export interface Activity { id: string; duration: number }
export interface Link { from: string; to: string; type: Relation; lag: number }
export interface Times { es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean; duration: number }
export interface Network { cyclic: string[]; finish: number; times: Map<string, Times>; order: string[] }

export interface Estimate { optimistic: number; likely: number; pessimistic: number }
export const expected = ({ optimistic, likely, pessimistic }: Estimate) => (optimistic + 4 * likely + pessimistic) / 6;
export const variance = ({ optimistic, pessimistic }: Estimate) => ((pessimistic - optimistic) / 6) ** 2;

/** Kahn's algorithm. What is left over lies on a cycle or behind one. */
export function topological(ids: readonly string[], links: readonly Pick<Link, 'from' | 'to'>[]): { order: string[]; cyclic: string[] } {
  const waiting = new Map(ids.map((id) => [id, 0]));
  const next = new Map<string, string[]>();
  for (const { from, to } of links) {
    if (!waiting.has(from) || !waiting.has(to)) continue;
    waiting.set(to, waiting.get(to)! + 1);
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const order = ids.filter((id) => waiting.get(id) === 0);
  for (let i = 0; i < order.length; i += 1) {
    for (const to of next.get(order[i]) ?? []) {
      waiting.set(to, waiting.get(to)! - 1);
      if (waiting.get(to) === 0) order.push(to);
    }
  }
  const done = new Set(order);
  return { order, cyclic: ids.filter((id) => !done.has(id)) };
}

/** The earliest start that one link allows, from the start and finish of its predecessor. */
const allows = (link: Link, start: number, finish: number, duration: number): number =>
  (link.type === 'FS' ? finish : link.type === 'SS' ? start : link.type === 'FF' ? finish - duration : start - duration) + link.lag;

function group(links: readonly Link[], key: 'from' | 'to'): Map<string, Link[]> {
  const found = new Map<string, Link[]>();
  for (const link of links) found.set(link[key], [...(found.get(link[key]) ?? []), link]);
  return found;
}

export function criticalPath(activities: readonly Activity[], all: readonly Link[]): Network {
  const duration = new Map(activities.map((one) => [one.id, one.duration]));
  const links = all.filter((link) => duration.has(link.from) && duration.has(link.to));
  const { order, cyclic } = topological(activities.map((one) => one.id), links);
  const times = new Map<string, Times>();
  if (cyclic.length) return { cyclic, finish: 0, times, order };
  const into = group(links, 'to'), out = group(links, 'from');
  const es = new Map<string, number>(), lf = new Map<string, number>();
  for (const id of order) {
    const d = duration.get(id)!;
    es.set(id, Math.max(0, ...(into.get(id) ?? []).map((link) => allows(link, es.get(link.from)!, es.get(link.from)! + duration.get(link.from)!, d))));
  }
  const finish = Math.max(0, ...order.map((id) => es.get(id)! + duration.get(id)!));
  for (const id of [...order].reverse()) {
    const d = duration.get(id)!;
    lf.set(id, Math.min(finish, ...(out.get(id) ?? []).map((link) => {
      const end = lf.get(link.to)!, start = end - duration.get(link.to)!;
      return (link.type === 'FS' ? start : link.type === 'SS' ? start + d : link.type === 'FF' ? end : end + d) - link.lag;
    })));
  }
  for (const id of order) {
    const d = duration.get(id)!, start = es.get(id)!, end = start + d, late = lf.get(id)!;
    const free = Math.min(finish - end, ...(out.get(id) ?? []).map((link) => {
      const nextStart = es.get(link.to)!, nextEnd = nextStart + duration.get(link.to)!;
      return (link.type === 'FS' ? nextStart - end : link.type === 'SS' ? nextStart - start : link.type === 'FF' ? nextEnd - end : nextEnd - start) - link.lag;
    }));
    const totalFloat = late - d - start;
    times.set(id, { es: start, ef: end, ls: late - d, lf: late, totalFloat, freeFloat: Math.max(0, free), critical: Math.abs(totalFloat) < 1e-6, duration: d });
  }
  return { cyclic, finish, times, order };
}

// ---------------------------------------------------------------- resources

export type Resource = 'human' | 'agent';
export interface Work extends Activity { resource: Resource }
export type Capacity = Record<Resource, number>;
export interface Placement { start: Map<string, number>; finish: number }

const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));

/** The most that is in use at once between two moments. */
function peak(placed: readonly { start: number; end: number }[], from: number, to: number): number {
  const inside = placed.filter((one) => overlap(one.start, one.end, from, to) > 0);
  return Math.max(0, ...inside.map((one) => Math.max(one.start, from)).map((at) => inside.filter((one) => one.start <= at && one.end > at).length));
}

function place(work: readonly Work[], links: readonly Link[], network: Network, priority: (id: string) => number,
  choose: (one: Work, earliest: number, busy: { start: number; end: number }[]) => number): Placement {
  const byId = new Map(work.map((one) => [one.id, one]));
  const into = group(links.filter((link) => byId.has(link.from) && byId.has(link.to)), 'to');
  const start = new Map<string, number>();
  const busy: Record<Resource, { start: number; end: number }[]> = { human: [], agent: [] };
  const open = new Set(network.order);
  while (open.size) {
    // Of everything whose predecessors have a place, the most urgent one is next.
    const id = [...open].filter((one) => (into.get(one) ?? []).every((link) => !open.has(link.from))).sort((a, b) => priority(a) - priority(b) || network.order.indexOf(a) - network.order.indexOf(b))[0];
    const one = byId.get(id)!;
    const earliest = Math.max(0, ...(into.get(id) ?? []).map((link) => allows(link, start.get(link.from)!, start.get(link.from)! + byId.get(link.from)!.duration, one.duration)));
    const at = choose(one, earliest, busy[one.resource]);
    start.set(id, at);
    if (one.duration > 0) busy[one.resource].push({ start: at, end: at + one.duration });
    open.delete(id);
  }
  return { start, finish: Math.max(0, ...work.map((one) => start.get(one.id)! + one.duration)) };
}

/** Moves work later until nobody has more than they can do. The end may move. */
export function level(work: readonly Work[], links: readonly Link[], capacity: Capacity): Placement | null {
  const network = criticalPath(work, links);
  if (network.cyclic.length) return null;
  return place(work, links, network, (id) => network.times.get(id)!.ls, (one, earliest, busy) =>
    [earliest, ...busy.map((other) => other.end).filter((end) => end > earliest)].sort((a, b) => a - b)
      .find((at) => peak(busy, at, at + one.duration) < Math.max(1, capacity[one.resource]))!);
}

/** Moves work only within its float, where it meets the least other work. The end stays. */
export function smooth(work: readonly Work[], links: readonly Link[]): Placement | null {
  const network = criticalPath(work, links);
  if (network.cyclic.length) return null;
  // The critical ones have no choice, so the others have to see them first.
  const fixed: Record<Resource, { id: string; start: number; end: number }[]> = { human: [], agent: [] };
  for (const one of work) {
    const time = network.times.get(one.id)!;
    if (time.critical) fixed[one.resource].push({ id: one.id, start: time.es, end: time.ef });
  }
  return place(work, links, network, (id) => network.order.indexOf(id), (one, earliest, busy) => {
    const { ls, critical } = network.times.get(one.id)!;
    if (critical) return earliest;
    const others = [...fixed[one.resource], ...busy.filter((other) => !fixed[one.resource].some((f) => f.start === other.start && f.end === other.end))];
    const candidates = [earliest, ls, ...others.flatMap((other) => [other.end, other.start - one.duration])].filter((at) => at >= earliest && at <= ls).sort((a, b) => a - b);
    const cost = (at: number) => others.reduce((sum, other) => sum + overlap(at, at + one.duration, other.start, other.end), 0);
    return candidates.reduce((best, at) => (cost(at) < cost(best) - 1e-6 ? at : best), candidates[0] ?? earliest);
  });
}

// ------------------------------------------------------------ critical chain

export interface ChainWork extends Work { estimate: Estimate }
export interface FeedingBuffer { after: string; before: string; size: number }
export interface CriticalChain { start: Map<string, number>; chain: string[]; length: number; projectBuffer: number; feeding: FeedingBuffer[] }

/** What the most likely durations leave out: the mean lies above them, and nine in ten outcomes lie below p90. */
const buffer = (work: readonly ChainWork[]) =>
  work.reduce((sum, one) => sum + Math.max(0, expected(one.estimate) - one.estimate.likely), 0) + 1.2816 * Math.sqrt(work.reduce((sum, one) => sum + variance(one.estimate), 0));

/** Every package gets its most likely duration, and the reserve of all of them lies in buffers. */
export function criticalChain(packages: readonly ChainWork[], links: readonly Link[], capacity: Capacity): CriticalChain | null {
  const work = packages.map((one) => ({ ...one, duration: one.duration === 0 ? 0 : one.estimate.likely }));
  const placement = level(work, links, capacity);
  if (!placement || !work.length) return null;
  const byId = new Map(work.map((one) => [one.id, one]));
  const into = group(links.filter((link) => byId.has(link.from) && byId.has(link.to)), 'to');
  const at = (id: string) => placement.start.get(id)!, end = (id: string) => at(id) + byId.get(id)!.duration;
  /** What holds a package back: a link without slack, or somebody who was busy until then. */
  const before = (id: string, seen: ReadonlySet<string>): string | undefined => {
    const one = byId.get(id)!;
    const bound = (into.get(id) ?? []).filter((link) => !seen.has(link.from) && Math.abs(allows(link, at(link.from), end(link.from), one.duration) - at(id)) < 1e-6).map((link) => link.from);
    const busy = work.filter((other) => !seen.has(other.id) && other.resource === one.resource && other.duration > 0 && Math.abs(end(other.id) - at(id)) < 1e-6 && at(id) > 0).map((other) => other.id);
    return [...bound, ...busy].sort((a, b) => end(b) - end(a))[0];
  };
  const walk = (from: string, stop: ReadonlySet<string>) => {
    const seen = new Set(stop), found: string[] = [];
    for (let id: string | undefined = from; id; id = before(id, seen)) { seen.add(id); found.unshift(id); }
    return found;
  };
  const chain = walk(work.reduce((last, one) => (end(one.id) > end(last.id) ? one : last)).id, new Set());
  const inChain = new Set(chain);
  const feeding = chain.flatMap((id) => (into.get(id) ?? []).filter((link) => !inChain.has(link.from)).map((link) => {
    const path = walk(link.from, inChain);
    return { after: link.from, before: id, size: buffer(path.map((one) => byId.get(one)!)) };
  }));
  return { start: placement.start, chain, length: placement.finish, projectBuffer: buffer(chain.map((id) => byId.get(id)!)), feeding };
}

export interface FeverPoint { at: number; done: number; consumed: number }
export type Zone = 'green' | 'amber' | 'red';
/** A buffer may be used up in step with the chain, with some reserve at the start. */
export const zone = ({ done, consumed }: Pick<FeverPoint, 'done' | 'consumed'>): Zone => (consumed > 0.3 + 0.6 * done ? 'red' : consumed > 0.1 + 0.6 * done ? 'amber' : 'green');

/**
 * The buffer that is used up at each merge and now: the work time since the start, minus the work of the chain that is done.
 * `minutesUntil` counts only work time.
 */
export function fever(plan: { chain: { id: string; duration: number }[]; projectBuffer: number }, mergedAt: ReadonlyMap<string, number>, minutesUntil: (at: number) => number, now: number): FeverPoint[] {
  const total = plan.chain.reduce((sum, one) => sum + one.duration, 0);
  if (total <= 0 || plan.projectBuffer <= 0) return [];
  const moments = [...new Set([...plan.chain.map((one) => mergedAt.get(one.id)).filter((at): at is number => at !== undefined && at <= now), now])].sort((a, b) => a - b);
  return moments.map((at) => {
    const done = plan.chain.reduce((sum, one) => sum + ((mergedAt.get(one.id) ?? Infinity) <= at ? one.duration : 0), 0);
    return { at, done: done / total, consumed: done >= total && at === now ? 0 : Math.max(0, (minutesUntil(at) - done) / plan.projectBuffer) };
  }).map((point, index, all) => (index === all.length - 1 && point.done >= 1 && index > 0 ? { ...point, consumed: all[index - 1].consumed } : point));
}

// ---------------------------------------------------------------- calendar

const DAY = 86_400_000;
const isWorkday = (date: Date) => date.getDay() !== 0 && date.getDay() !== 6;
export const dayStart = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

/** The day on which this much work has been done, from Monday to Friday. */
export function dateAfter(startIso: string, minutes: number, minutesPerDay: number): Date {
  const date = dayStart(startIso);
  while (!isWorkday(date)) date.setDate(date.getDate() + 1);
  // Work that ends with a day ends on that day, not on the next one.
  for (let left = Math.max(0, Math.ceil(minutes / minutesPerDay - 1e-9) - 1); left > 0; ) {
    date.setDate(date.getDate() + 1);
    if (isWorkday(date)) left -= 1;
  }
  return date;
}

/** Work time between the start and a moment. A day counts from 9 to 17 o'clock. */
export function workMinutes(startIso: string, at: number, minutesPerDay: number): number {
  let total = 0;
  for (const day = dayStart(startIso); day.getTime() < at; day.setDate(day.getDate() + 1)) {
    if (isWorkday(day)) total += minutesPerDay * Math.min(1, Math.max(0, (at - day.getTime() - 9 * DAY / 24) / (8 * DAY / 24)));
  }
  return total;
}
