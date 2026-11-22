// Numbers for the Knowledge flow overview and the Maintenance checks on the flow.
import { DAY_MS, FLOW, STAGES, isStale, type Handoff, type Stage } from './knowledgeFlow';
import type { LifeRecord } from './lifeStore';

export interface StageNumbers { waiting: number; active: number; movedOut: number }

/** Per stage: waiting incoming, taken but unfinished, and handed on in the last `days` days. */
export function stageNumbers(handoffs: Handoff[], now = new Date(), days = 7): Record<Stage, StageNumbers> {
  const since = now.getTime() - days * DAY_MS;
  const result = Object.fromEntries(STAGES.map((stage) => [stage, { waiting: 0, active: 0, movedOut: 0 }])) as Record<Stage, StageNumbers>;
  for (const handoff of handoffs) {
    if (handoff.status === 'waiting') result[handoff.to].waiting += 1;
    if (handoff.status === 'taken') result[handoff.to].active += 1;
    if (Date.parse(handoff.createdAt) >= since) result[handoff.from].movedOut += 1;
  }
  return result;
}

/** Handoffs created along each arrow in the last `days` days (arrows of the diagram only). */
export function edgeTraffic(handoffs: Handoff[], now = new Date(), days = 7): Map<string, number> {
  const since = now.getTime() - days * DAY_MS;
  const traffic = new Map<string, number>();
  for (const stage of STAGES) for (const to of FLOW[stage]) traffic.set(`${stage}>${to}`, 0);
  for (const handoff of handoffs) {
    const key = `${handoff.from}>${handoff.to}`;
    if (traffic.has(key) && Date.parse(handoff.createdAt) >= since) traffic.set(key, traffic.get(key)! + 1);
  }
  return traffic;
}

export const stuckHandoffs = (handoffs: Handoff[], now = new Date()) => handoffs.filter((handoff) => isStale(handoff, now));

export interface DeadEnd { kind: 'decision' | 'artifact'; title: string; view: string; ageDays: number; hint: string }

/**
 * Work that stopped where the flow expects it to continue: decisions with no follow-up in Creation, and
 * finished manuscripts that were never externalized or practiced. Hints, not errors.
 */
export function deadEnds({ decisions, manuscripts, handoffs, now = new Date(), days = 30 }: { decisions: LifeRecord[]; manuscripts: LifeRecord[]; handoffs: Handoff[]; now?: Date; days?: number }): DeadEnd[] {
  const handedOn = new Set(handoffs.map((handoff) => handoff.ref).filter(Boolean));
  const age = (record: LifeRecord) => {
    const stamp = record.log.map((entry) => entry.date).filter(Boolean).sort().pop() ?? record.date ?? record.values.decidedAt ?? '';
    const time = Date.parse(stamp.length === 10 ? `${stamp}T00:00:00` : stamp);
    return Number.isFinite(time) ? Math.floor((now.getTime() - time) / DAY_MS) : null;
  };
  const result: DeadEnd[] = [];
  for (const decision of decisions) {
    const days_ = age(decision);
    if (decision.status === 'Archived' || !decision.values.choice || handedOn.has(`decision-journal:${decision.id}`) || days_ === null || days_ < days) continue;
    result.push({ kind: 'decision', title: decision.title, view: 'decision-journal', ageDays: days_, hint: 'Decided, but nothing was made from it. “Make it” hands it to Creation.' });
  }
  for (const manuscript of manuscripts) {
    const days_ = age(manuscript);
    if (!['Published', 'Ready'].includes(manuscript.status) || handedOn.has(`writing-manuscripts:${manuscript.id}`) || days_ === null || days_ < days) continue;
    result.push({ kind: 'artifact', title: manuscript.title, view: 'writing-manuscripts', ageDays: days_, hint: 'Finished, but never encoded or practiced. Hand it to Externalization or Internalization.' });
  }
  return result.sort((a, b) => b.ageDays - a.ageDays);
}
