// Problem-Solving helpers kept on the Modulo side next to the Noesis trail: the problem type and its
// prompts, the time box, hypothesis ratings, evidence on steps, the root cause, and where the problem
// interrupted you. Stored per Noesis session in the `problem-meta` collection.
import type { LifeRecord } from './lifeStore';
import type { Hypothesis } from './batchThreeInsights';

// ── Problem types ──────────────────────────────────────────────────────────
export interface ProblemField { key: string; label: string; placeholder: string }
export interface ProblemType {
  id: string; label: string; symptom: string; environment: string; successCheck: string;
  extra: ProblemField[]; prompts: string[]; literature: boolean;
}
export const PROBLEM_TYPES: ProblemType[] = [
  { id: 'technical', label: 'Technical problem or bug', symptom: 'What happens, and what you expected instead', environment: 'OS, tool and version, recent changes',
    successCheck: 'e.g. the build passes, the page loads', extra: [], literature: false,
    prompts: ['What changed just before it started?', 'Can you reproduce it on purpose, and in a smaller case?', 'What do the logs say at the moment it fails?'] },
  { id: 'analysis', label: 'Analysis won’t converge or run', symptom: 'The model, estimate or script that fails, and the error or warning', environment: 'Software and package versions, data size',
    successCheck: 'e.g. the model converges with stable estimates', literature: true,
    extra: [{ key: 'model', label: 'Model or method', placeholder: 'e.g. mixed model with random slopes' }, { key: 'data', label: 'Data', placeholder: 'Dataset, n, version' }],
    prompts: ['Does it run on a simpler model or a subset of the data?', 'Are variables scaled, and are there separation or collinearity problems?', 'Is the model identified with this data?'] },
  { id: 'replication', label: 'Result won’t replicate', symptom: 'The original result and what you get instead', environment: 'Software, versions, hardware',
    successCheck: 'e.g. estimate within the reported confidence interval', literature: true,
    extra: [{ key: 'paper', label: 'Original paper (DOI)', placeholder: '10.…' }, { key: 'dataset', label: 'Dataset and version', placeholder: 'Name, version or access date' },
      { key: 'code', label: 'Code and commit', placeholder: 'Repository and commit, if any' }],
    prompts: ['Same data version and the same exclusions?', 'Same preprocessing, seeds and software versions?', 'Is there an erratum, a correction or a reply to the paper?', 'Did the authors share code, and does it run unchanged?'] },
  { id: 'reviewer', label: 'Reviewer objection I can’t answer', symptom: 'The objection, in the reviewer’s words', environment: 'Manuscript and review round',
    successCheck: 'e.g. a response that the co-authors accept', literature: true,
    extra: [{ key: 'manuscript', label: 'Manuscript', placeholder: 'Title and round' }],
    prompts: ['Is the objection about the evidence, the method or the framing?', 'Can it be answered with an extra analysis, a citation or a limitation?', 'Is part of it right? Concede that part.'] },
  { id: 'proof', label: 'Stuck proof or derivation', symptom: 'The statement and the step where you are stuck', environment: 'Setting, assumptions, notation',
    successCheck: 'e.g. every step checked, or a counterexample found', literature: true,
    extra: [{ key: 'statement', label: 'Statement', placeholder: 'What you are trying to show' }],
    prompts: ['Does it hold in a small or special case?', 'Which assumption have you not used yet?', 'Can you prove a weaker version, or find a counterexample?'] },
  { id: 'writing', label: 'Writing block', symptom: 'The section and what stops you', environment: 'Document and deadline',
    successCheck: 'e.g. a complete rough draft of the section', literature: false,
    extra: [{ key: 'section', label: 'Section', placeholder: 'e.g. Discussion' }],
    prompts: ['Can you say the point of the section in two sentences, out loud?', 'Is the problem missing evidence, missing structure or perfectionism?', 'Write the worst acceptable version first, for 25 minutes.'] },
  { id: 'other', label: 'Other', symptom: 'What is wrong', environment: 'Context', successCheck: 'How you will know it is solved', extra: [], prompts: [], literature: false },
];
export const problemType = (id: string | undefined) => PROBLEM_TYPES.find((item) => item.id === id) ?? PROBLEM_TYPES[0];

