// Topic threads: one topic followed across the Knowledge flow. Handoffs belong to the same thread when
// they share a topic, a URL, a source reference or a title, or when one became the other
// ("Became decision: <title>").
import type { Handoff, Stage } from './knowledgeFlow';

export interface Thread { id: string; title: string; steps: Handoff[]; stages: Stage[]; open: number; startedAt: string; lastAt: string }

const norm = (value: string) => value.toLowerCase().replace(/^(review|explore|research):\s*/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const urlKey = (url: string) => { try { const parsed = new URL(url); parsed.hash = ''; return parsed.href.replace(/\/$/, ''); } catch { return url; } };

export function topicThreads(handoffs: Handoff[]): Thread[] {
  const parent = handoffs.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  const join = (a: number, b: number) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[rb] = ra; };
  const seen = new Map<string, number>();
  const link = (key: string | undefined, index: number) => {
    if (!key) return;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, index); else join(first, index);
  };
  handoffs.forEach((handoff, index) => {
    link(handoff.topic && `topic:${norm(handoff.topic)}`, index);
    link(handoff.url && `url:${urlKey(handoff.url)}`, index);
    const ref = handoff.ref?.replace(/^decision-review:/, 'decision-journal:');
    link(ref && `ref:${ref}`, index);
    const title = norm(handoff.title);
    if (title.length >= 6) link(`title:${title}`, index);
  });
  // "Became decision: X" / "Added to research topic: X" link a handoff to what it turned into.
  handoffs.forEach((handoff, index) => {
    const became = handoff.outcome?.match(/^(?:Became [^:]+|Added to research topic|Worked on in [^:]+):\s*(.+)$/)?.[1];
    const key = became && `title:${norm(became)}`;
    if (key && seen.has(key)) join(index, seen.get(key)!);
  });
  const groups = new Map<number, Handoff[]>();
  handoffs.forEach((handoff, index) => { const root = find(index); groups.set(root, [...(groups.get(root) ?? []), handoff]); });
  return [...groups.values()].map((items) => {
    const steps = [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const stages: Stage[] = [];
    for (const step of steps) for (const stage of [step.from, step.to]) if (!stages.includes(stage)) stages.push(stage);
    const topic = steps.find((step) => step.topic)?.topic;
    return { id: steps[0].id, title: topic || steps[0].title, steps, stages, open: steps.filter((step) => step.status === 'waiting' || step.status === 'taken').length,
      startedAt: steps[0].createdAt, lastAt: steps.reduce((latest, step) => (step.updatedAt > latest ? step.updatedAt : latest), steps[0].updatedAt) };
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Calibration of reviewed decisions: did outcomes hold as often as you were sure they would? */
export interface Calibration { reviewed: number; hitRate: number; meanConfidence: number; brier: number; buckets: { label: string; count: number; confidence: number; rate: number }[] }
const HELD: Record<string, number> = { yes: 1, partly: 0.5, no: 0 };
export function calibration(decisions: { values: Record<string, string> }[]): Calibration | null {
  const rows = decisions.map((decision) => ({ held: HELD[decision.values.held ?? ''], confidence: Number(decision.values.confidence) }))
    .filter((row) => row.held !== undefined && decisionsHasConfidence(row.confidence));
  if (!rows.length) return null;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const ranges: [string, number, number][] = [['50% or less', 0, 50], ['51–70%', 51, 70], ['71–85%', 71, 85], ['86–100%', 86, 100]];
  return {
    reviewed: rows.length, hitRate: mean(rows.map((row) => row.held)), meanConfidence: mean(rows.map((row) => row.confidence / 100)),
    brier: mean(rows.map((row) => (row.confidence / 100 - row.held) ** 2)),
    buckets: ranges.map(([label, low, high]) => {
      const inside = rows.filter((row) => row.confidence >= low && row.confidence <= high);
      return { label, count: inside.length, confidence: inside.length ? mean(inside.map((row) => row.confidence / 100)) : 0, rate: inside.length ? mean(inside.map((row) => row.held)) : 0 };
    }).filter((bucket) => bucket.count > 0),
  };
}
const decisionsHasConfidence = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;
