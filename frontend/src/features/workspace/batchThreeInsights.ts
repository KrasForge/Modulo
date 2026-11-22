// Creation, Problem-Solving and Externalization helpers: claims in a draft with no source behind them,
// past work that resembles a new problem, a problem trail as a hypothesis log, and procedure updates
// suggested by how runs actually went.
import type { SopProcedure, SopRun } from './sops';

// ── Creation: unsupported claims in a draft ────────────────────────────────
export interface UnsupportedSentence { sentence: string; reason: string }
const CITATION = /\[@[^\]]+\]|\[\d+(?:[,–-]\s*\d+)*\]|\[\^[^\]]+\]|\([A-Z][\p{L}'-]+(?: et al\.)?(?:,| and [A-Z][\p{L}'-]+,)? (?:19|20)\d{2}[a-z]?\)|\]\(https?:\/\/|https?:\/\/\S+|\[\[[^\]]+\]\]/u;
const SIGNALS: [RegExp, string][] = [
  [/\b\d+(?:[.,]\d+)?\s?(?:%|percent|per cent)/i, 'a percentage'],
  [/\b(?:studies|research|evidence|data|surveys?|experiments?|trials?)\s+(?:show|shows|suggest|suggests|found|finds|indicate|indicates|confirm|confirms|prove|proves)\b/i, 'appeals to research'],
  [/\b(?:causes?|leads? to|results? in|increases?|decreases?|reduces?|doubles?|halves?)\b.*\b\d/i, 'a quantified effect'],
  [/\b(?:in|since|by) (?:1[89]|20)\d{2}\b/, 'a dated fact'],
  [/\b(?:most|majority|minority|half|twice|times more|times less)\b.*\b(?:people|users|studies|cases|countries|patients|participants)\b/i, 'a population claim'],
  [/\b(?:always|never|everyone|no one|all)\b.*\b(?:proven|known|shown)\b/i, 'an absolute claim'],
];

/** Sentences that state facts (numbers, studies, causes, dates) without a citation, link or footnote. */
export function unsupportedSentences(markdown: string): UnsupportedSentence[] {
  const body = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/^\s*(?:#{1,6}|>|[-*+]\s*$).*/gm, (line) => (/^\s*>/.test(line) ? ' ' : line.replace(/^#{1,6}\s*/, '')));
  const sentences = body.split(/(?<=[.!?])\s+(?=[A-Z“"(])|\n{2,}/).map((item) => item.replace(/\s+/g, ' ').trim()).filter((item) => item.length > 20);
  const result: UnsupportedSentence[] = [];
  for (const sentence of sentences) {
    if (CITATION.test(sentence)) continue;
    const hit = SIGNALS.find(([pattern]) => pattern.test(sentence));
    if (hit) result.push({ sentence: sentence.length > 240 ? `${sentence.slice(0, 239)}…` : sentence, reason: hit[1] });
  }
  return result;
}

// ── Problem-Solving: "Seen this before?" ───────────────────────────────────
const STOP = new Set('the a an and or of to in on for with is are was were be been it this that when after before from at by not no does do did my our your its into than then there their have has had cannot can can’t won’t wont dont don’t'.split(' '));
export const terms = (text: string) => new Set(text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter((word) => word.length > 2 && !STOP.has(word)));

export interface SimilarItem { kind: 'problem' | 'procedure' | 'decision'; id: string; title: string; detail: string; score: number; shared: string[]; route: string }
export type SimilarCandidate = Omit<SimilarItem, 'score' | 'shared'> & { text: string };
/** Past problems, procedures and decisions sharing the most distinctive words with a new symptom. */
export function similarWork(symptom: string, candidates: SimilarCandidate[], limit = 5): SimilarItem[] {
  const query = terms(symptom);
  if (query.size < 2) return [];
  return candidates.map(({ text, ...candidate }) => {
    const words = terms(text);
    const shared = [...query].filter((word) => words.has(word));
    return { ...candidate, shared, score: shared.length / Math.sqrt(query.size * Math.max(words.size, 1)) };
  }).filter((item) => item.shared.length >= 2 && item.score > 0.08).sort((a, b) => b.score - a.score).slice(0, limit);
}

// ── Problem-Solving: hypothesis log ────────────────────────────────────────
export interface ProblemStepLike { kind: string; summary: string; observation: string | null; next_action: string | null; passed: boolean | null; at_ms: number }
export type HypothesisResult = 'worked' | 'failed' | 'tried' | 'untested';
export interface Hypothesis { summary: string; steps: ProblemStepLike[]; result: HypothesisResult }

/** Each hypothesis with the attempts and checks that followed it, and how it turned out. */
export function hypothesisLog(trail: ProblemStepLike[]): Hypothesis[] {
  const groups: Hypothesis[] = [];
  for (const step of trail) {
    if (step.kind === 'hypothesis' || !groups.length) groups.push({ summary: step.kind === 'hypothesis' ? step.summary : 'Unstated hypothesis', steps: [], result: 'untested' });
    const group = groups[groups.length - 1];
    if (step.kind !== 'hypothesis') group.steps.push(step);
  }
  for (const group of groups) {
    const checks = group.steps.filter((step) => step.kind === 'verification');
    group.result = checks.some((step) => step.passed) ? 'worked' : checks.length ? 'failed' : group.steps.some((step) => step.kind === 'reported_attempt') ? 'tried' : 'untested';
  }
  return groups;
}

/** A playbook draft from the log: what worked as steps, what was ruled out as notes. */
export function playbookFromLog(symptom: string, log: Hypothesis[]): string {
  const worked = log.filter((item) => item.result === 'worked');
  const ruledOut = log.filter((item) => item.result === 'failed');
  const fixSteps = worked.flatMap((item) => item.steps.filter((step) => step.kind === 'proposal' || step.kind === 'reported_attempt').map((step) => step.summary));
  return [
    ...(fixSteps.length ? fixSteps : worked.map((item) => item.summary)).map((step, index) => `${index + 1}. ${step}`),
    ...worked.flatMap((item) => item.steps.filter((step) => step.kind === 'verification' && step.passed).map((step) => `${fixSteps.length + 1}. Verify: ${step.summary}`)).slice(0, 1),
    ...(ruledOut.length ? ['', `Ruled out for “${symptom.slice(0, 120)}”:`, ...ruledOut.map((item) => `- ${item.summary}`)] : []),
  ].join('\n');
}

// ── Externalization: procedures that update themselves ─────────────────────
export interface SopSuggestion { runId: string; kind: 'notes' | 'stopped'; title: string; detail: string; step?: string; at: string }
/** The latest finished run of a procedure, if it left notes or stopped part-way and you haven't reviewed it. */
export function sopSuggestions(procedure: SopProcedure, runs: SopRun[], reviewed: Set<string>): SopSuggestion[] {
  const latest = runs.filter((run) => run.procedureId === procedure.id && run.status !== 'Active' && run.finishedAt && !reviewed.has(run.id))
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
  if (!latest || (latest.finishedAt ?? '') < procedure.updatedAt) return [];
  const out: SopSuggestion[] = [];
  if (latest.notes.trim()) out.push({ runId: latest.id, kind: 'notes', title: 'The last run left notes', detail: latest.notes.trim().slice(0, 600), at: latest.finishedAt! });
  const stopped = latest.status === 'Cancelled' ? latest.steps.find((step) => !step.done) : undefined;
  if (stopped) out.push({ runId: latest.id, kind: 'stopped', title: `The last run stopped at “${stopped.title}”`, detail: 'Clarify or split this step, or add what was missing before it.', step: stopped.title, at: latest.finishedAt! });
  return out;
}
