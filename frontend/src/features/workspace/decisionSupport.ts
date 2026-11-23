// Decision Support helpers: how much process a decision deserves, assumption tripwires, evidence from
// claims, matrix sensitivity, the outside view from your own past decisions, scenarios, the decision
// memo, calibration by category, and the analysis decision log of a research project.
import type { LifeRecord } from './lifeStore';
import { matrixTotals, type DecisionMatrix } from './decisionMatrix';
import { calibration, type Calibration } from './flowThreads';

const json = <T,>(value: string | undefined, fallback: T): T => { if (!value) return fallback; try { const parsed = JSON.parse(value) as T; return parsed ?? fallback; } catch { return fallback; } };
const today = () => new Date().toISOString().slice(0, 10);

export const DECISION_CATEGORIES = ['Personal', 'Career', 'Research', 'Technical', 'Financial', 'Health', 'Problem', 'Other'];

// ── Triage ─────────────────────────────────────────────────────────────────
export const REVERSIBILITY = ['Easy to undo', 'Costly to undo', 'Irreversible'] as const;
export const STAKES = ['Low', 'Medium', 'High'] as const;
export type Depth = 'quick' | 'standard' | 'full';
export function decisionDepth(reversibility: string | undefined, stakes: string | undefined): Depth | undefined {
  const r = REVERSIBILITY.indexOf(reversibility as typeof REVERSIBILITY[number]);
  const s = STAKES.indexOf(stakes as typeof STAKES[number]);
  if (r < 0 || s < 0) return undefined;
  if (r + s <= 1) return 'quick';
  if ((r === 2 && s >= 1) || (r >= 1 && s === 2)) return 'full';
  return 'standard';
}
export const DEPTH_INFO: Record<Depth, { label: string; advice: string }> = {
  quick: { label: 'Quick call', advice: 'Easy to undo and little at stake: set a time box, pick, and move on. The matrix and pre-mortem are optional.' },
  standard: { label: 'Standard', advice: 'Write down the alternatives, your assumptions and a pre-mortem; the matrix helps if there are several options.' },
  full: { label: 'Full process', advice: 'Hard to undo and a lot at stake: before you commit, score the options in the matrix, write the pre-mortem and get a second opinion.' },
};
/** What a decision still lacks for its depth; for "full" these must be done before it counts as ready. */
export function depthGaps(record: LifeRecord, matrix: DecisionMatrix | null): string[] {
  const depth = decisionDepth(record.values.reversibility, record.values.stakes);
  if (depth !== 'full') return [];
  const gaps: string[] = [];
  if (!record.values.premortem?.trim()) gaps.push('Write the pre-mortem');
  const scored = matrix ? matrix.options.filter((option) => Object.values(matrix.scores[option] ?? {}).some((score) => score > 0)).length : 0;
  if (scored < 2) gaps.push('Score at least two options in the matrix');
  if (!consultations(record).some((item) => item.input.trim())) gaps.push('Record a second opinion');
  return gaps;
}

// ── Bias checklist ─────────────────────────────────────────────────────────
export const BIASES = [
  { id: 'sunk-cost', label: 'Sunk cost', question: 'Would I choose this if I were starting fresh today, ignoring what is already spent?' },
  { id: 'status-quo', label: 'Status quo', question: 'Would I pick the current state if it were just one of the options?' },
  { id: 'anchoring', label: 'Anchoring', question: 'Is a first number, offer or option setting my expectations?' },
  { id: 'framing', label: 'Narrow framing', question: 'Have I considered doing both, neither, waiting, or a smaller test?' },
  { id: 'confirmation', label: 'Confirmation', question: 'Have I looked for the strongest evidence against my preferred option?' },
] as const;
export const checkedBiases = (record: LifeRecord) => new Set((record.values.biases ?? '').split(',').filter(Boolean));

// ── Tripwires ──────────────────────────────────────────────────────────────
export type TripwireKind = 'date' | 'claim' | 'feed' | 'manual';
export interface Tripwire { id: string; text: string; kind: TripwireKind; due?: string; claimId?: string; keyword?: string; state: 'watching' | 'tripped' | 'cleared'; trippedAt?: string; reason?: string }
export const TRIPWIRE_KIND: Record<TripwireKind, string> = { date: 'Check on a date', claim: 'A claim changes', feed: 'A feed item mentions', manual: 'I’ll check myself' };
export const parseTripwires = (record: LifeRecord): Tripwire[] => json<Tripwire[]>(record.values.tripwires, []).filter((item) => item && item.id && item.text);

