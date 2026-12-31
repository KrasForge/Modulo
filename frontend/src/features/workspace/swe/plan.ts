import { criticalChain, criticalPath, expected, level, smooth, type Link, type Placement } from './schedule';
import { estimate, leafIds } from './structure';
import type { SweChoice } from './useSwe';
import type { Board, Snapshot, SwePackage } from './sweApi';

export type Mode = 'cpm' | 'smooth' | 'level' | 'chain';

/** Links between the leaves that are on screen. */
export function linksOf(board: Pick<Board, 'packages' | 'links'>, leaves: readonly SwePackage[]): Link[] {
  const shown = new Set(leaves.map((one) => one.package_id));
  return board.links.flatMap((link) => leafIds(board.packages, link.predecessor_id).flatMap((from) => leafIds(board.packages, link.successor_id).map((to) => ({ from, to, type: link.relation_type, lag: link.lag_minutes }))))
    .filter((link) => shown.has(link.from) && shown.has(link.to) && link.from !== link.to);
}

export const workOf = (leaves: readonly SwePackage[]) => leaves.map((one) => ({ id: one.package_id, duration: one.milestone ? 0 : expected(estimate(one)), resource: one.resource, estimate: estimate(one) }));

export function schedule(board: Pick<Board, 'packages' | 'links'>, leaves: readonly SwePackage[], choice: Pick<SweChoice, 'slots'>, mode: Mode) {
  const work = workOf(leaves), links = linksOf(board, leaves), capacity = { human: 1, agent: choice.slots };
  const network = criticalPath(work, links);
  const chain = criticalChain(work, links, capacity);
  const plain: Placement = { start: new Map([...network.times].map(([id, time]) => [id, time.es])), finish: network.finish };
  const placement = network.cyclic.length ? plain : mode === 'level' ? level(work, links, capacity)! : mode === 'smooth' ? smooth(work, links)! : mode === 'chain' && chain ? { start: chain.start, finish: chain.length } : plain;
  const duration = (id: string) => { const one = work.find((each) => each.id === id)!; return mode === 'chain' && one.duration > 0 ? one.estimate.likely : one.duration; };
  return { work, links, network, chain, placement, duration };
}

/** What a baseline keeps: the dates as planned today, and the chain with its buffer for the fever chart. */
export function snapshot(plan: ReturnType<typeof schedule>, choice: Pick<SweChoice, 'start' | 'minutesPerDay'>): Snapshot {
  return {
    start: choice.start, minutesPerDay: choice.minutesPerDay, finish: plan.placement.finish,
    packages: Object.fromEntries(plan.work.map((one) => [one.id, { es: plan.placement.start.get(one.id)!, ef: plan.placement.start.get(one.id)! + plan.duration(one.id) }])),
    chain: (plan.chain?.chain ?? []).map((id) => { const one = plan.work.find((each) => each.id === id)!; return { id, duration: one.duration ? one.estimate.likely : 0 }; }), projectBuffer: plan.chain?.projectBuffer ?? 0,
  };
}

export const time = (minutes: number) => { const whole = Math.round(minutes); return Math.abs(whole) < 60 ? `${whole} min` : `${(whole / 60).toFixed(whole % 60 ? 1 : 0)} h`; };
export const span = (hours: number) => (hours < 1 ? `${Math.round(hours * 60)} min` : hours < 48 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(1)} days`);