// ── Starting a problem ─────────────────────────────────────────────────────
export interface StartChoices { type: string; urgency: string; extra: Record<string, string> }
export const blankChoices = (): StartChoices => ({ type: 'technical', urgency: 'Blocking me now', extra: {} });
/** The environment text sent to Noesis: the field plus the type's own fields. */
export const environmentWithExtras = (environment: string, choices: StartChoices) => {
  const type = problemType(choices.type);
  const extra = type.extra.filter((field) => choices.extra[field.key]?.trim()).map((field) => `${field.label}: ${choices.extra[field.key].trim()}`);
  return [environment.trim(), ...extra].filter(Boolean).join('\n');
};


// ── Time box ───────────────────────────────────────────────────────────────
export const URGENCY: { label: string; minutes: number }[] = [
  { label: 'Blocking me now', minutes: 30 }, { label: 'Needed today', minutes: 120 }, { label: 'This week', minutes: 480 }, { label: 'No rush', minutes: 0 },
];

// ── Meta ───────────────────────────────────────────────────────────────────
export interface Evidence { id: string; kind: 'excerpt' | 'link' | 'note' | 'source' | 'file'; value: string; label?: string; at: string }
export interface ProblemOrigin { label: string; route: string; ref?: string; handoffId?: string }
export interface Rating { likelihood: number; cost: number }
export interface ProblemMeta {
  sessionId: string; symptom: string; environment: string; type: string; budgetMinutes: number; startedAt: string;
  extra: Record<string, string>; ratings: Record<string, Rating>; evidence: Record<string, Evidence[]>;
  restated?: string; parked?: string; rootCause?: string; rootWhy?: string; whys?: string[]; recurring?: string; resolvedAt?: string; origin?: ProblemOrigin;
}
export const ROOT_CAUSES = ['Configuration', 'Code defect', 'Dependency or version', 'Data', 'Environment or infrastructure', 'Method or assumption',
  'Misread documentation or tool', 'Process or communication', 'External service', 'Unknown'] as const;
export const RECURRING = [['yes', 'Likely to come back'], ['maybe', 'Might come back'], ['no', 'One-off']] as const;

const json = <T,>(value: string | undefined, fallback: T): T => { if (!value) return fallback; try { return JSON.parse(value) as T; } catch { return fallback; } };
export const metaId = (sessionId: string) => `problem-${sessionId}`;

export function metaFromRecord(record: LifeRecord): ProblemMeta {
  const values = record.values;
  return {
    sessionId: values.sessionId ?? '', symptom: record.title, environment: values.environment ?? '', type: values.type || 'technical',
    budgetMinutes: Number(values.budgetMinutes) || 0, startedAt: values.startedAt ?? '', extra: json(values.extra, {}), ratings: json(values.ratings, {}),
    evidence: json(values.evidence, {}), restated: values.restated || undefined, parked: values.parked || undefined, rootCause: values.rootCause || undefined,
    rootWhy: values.rootWhy || undefined, whys: json<string[] | undefined>(values.whys, undefined), recurring: values.recurring || undefined,
    resolvedAt: values.resolvedAt || undefined, origin: json<ProblemOrigin | undefined>(values.origin, undefined),
  };
}