/** Trips watching tripwires whose condition is met: date reached, claim contested or refuted (or its source flagged), feed item mentioning the keyword. */
export function evaluateTripwires(record: LifeRecord, context: { claims: LifeRecord[]; sources: LifeRecord[]; feeds: LifeRecord[]; today?: string }): { tripwires: Tripwire[]; changed: boolean } {
  const day = context.today ?? today();
  const since = record.values.decidedAt ?? '';
  let changed = false;
  const tripwires = parseTripwires(record).map((wire) => {
    if (wire.state !== 'watching') return wire;
    let reason: string | undefined;
    if (wire.kind === 'date' && wire.due && wire.due <= day) reason = `Check date ${wire.due} reached.`;
    if (wire.kind === 'claim' && wire.claimId) {
      const claim = context.claims.find((item) => item.id === wire.claimId);
      if (!claim) reason = 'The linked claim was deleted.';
      else if (['Contested', 'Refuted', 'Retracted'].includes(claim.status)) reason = `Claim is now ${claim.status.toLowerCase()}: ${claim.title.slice(0, 100)}`;
      else {
        const ids = (claim.values.sourceIds ?? '').split(/[,\n]/).map((id) => id.trim().toLowerCase()).filter(Boolean);
        const flagged = context.sources.find((source) => (ids.includes(source.id.toLowerCase()) || (source.values.citationKey && ids.includes(source.values.citationKey.toLowerCase()))) && source.values.integrity && source.values.integrity !== 'None');
        if (flagged) reason = `A source behind the claim is flagged: ${flagged.title.slice(0, 80)} (${flagged.values.integrity}).`;
      }
    }
    if (wire.kind === 'feed' && wire.keyword?.trim()) {
      const keyword = wire.keyword.trim().toLowerCase();
      const hit = context.feeds.find((item) => (item.values.publishedAt ?? '') >= since && `${item.title} ${item.values.summary ?? ''}`.toLowerCase().includes(keyword));
      if (hit) reason = `Feed item: ${hit.title.slice(0, 120)}`;
    }
    if (!reason) return wire;
    changed = true;
    return { ...wire, state: 'tripped' as const, trippedAt: day, reason };
  });
  return { tripwires, changed };
}
export const hasTripped = (record: LifeRecord) => parseTripwires(record).some((wire) => wire.state === 'tripped');

// ── Evidence from claims ───────────────────────────────────────────────────
export const claimIdsOf = (record: LifeRecord) => (record.values.claimIds ?? '').split(',').map((id) => id.trim()).filter(Boolean);
export interface DecisionAlert { claim?: LifeRecord; detail: string }
export function decisionEvidenceAlerts(record: LifeRecord, claims: LifeRecord[], sources: LifeRecord[]): DecisionAlert[] {
  const alerts: DecisionAlert[] = [];
  for (const id of claimIdsOf(record)) {
    const claim = claims.find((item) => item.id === id);
    if (!claim) { alerts.push({ detail: 'A linked claim was deleted.' }); continue; }
    if (['Contested', 'Refuted', 'Retracted'].includes(claim.status)) alerts.push({ claim, detail: `now ${claim.status.toLowerCase()}` });
    const refs = (claim.values.sourceIds ?? '').split(/[,\n]/).map((ref) => ref.trim().toLowerCase()).filter(Boolean);
    for (const source of sources.filter((item) => refs.includes(item.id.toLowerCase()) || (item.values.citationKey && refs.includes(item.values.citationKey.toLowerCase())))) {
      if (source.values.integrity && source.values.integrity !== 'None') alerts.push({ claim, detail: `source “${source.title.slice(0, 70)}”: ${source.values.integrity}` });
      else if (source.values.linkStatus === 'dead') alerts.push({ claim, detail: `source “${source.title.slice(0, 70)}” is offline` });
    }
  }
  return alerts;
}