export function metaToRecord(meta: ProblemMeta, existing?: LifeRecord): LifeRecord {
  const optional = (key: string, value: string | undefined) => (value ? { [key]: value } : {});
  return {
    id: metaId(meta.sessionId), title: (meta.symptom || 'Problem').slice(0, 1000), status: meta.resolvedAt ? 'Resolved' : 'Open', category: meta.type,
    recurrence: 'Once', favorite: existing?.favorite ?? false, tags: existing?.tags ?? [], checklist: [], log: existing?.log ?? [],
    values: {
      sessionId: meta.sessionId, environment: meta.environment, type: meta.type, budgetMinutes: String(meta.budgetMinutes), startedAt: meta.startedAt,
      extra: JSON.stringify(meta.extra), ratings: JSON.stringify(meta.ratings), evidence: JSON.stringify(meta.evidence),
      ...optional('restated', meta.restated), ...optional('parked', meta.parked), ...optional('rootCause', meta.rootCause), ...optional('rootWhy', meta.rootWhy),
      ...(meta.whys?.some((why) => why.trim()) ? { whys: JSON.stringify(meta.whys) } : {}), ...optional('recurring', meta.recurring), ...optional('resolvedAt', meta.resolvedAt),
      ...(meta.origin ? { origin: JSON.stringify(meta.origin) } : {}),
    },
  };
}

export const blankMeta = (sessionId: string, symptom = '', environment = ''): ProblemMeta =>
  ({ sessionId, symptom, environment, type: 'technical', budgetMinutes: 0, startedAt: '', extra: {}, ratings: {}, evidence: {} });

// ── Hypotheses ─────────────────────────────────────────────────────────────
export const DEFAULT_RATING: Rating = { likelihood: 3, cost: 3 };
/** Still open: not ruled out and not verified. */
export const isOpen = (hypothesis: Hypothesis) => hypothesis.result === 'untested' || hypothesis.result === 'tried';
/** The open hypothesis with the best likelihood for its cost to test (ties go to the earlier one). */
export function nextHypothesis(log: Hypothesis[], ratings: Record<string, Rating>): Hypothesis | undefined {
  const open = log.filter((item) => isOpen(item) && item.summary !== 'Unstated hypothesis');
  const value = (item: Hypothesis) => { const rating = ratings[item.summary] ?? DEFAULT_RATING; return rating.likelihood / Math.max(1, rating.cost); };
  return open.reduce<Hypothesis | undefined>((best, item) => (!best || value(item) > value(best) ? item : best), undefined);
}

// ── Stuck detector ─────────────────────────────────────────────────────────
export interface StuckState { elapsedMinutes: number; overBudget: boolean; failedChecks: number; stuck: boolean; reason?: string }
export function stuckState(log: Hypothesis[], meta: Pick<ProblemMeta, 'startedAt' | 'budgetMinutes'>, now = Date.now()): StuckState {
  const started = Date.parse(meta.startedAt);
  const elapsedMinutes = Number.isFinite(started) ? Math.max(0, Math.round((now - started) / 60_000)) : 0;
  const failedChecks = log.flatMap((item) => item.steps).filter((step) => step.kind === 'verification' && step.passed === false).length;
  const overBudget = meta.budgetMinutes > 0 && elapsedMinutes > meta.budgetMinutes;
  const solved = log.some((item) => item.result === 'worked');
  const reason = solved ? undefined : overBudget ? `Over the time box: ${formatMinutes(elapsedMinutes)} of ${formatMinutes(meta.budgetMinutes)}.`
    : failedChecks >= 3 ? `${failedChecks} checks have failed.` : undefined;
  return { elapsedMinutes, overBudget, failedChecks, stuck: Boolean(reason), reason };
}
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  return `${Math.round(minutes / 60 / 24 * 10) / 10} days`;
}