// ── Matrix sensitivity ─────────────────────────────────────────────────────
export interface Sensitivity { leader: string; runnerUp?: string; margin: number; weightFlips: { criterion: string; from: number; to: number; winner: string }[]; scoreFlips: { option: string; criterion: string; from: number; to: number; winner: string }[]; dominant?: string; robust: boolean }
const leaderOf = (matrix: DecisionMatrix) => { const totals = matrixTotals(matrix).sort((a, b) => b.score - a.score); return totals[0] && totals[0].score > 0 && totals[0].score !== totals[1]?.score ? totals[0].option : undefined; };
/** How close the winner is and the smallest single weight (0–5) or score (0–5) change that changes it. */
export function matrixSensitivity(matrix: DecisionMatrix): Sensitivity | null {
  const totals = matrixTotals(matrix).sort((a, b) => b.score - a.score);
  const leader = leaderOf(matrix);
  if (!leader) return null;
  const weightFlips: Sensitivity['weightFlips'] = [];
  for (const criterion of matrix.criteria) {
    let best: Sensitivity['weightFlips'][number] | undefined;
    for (let weight = 0; weight <= 5; weight += 1) {
      if (weight === criterion.weight) continue;
      const winner = leaderOf({ ...matrix, criteria: matrix.criteria.map((item) => (item === criterion ? { ...item, weight } : item)) });
      if (winner && winner !== leader && (!best || Math.abs(weight - criterion.weight) < Math.abs(best.to - best.from))) best = { criterion: criterion.name, from: criterion.weight, to: weight, winner };
    }
    if (best) weightFlips.push(best);
  }
  const scoreFlips: Sensitivity['scoreFlips'] = [];
  for (const option of matrix.options) for (const criterion of matrix.criteria) {
    const from = matrix.scores[option]?.[criterion.name] ?? 0;
    let best: Sensitivity['scoreFlips'][number] | undefined;
    for (let score = 0; score <= 5; score += 1) {
      if (score === from) continue;
      const winner = leaderOf({ ...matrix, scores: { ...matrix.scores, [option]: { ...matrix.scores[option], [criterion.name]: score } } });
      if (winner && winner !== leader && (!best || Math.abs(score - from) < Math.abs(best.to - best.from))) best = { option, criterion: criterion.name, from, to: score, winner };
    }
    if (best && Math.abs(best.to - best.from) === 1) scoreFlips.push(best);
  }
  weightFlips.sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from));
  // A criterion dominates when dropping it alone changes the winner and the others are roughly level.
  const dominant = matrix.criteria.length > 1 ? matrix.criteria.find((criterion) => { const winner = leaderOf({ ...matrix, criteria: matrix.criteria.map((item) => (item === criterion ? { ...item, weight: 0 } : item)) }); return winner !== undefined && winner !== leader; })?.name : undefined;
  return { leader, runnerUp: totals[1]?.option, margin: totals[0].score - (totals[1]?.score ?? 0), weightFlips, scoreFlips: scoreFlips.slice(0, 6), dominant,
    robust: !weightFlips.some((flip) => Math.abs(flip.to - flip.from) <= 1) && !scoreFlips.length };
}

// ── Outside view ───────────────────────────────────────────────────────────
const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3));
const HELD_VALUE: Record<string, number> = { yes: 1, partly: 0.5, no: 0 };
export interface OutsideView { similar: LifeRecord[]; heldRate?: number; reviewed: number; lessons: { decision: LifeRecord; lesson: string }[] }
export function outsideView(record: LifeRecord, all: LifeRecord[]): OutsideView {
  const mine = words(`${record.title} ${record.values.choice ?? ''}`);
  const similar = all.filter((other) => other.id !== record.id && other.status !== 'Archived').map((other) => {
    const shared = [...words(`${other.title} ${other.values.choice ?? ''}`)].filter((word) => mine.has(word)).length;
    const tags = other.tags.filter((tag) => record.tags.includes(tag)).length;
    return { other, score: shared + tags * 2 + (other.category === record.category && record.category !== 'Personal' ? 1.5 : 0) };
  }).filter((item) => item.score >= 2).sort((a, b) => b.score - a.score).slice(0, 8).map((item) => item.other);
  const reviewed = similar.filter((item) => item.values.held in HELD_VALUE);
  return {
    similar, reviewed: reviewed.length,
    heldRate: reviewed.length ? reviewed.reduce((sum, item) => sum + HELD_VALUE[item.values.held], 0) / reviewed.length : undefined,
    lessons: similar.filter((item) => item.values.lessons?.trim()).slice(0, 4).map((decision) => ({ decision, lesson: decision.values.lessons.trim() })),
  };
}

// ── Scenarios ──────────────────────────────────────────────────────────────
export interface Scenario { option: string; best: string; likely: string; worst: string; pBest: number; pLikely: number; pWorst: number }
export const parseScenarios = (record: LifeRecord): Scenario[] => json<Scenario[]>(record.values.scenarios, []).filter((item) => item && item.option);
export const scenarioProblem = (scenario: Scenario) => {
  const sum = (scenario.pBest || 0) + (scenario.pLikely || 0) + (scenario.pWorst || 0);
  return sum && sum !== 100 ? `Probabilities add up to ${sum}%, not 100%.` : !scenario.worst.trim() ? 'Write down the worst case.' : undefined;
};

// ── Consulting ─────────────────────────────────────────────────────────────
export interface Consultation { id: string; who: string; input: string; at: string }
export const consultations = (record: LifeRecord): Consultation[] => json<Consultation[]>(record.values.consulted, []).filter((item) => item && item.who);

export function decisionMemo(record: LifeRecord): string {
  const values = record.values;
  const depth = decisionDepth(values.reversibility, values.stakes);
  const tripwires = parseTripwires(record);
  const scenarios = parseScenarios(record);
  const asked = consultations(record);
  const section = (title: string, body: string | undefined) => (body?.trim() ? [`## ${title}`, '', body.trim(), ''] : []);
  return [
    `# Decision: ${record.title}`, '',
    `Status: ${record.status}${values.decidedAt ? ` · decided ${values.decidedAt.slice(0, 10)}` : ''}${values.confidence ? ` · ${values.confidence}% confident` : ''}${depth ? ` · ${values.reversibility?.toLowerCase()}, ${values.stakes?.toLowerCase()} stakes` : ''}`, '',
    ...section('Context', values.evidence), ...section('Options considered', [values.choice, ...(values.alternatives ?? '').split('\n')].filter((item) => item?.trim()).map((item) => `- ${item!.trim()}`).join('\n')),
    ...section('Decision', values.choice), ...section('Why', [values.assumptions && `Assumptions: ${values.assumptions}`, values.expectedOutcome && `Expected outcome: ${values.expectedOutcome}`].filter(Boolean).join('\n\n')),
    ...section('Scenarios', scenarios.map((item) => `- **${item.option}**: best ${item.best || '–'} (${item.pBest || '?'}%), likely ${item.likely || '–'} (${item.pLikely || '?'}%), worst ${item.worst || '–'} (${item.pWorst || '?'}%)`).join('\n')),
    ...section('Risks (pre-mortem)', values.premortem), ...section('People affected', values.stakeholders),
    ...section('Consulted', asked.map((item) => `- ${item.who}: ${item.input || '_no input recorded_'}`).join('\n')),
    ...section('What would change this decision', tripwires.map((wire) => `- ${wire.text}${wire.state === 'tripped' ? ` (tripped: ${wire.reason})` : ''}`).join('\n')),
    ...section('Review', [record.date && `Review on ${record.date}.`, values.actualOutcome && `Outcome: ${values.actualOutcome}`, values.lessons && `Lessons: ${values.lessons}`].filter(Boolean).join(' ')),
  ].join('\n').trim();
}

// ── Calibration by category ────────────────────────────────────────────────
export function calibrationByCategory(records: LifeRecord[]): { category: string; result: Calibration }[] {
  const groups = new Map<string, LifeRecord[]>();
  for (const record of records) groups.set(record.category || 'Other', [...(groups.get(record.category || 'Other') ?? []), record]);
  return [...groups].map(([category, items]) => ({ category, result: calibration(items) })).filter((item): item is { category: string; result: Calibration } => Boolean(item.result && item.result.reviewed >= 2))
    .sort((a, b) => b.result.reviewed - a.result.reviewed);
}

// ── Analysis decision log ──────────────────────────────────────────────────
export const ANALYSIS_KINDS = ['Exclusion', 'Statistical test or model', 'Outlier handling', 'Missing data', 'Data transformation', 'Variable coding', 'Sample size or stopping', 'Protocol deviation', 'Venue or journal', 'Other'] as const;
export const PREREGISTRATION = ['As preregistered', 'Deviation from preregistration', 'Not covered by the preregistration', 'Not preregistered'] as const;
export function analysisLogMarkdown(project: string, entries: LifeRecord[]): string {
  const sorted = [...entries].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const deviations = sorted.filter((entry) => entry.values.preregistration === 'Deviation from preregistration');
  const line = (entry: LifeRecord) => `- **${entry.category}** (${entry.date ?? 'undated'}): ${entry.title}. ${entry.values.reason?.trim() ? `Reason: ${entry.values.reason.trim()}` : ''}${entry.values.alternatives?.trim() ? ` Alternatives considered: ${entry.values.alternatives.trim()}.` : ''}${entry.values.impact?.trim() ? ` Effect on results: ${entry.values.impact.trim()}.` : ''}`.trim();
  return [
    `# Analysis decisions: ${project}`, '',
    '## Deviations from the protocol', '', ...(deviations.length ? deviations.map(line) : ['None recorded.']), '',
    '## Researcher choices', '', ...(sorted.length ? sorted.filter((entry) => !deviations.includes(entry)).map(line) : ['None recorded.']), '',
    `_${sorted.length} decisions logged as they were made._`,
  ].join('\n');
}