// ── Ask for help ───────────────────────────────────────────────────────────
export function helpRequest(input: { symptom: string; environment: string; successCheck: string; meta: ProblemMeta; log: Hypothesis[] }): string {
  const { meta, log } = input;
  const type = problemType(meta.type);
  const extra = type.extra.filter((field) => meta.extra[field.key]?.trim()).map((field) => `- ${field.label}: ${meta.extra[field.key].trim()}`);
  const evidenceFor = (at: number) => (meta.evidence[String(at)] ?? []).filter((item) => item.kind === 'excerpt' || item.kind === 'link')
    .map((item) => (item.kind === 'excerpt' ? `\n    \`\`\`\n    ${item.value.slice(0, 1500).split('\n').join('\n    ')}\n    \`\`\`` : ` (${item.value})`)).join('');
  const tried = log.filter((item) => item.summary !== 'Unstated hypothesis' || item.steps.length).map((item) => {
    const result = item.result === 'failed' ? 'ruled out' : item.result === 'worked' ? 'worked' : item.result === 'tried' ? 'tried, not verified' : 'not tested yet';
    const seen = item.steps.filter((step) => step.observation).map((step) => `\n  - ${step.summary}: saw “${step.observation}”${evidenceFor(step.at_ms)}`).join('');
    return `- ${item.summary} (${result})${seen}`;
  });
  return [
    `## ${(meta.restated || input.symptom).split('\n')[0].slice(0, 160)}`, '',
    '**What happens**', '', meta.restated ? `${meta.restated}\n\nOriginally described as: ${input.symptom}` : input.symptom, '',
    '**Environment**', '', input.environment || '_not recorded_', ...(extra.length ? ['', ...extra] : []), '',
    '**What would count as solved**', '', input.successCheck || '_not recorded_', '',
    '**What I have tried**', '', ...(tried.length ? tried : ['- Nothing recorded yet.']), '',
    '**Question**', '', 'What should I check next, or what am I missing?',
  ].join('\n');
}

// ── Recurring problems ─────────────────────────────────────────────────────
export interface CauseSummary { cause: string; count: number; recurring: number; medianMinutes?: number; examples: ProblemMeta[] }
export function recurringProblems(metas: ProblemMeta[]): { causes: CauseSummary[]; environments: { environment: string; count: number }[]; resolved: number; medianMinutes?: number } {
  const resolved = metas.filter((meta) => meta.resolvedAt);
  const minutes = (meta: ProblemMeta) => { const start = Date.parse(meta.startedAt); const end = Date.parse(meta.resolvedAt ?? ''); return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 60_000 : undefined; };
  const median = (values: number[]) => { if (!values.length) return undefined; const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2); return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2); };
  const byCause = new Map<string, ProblemMeta[]>();
  for (const meta of resolved) byCause.set(meta.rootCause || 'Unknown', [...(byCause.get(meta.rootCause || 'Unknown') ?? []), meta]);
  const causes = [...byCause].map(([cause, items]) => ({ cause, count: items.length, recurring: items.filter((item) => item.recurring === 'yes').length,
    medianMinutes: median(items.map(minutes).filter((value): value is number => value !== undefined)), examples: items.slice(0, 5) }))
    .sort((a, b) => b.count - a.count || b.recurring - a.recurring);
  const envKey = (value: string) => value.split(/[,;\n]/)[0].trim().toLowerCase().slice(0, 60);
  const envs = new Map<string, number>();
  for (const meta of metas) if (envKey(meta.environment)) envs.set(envKey(meta.environment), (envs.get(envKey(meta.environment)) ?? 0) + 1);
  return { causes, environments: [...envs].filter(([, count]) => count > 1).map(([environment, count]) => ({ environment, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    resolved: resolved.length, medianMinutes: median(resolved.map(minutes).filter((value): value is number => value !== undefined)) };
}

/** A note to append to the record the problem interrupted. */
export const fixNote = (symptom: string, log: Hypothesis[], meta: ProblemMeta) => {
  const worked = log.find((item) => item.result === 'worked');
  return `Unblocked: ${symptom.split('\n')[0].slice(0, 120)}${worked ? ` · fix: ${worked.summary.slice(0, 200)}` : ''}${meta.rootCause ? ` · cause: ${meta.rootCause}` : ''}`;
};
