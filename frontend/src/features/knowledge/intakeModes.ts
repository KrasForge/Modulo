import type { NoesisMode } from '../workspace/noesisRecordLinks';

export const INTAKE_MODE_IDS = [
  'awareness',
  'exploration',
  'deep_research',
  'decision_support',
  'problem_solving',
  'creation',
  'externalization',
  'internalization',
  'iteration',
  'maintenance',
] as const;

export type IntakeModeId = (typeof INTAKE_MODE_IDS)[number];

/** Hard cap for Awareness intake sessions so orientation reading never crowds out deep work (§2). */
export const AWARENESS_HARD_CAP_MINUTES = 15;

export interface IntakeModeDefinition {
  id: IntakeModeId;
  order: number;
  label: NoesisMode;
  defaultMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  /** When set, session duration may never exceed this value. */
  hardCapMinutes?: number;
  campaignExtendable?: boolean;
  cognitiveIntent: string;
  boundSlashWorkflows: readonly string[];
  defaultDecimalPacks: readonly string[];
  exitArtifactRequirements: readonly string[];
  defaultView: string;
}

export const INTAKE_MODES: readonly IntakeModeDefinition[] = [
  {
    id: 'awareness',
    order: 1,
    label: 'Awareness',
    defaultMinutes: 15,
    minMinutes: 5,
    maxMinutes: 15,
    hardCapMinutes: AWARENESS_HARD_CAP_MINUTES,
    cognitiveIntent: 'Fast morning/evening orientation across active watches without rabbit-holing',
    boundSlashWorkflows: ['/brief', '/sentinel'],
    defaultDecimalPacks: ['d070', 'd010'],
    exitArtifactRequirements: [
      'Scanned watermark cursor advanced',
      '0..3 items promoted to Exploration or Problem-Solving queues',
      'Zero uncited summaries',
    ],
    defaultView: 'topic-watchlists',
  },
  {
    id: 'exploration',
    order: 2,
    label: 'Exploration',
    defaultMinutes: 90,
    minMinutes: 60,
    maxMinutes: 120,
    cognitiveIntent: 'Map an unfamiliar field’s terminology, primary institutions, datasets, and open controversies',
    boundSlashWorkflows: ['/survey', '/kg-link-analysis'],
    defaultDecimalPacks: ['d010', 'd330', 'd340'],
    exitArtifactRequirements: [
      'Concept & authority map (CHORAVP1 citation/origin graph in Modulo)',
      'Active d<NNN> pack gap report',
      'Explicit list of open_question blocks',
    ],
    defaultView: 'information-intake',
  },
  {
    id: 'deep_research',
    order: 3,
    label: 'Deep Research',
    defaultMinutes: 120,
    minMinutes: 60,
    maxMinutes: 240,
    campaignExtendable: true,
    cognitiveIntent: 'Settle or bound a high-stakes empirical/technical question from primary origins',
    boundSlashWorkflows: ['/research'],
    defaultDecimalPacks: ['d010', 'd330', 'd500'],
    exitArtifactRequirements: [
      'Verified noesis-evidence-bundle-v1 (>= 2 independent hosts/origins per high-confidence claim)',
      'Adversarial counter-search logged',
      'ABSTAIN ledger intact',
    ],
    defaultView: 'deep-research-projects',
  },
  {
    id: 'decision_support',
    order: 4,
    label: 'Decision Support',
    defaultMinutes: 60,
    minMinutes: 30,
    maxMinutes: 90,
    cognitiveIntent: 'Choose between concrete options under explicit criteria, trade-offs, and uncertainties',
    boundSlashWorkflows: ['/decide'],
    defaultDecimalPacks: ['d330', 'd340', 'd600'],
    exitArtifactRequirements: [
      'Trade-off matrix (Metron / techne.sim Uncertain intervals + Logos Pareto frontier or cutset)',
      'Falsifiable invalidation triggers recorded in Modulo',
    ],
    defaultView: 'noesis-decision',
  },
  {
    id: 'problem_solving',
    order: 5,
    label: 'Problem-Solving',
    defaultMinutes: 45,
    minMinutes: 15,
    maxMinutes: 90,
    cognitiveIntent: 'Unblock a concrete technical failure, discrepancy, specification ambiguity, or root cause',
    boundSlashWorkflows: ['/resolve', '/reconcile-claim'],
    defaultDecimalPacks: ['d500', 'd600'],
    exitArtifactRequirements: [
      'Exact diagnostic span (locator.v1 datasheet/RFC/code citation) or minimum discriminating experiment resolving the blocker',
    ],
    defaultView: 'noesis-problem',
  },
  {
    id: 'creation',
    order: 6,
    label: 'Creation',
    defaultMinutes: 120,
    minMinutes: 60,
    maxMinutes: 180,
    cognitiveIntent: 'Synthesize verified evidence and original theses into a new structured argument or model',
    boundSlashWorkflows: ['/compose-dossier', '/kb-wiki'],
    defaultDecimalPacks: ['d010', 'd800'],
    exitArtifactRequirements: [
      'Canonical composition.v1 manuscript with cited_fact, quote, and derived_figure cleanly separated from author_thesis',
    ],
    defaultView: 'noesis-creation',
  },
  {
    id: 'externalization',
    order: 7,
    label: 'Externalization',
    defaultMinutes: 60,
    minMinutes: 30,
    maxMinutes: 120,
    cognitiveIntent: 'Package internal notes or drafts into a zero-leak external deliverable or public post',
    boundSlashWorkflows: ['/publish-release'],
    defaultDecimalPacks: ['d020', 'd070'],
    exitArtifactRequirements: [
      'Double-built bit-reproducible pdf/html/deck (techne compose build --release) or scrubbed Modulo Public garden site.zip',
    ],
    defaultView: 'noesis-playbooks',
  },
  {
    id: 'internalization',
    order: 8,
    label: 'Internalization',
    defaultMinutes: 30,
    minMinutes: 15,
    maxMinutes: 60,
    cognitiveIntent: 'Transfer high-value facts, mental models, or calibration lessons into durable human memory',
    boundSlashWorkflows: ['/internalize'],
    defaultDecimalPacks: ['d370', 'd490'],
    exitArtifactRequirements: [
      'Artifact-linked Askesis FSRS spaced-repetition cards staged into Modulo Knowledge',
      'Optional Brier-scored forecast predictions staged',
    ],
    defaultView: 'noesis-practice',
  },
  {
    id: 'iteration',
    order: 9,
    label: 'Iteration',
    defaultMinutes: 45,
    minMinutes: 15,
    maxMinutes: 90,
    cognitiveIntent: 'Revise an existing dossier, thesis, or model after new data, peer critique, or source drift',
    boundSlashWorkflows: ['/audit-drift'],
    defaultDecimalPacks: ['d010', 'd020'],
    exitArtifactRequirements: [
      'Semantic techne compose diff',
      'Refreshed citations.lock.json resolving all retracted, contradicted, or silently edited sources',
    ],
    defaultView: 'noesis-iteration',
  },
  {
    id: 'maintenance',
    order: 10,
    label: 'Maintenance',
    defaultMinutes: 45,
    minMinutes: 30,
    maxMinutes: 60,
    cognitiveIntent: 'Keep the epistemic refinery clean: adjudicate matches, repair broken packs, check silent edits',
    boundSlashWorkflows: ['/curate-kb', '/kb-create', '/kg-extract', '/onboard-pack', '/backfill'],
    defaultDecimalPacks: ['d000', 'd020', 'd380'],
    exitArtifactRequirements: [
      'Modulo Inbox entity_match / claim_conflict / circuit_tripped queue cleared',
      'noesis doctor and metron doctor exit 0',
    ],
    defaultView: 'noesis-maintenance',
  },
] as const;

export const INTAKE_MODE_MAP: Readonly<Record<IntakeModeId, IntakeModeDefinition>> = Object.fromEntries(
  INTAKE_MODES.map((def) => [def.id, def]),
) as Record<IntakeModeId, IntakeModeDefinition>;

export function getIntakeMode(modeId: IntakeModeId): IntakeModeDefinition {
  return INTAKE_MODE_MAP[modeId];
}

export function intakeModeByLabel(label: string): IntakeModeDefinition | undefined {
  const normalized = label.trim().toLowerCase();
  return INTAKE_MODES.find(
    (mode) => mode.id === normalized || mode.label.toLowerCase() === normalized,
  );
}

/** Clamp requested duration to mode bounds, enforcing any hard cap (e.g., 15m for Awareness). */
export function clampModeDuration(modeId: IntakeModeId, requestedMinutes?: number): number {
  const def = INTAKE_MODE_MAP[modeId];
  const raw = requestedMinutes === undefined || !Number.isFinite(requestedMinutes)
    ? def.defaultMinutes
    : Math.round(requestedMinutes);
  const ceiling = def.hardCapMinutes !== undefined ? Math.min(def.maxMinutes, def.hardCapMinutes) : def.maxMinutes;
  return Math.max(def.minMinutes, Math.min(ceiling, raw));
}

export interface DomainIIIWorkflowDefinition {
  verb: string;
  mode: IntakeModeId | 'auto';
  hint: string;
  depthTiers: readonly ('recon' | 'deep' | 'campaign')[];
  targetView: string;
}

/** Complete catalog of the 16 canonical Domain III v2.2 + ADR-009 slash workflows (§4, ADR-009 §7). */
export const DOMAIN_III_WORKFLOWS: readonly DomainIIIWorkflowDefinition[] = [
  {
    verb: '/intake',
    mode: 'auto',
    hint: 'auto-route prompt to one of the 10 Noesis intake modes with preflight & timebox',
    depthTiers: ['recon'],
    targetView: 'information-intake',
  },
  {
    verb: '/brief',
    mode: 'awareness',
    hint: '15m-capped cited watch & Metron delta digest grouped by primary origin',
    depthTiers: ['recon'],
    targetView: 'topic-watchlists',
  },
  {
    verb: '/survey',
    mode: 'exploration',
    hint: 'map unfamiliar topic terminology, institutions, pack gaps & CHORAVP1 citation graph',
    depthTiers: ['recon', 'deep'],
    targetView: 'information-intake',
  },
  {
    verb: '/research',
    mode: 'deep_research',
    hint: '7-stage adversarial multi-origin deep research gated by Noesis INV-01..05',
    depthTiers: ['recon', 'deep', 'campaign'],
    targetView: 'missions',
  },
  {
    verb: '/decide',
    mode: 'decision_support',
    hint: 'ground options in cited facts, Uncertain intervals & Logos Pareto frontier',
    depthTiers: ['deep'],
    targetView: 'noesis-decision',
  },
  {
    verb: '/resolve',
    mode: 'problem_solving',
    hint: 'surgical locator.v1 datasheet/RFC/corpus lookup to unblock a technical anomaly',
    depthTiers: ['recon', 'deep'],
    targetView: 'noesis-problem',
  },
  {
    verb: '/reconcile-claim',
    mode: 'problem_solving',
    hint: 'reconcile CONTRADICTED or ABSTAIN claims across definitions, units & vintages',
    depthTiers: ['deep'],
    targetView: 'noesis-problem',
  },
  {
    verb: '/compose-dossier',
    mode: 'creation',
    hint: 'author composition.v1 manuscript with trace_figure SVGs and citations.lock.json',
    depthTiers: ['deep'],
    targetView: 'noesis-creation',
  },
  {
    verb: '/publish-release',
    mode: 'externalization',
    hint: 'audit citations, double-build reproducible bundle or scrubbed Public garden',
    depthTiers: ['recon', 'deep'],
    targetView: 'noesis-playbooks',
  },
  {
    verb: '/internalize',
    mode: 'internalization',
    hint: 'distill verified evidence spans into Askesis FSRS drills & Brier forecasts',
    depthTiers: ['recon'],
    targetView: 'noesis-practice',
  },
  {
    verb: '/audit-drift',
    mode: 'iteration',
    hint: 'check 1/7/30-day silent web edits, retractions & locked dossier citation drift',
    depthTiers: ['recon', 'deep'],
    targetView: 'noesis-iteration',
  },
  {
    verb: '/curate-kb',
    mode: 'maintenance',
    hint: 'adjudicate entity matches, claim conflicts, broken packs & refinery health',
    depthTiers: ['deep', 'campaign'],
    targetView: 'noesis-maintenance',
  },
  {
    verb: '/kb-create',
    mode: 'maintenance',
    hint: 'create & ingest isolated Noesis KB vault from kb.toml with custody policy',
    depthTiers: ['recon', 'deep'],
    targetView: 'noesis-maintenance',
  },
  {
    verb: '/kg-extract',
    mode: 'maintenance',
    hint: 'extract closed-vocabulary bitemporal KG assertions & verify quote_sha256 spans',
    depthTiers: ['deep', 'campaign'],
    targetView: 'noesis-maintenance',
  },
  {
    verb: '/kg-link-analysis',
    mode: 'exploration',
    hint: 'run Chora HippoRAG-2 PPR, Louvain clusters & Logos fragility cutset on a KB',
    depthTiers: ['recon', 'deep'],
    targetView: 'information-intake',
  },
  {
    verb: '/kb-wiki',
    mode: 'creation',
    hint: 'compile deterministic Modulo [[Wiki]] from KB and stage batch wiki_sync diff card',
    depthTiers: ['recon', 'deep'],
    targetView: 'noesis-creation',
  },
] as const;

export type IntakeSessionStatus = 'active' | 'paused' | 'parked' | 'completed';

export interface IntakeSession {
  readonly sessionId: string;
  readonly mode: IntakeModeId;
  readonly label: NoesisMode;
  readonly intent: string;
  readonly status: IntakeSessionStatus;
  readonly durationMinutes: number;
  readonly hardCapMinutes?: number;
  readonly remainingSeconds: number;
  readonly decimalPacks: readonly string[];
  readonly workflow: string;
  /** Populated when spawned from another intake session (e.g. Awareness -> Deep Research) without mutating parent. */
  readonly originSessionId?: string;
  readonly originMode?: IntakeModeId;
  /** Typed workspace links binding this session to Modulo WBS packages, missions, RAID, or RTM items (REQ-046). */
  readonly workspaceLinks?: readonly IntakeWorkspaceLink[];
  /** Discovery trail steps preserved across park/resume cycles (REQ-047). */
  readonly trail?: readonly string[];
  /** Enclave custody tier bound when the session started or was parked (REQ-047). */
  readonly enclaveCustody?: string;
  readonly startedAt: string;
  readonly updatedAt: string;
}

export interface IntakeWorkspaceLink {
  readonly system: 'modulo';
  readonly workspace_id: string;
  readonly kind: string;
  readonly id: string;
  readonly version: number;
}

export interface CreateIntakeSessionInput {
  mode: IntakeModeId;
  intent?: string;
  durationMinutes?: number;
  decimalPacks?: readonly string[];
  workflow?: string;
  originSessionId?: string;
  originMode?: IntakeModeId;
  workspaceLinks?: readonly IntakeWorkspaceLink[];
  trail?: readonly string[];
  enclaveCustody?: string;
  sessionId?: string;
  now?: Date;
}

const DECIMAL_PACK_RE = /\bd[0-9]{3}\b/gi;

export function extractDecimalPacks(text: string): string[] {
  const matches = text.match(DECIMAL_PACK_RE) ?? [];
  return [...new Set(matches.map((token) => token.toLowerCase()))];
}

function inferDecimalPacks(prompt: string, fallback: readonly string[]): string[] {
  const explicit = extractDecimalPacks(prompt);
  if (explicit.length > 0) return explicit;
  const lower = prompt.toLowerCase();
  const inferred: string[] = [];
  if (/\b(retract|citation|paper|doi|openalex|bibliograph|errat|journal)\b/.test(lower)) inferred.push('d010');
  if (/\b(news|wire|reuters|dpa|press|headline|brief|sentinel|watch)\b/.test(lower)) inferred.push('d070');
  if (/\b(econ|market|gdp|inflation|ecb|macro|vintage|tariff|finance|unemployment|yield)\b/.test(lower)) inferred.push('d330');
  if (/\b(law|statute|eur-lex|court|regulat|jurisprud|clause|compliance|gdpr|legal)\b/.test(lower)) inferred.push('d340');
  if (/\b(commerce|subsidiar|ownership|supply|shipping|transport|corporate)\b/.test(lower)) inferred.push('d380');
  if (/\b(language|german|chinese|japanese|vocab|translat|linguist)\b/.test(lower)) inferred.push('d490');
  if (/\b(science|physics|chem|bio|math|statist|sample size|confidence interval|p-value)\b/.test(lower)) inferred.push('d500');
  if (/\b(rfc|datasheet|kernel|firmware|compiler|circuit|build|api|spec|protocol|engineer)\b/.test(lower)) inferred.push('d600');
  return inferred.length > 0 ? [...new Set(inferred)] : [...fallback];
}

export interface IntakeRouteContext {
  brokenCircuit?: boolean;
  driftedCitationLock?: boolean;
  failedWatch?: boolean;
  blockedBuild?: boolean;
}

export interface IntakeRouteResult {
  mode: IntakeModeId;
  definition: IntakeModeDefinition;
  workflow: string;
  decimalPacks: string[];
  reason: string;
  confidence: 'high' | 'medium';
}

/**
 * Deterministic client-side fallback router matching Domain III v2.2 §2 fixed priority order:
 * 1. Broken circuit, drifted citation lock, or failed watch -> Maintenance or Iteration
 * 2. Concrete anomaly, blocked build, or claim contradiction -> Problem-Solving
 * 3. Explicit choice among alternatives -> Decision Support
 * 4. Publishing / memory / manuscript synthesis -> Externalization / Internalization / Creation
 * 5. Broad horizon check -> Awareness (hard-capped at 15m)
 * 6. Unfamiliar domain vs. targeted empirical thesis -> Exploration vs. Deep Research
 */
export function routeIntakeMode(prompt: string, context: IntakeRouteContext = {}): IntakeRouteResult {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();

  const make = (mode: IntakeModeId, workflow: string, reason: string, confidence: 'high' | 'medium' = 'high'): IntakeRouteResult => {
    const definition = INTAKE_MODE_MAP[mode];
    return {
      mode,
      definition,
      workflow,
      decimalPacks: inferDecimalPacks(trimmed, definition.defaultDecimalPacks),
      reason,
      confidence,
    };
  };

  // Priority 1: Broken circuit, drifted citation lock, or failed watch -> Maintenance or Iteration
  if (
    context.driftedCitationLock
    || /\b(drift|citations?\.lock|silent[- ]edit|retract(ed|ion)?|supersed(ed|e)|peer critique|revise dossier|audit[- ]drift)\b/.test(lower)
  ) {
    return make('iteration', '/audit-drift', 'Drifted citation lock, silent edit, retraction, or revision signal detected.');
  }
  if (
    context.brokenCircuit
    || context.failedWatch
    || /\b(circuit[_\s-]?tripped|broken circuit|failed watch|entity[_\s-]?match|claim[_\s-]?conflict|curate[- ]kb|onboard[- ]pack|backfill|doctor|repair pack)\b/.test(lower)
  ) {
    const workflow = /\bonboard[- ]pack\b/.test(lower)
      ? '/onboard-pack'
      : /\bbackfill\b/.test(lower)
        ? '/backfill'
        : '/curate-kb';
    return make('maintenance', workflow, 'Broken circuit, failed watch, or epistemic refinery maintenance signal detected.');
  }

  // Priority 2: Concrete anomaly, blocked build, or claim reconciliation -> Problem-Solving
  if (/\b(reconcile[- ]claim|contradict(ed|ion)|abstain|disagree|vintage mismatch)\b/.test(lower)) {
    return make('problem_solving', '/reconcile-claim', 'Claim contradiction or vintage discrepancy detected.');
  }
  if (
    context.blockedBuild
    || /\b(anomaly|blocked build|failing|root cause|bug|error|discrepancy|ambiguity|datasheet|rfc|unblock|diagnos|resolve)\b/.test(lower)
  ) {
    return make('problem_solving', '/resolve', 'Concrete technical anomaly or blocking constraint detected.');
  }

  // Priority 3: Explicit choice among alternatives -> Decision Support
  if (/\b(decide|decision|choose between|trade[- ]?off|pareto|cutset|compare options|option a|versus|\bvs\.?\b)\b/.test(lower)) {
    return make('decision_support', '/decide', 'Explicit choice among alternatives or trade-off analysis detected.');
  }

  // Priority 4: Externalization, Internalization, Creation
  if (/\b(publish|release|public garden|site\.zip|scrub|zero[- ]leak|externaliz|export (pdf|html|deck))\b/.test(lower)) {
    return make('externalization', '/publish-release', 'External deliverable packaging or publication release detected.');
  }
  if (/\b(internaliz|askesis|fsrs|flashcard|spaced[- ]repetition|brier|forecast|memoriz|drill|study)\b/.test(lower)) {
    return make('internalization', '/internalize', 'Memory transfer, FSRS spaced-repetition, or Brier calibration detected.');
  }
  if (/\b(compose[- ]dossier|manuscript|composition\.v1|write thesis|draft dossier|author_thesis|synthesize report)\b/.test(lower)) {
    return make('creation', '/compose-dossier', 'Structured dossier or manuscript synthesis detected.');
  }

  // Priority 5: Broad horizon check -> Awareness (15m hard cap)
  if (/\b(brief|morning|evening|catch ?up|horizon|sentinel|watch delta|digest|what changed|news sweep|orientation)\b/.test(lower)) {
    return make('awareness', '/brief', 'Broad horizon orientation check detected (hard-capped at 15m).');
  }

  // Priority 6: Unfamiliar domain -> Exploration vs. targeted thesis -> Deep Research
  if (/\b(survey|explore|unfamiliar|landscape|terminology|map (the |an? )?field|open questions|primer|overview of)\b/.test(lower)) {
    return make('exploration', '/survey', 'Unfamiliar domain mapping or landscape exploration detected.');
  }

  if (/\b(research|verify|evidence|primary origin|adversarial|falsif|empirical|prove|claim|study|benchmark)\b/.test(lower)) {
    return make('deep_research', '/research', 'Targeted empirical or technical research question detected.');
  }

  // Default fallback: Exploration for short/broad topics, Deep Research for specific questions
  if (!trimmed || trimmed.split(/\s+/).length <= 3) {
    return make('exploration', '/survey', 'Short open-ended topic routed to Exploration.', 'medium');
  }
  return make('deep_research', '/research', 'Targeted research prompt routed to Deep Research.', 'medium');
}

function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `intake-${crypto.randomUUID()}`;
  }
  return `intake-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createIntakeSession(input: CreateIntakeSessionInput): IntakeSession {
  const def = INTAKE_MODE_MAP[input.mode];
  const durationMinutes = clampModeDuration(input.mode, input.durationMinutes);
  const nowIso = (input.now ?? new Date()).toISOString();
  const packs = input.decimalPacks && input.decimalPacks.length > 0
    ? [...new Set(input.decimalPacks.map((p) => p.toLowerCase()))]
    : [...def.defaultDecimalPacks];
  return {
    sessionId: input.sessionId ?? makeSessionId(),
    mode: def.id,
    label: def.label,
    intent: (input.intent ?? '').trim(),
    status: 'active',
    durationMinutes,
    ...(def.hardCapMinutes !== undefined ? { hardCapMinutes: def.hardCapMinutes } : {}),
    remainingSeconds: durationMinutes * 60,
    decimalPacks: packs,
    workflow: input.workflow ?? def.boundSlashWorkflows[0] ?? '/intake',
    ...(input.originSessionId ? { originSessionId: input.originSessionId } : {}),
    ...(input.originMode ? { originMode: input.originMode } : {}),
    ...(input.workspaceLinks?.length ? { workspaceLinks: input.workspaceLinks.map((l) => ({ ...l })) } : {}),
    ...(input.trail?.length ? { trail: [...input.trail] } : {}),
    ...(input.enclaveCustody ? { enclaveCustody: input.enclaveCustody } : {}),
    startedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function pauseIntakeSession(session: IntakeSession, now = new Date()): IntakeSession {
  if (session.status !== 'active') return session;
  return { ...session, status: 'paused', updatedAt: now.toISOString() };
}

export function resumeIntakeSession(session: IntakeSession, now = new Date()): IntakeSession {
  if (session.status !== 'paused' && session.status !== 'parked') return session;
  return { ...session, status: 'active', updatedAt: now.toISOString() };
}

export function parkIntakeSession(session: IntakeSession, now = new Date()): IntakeSession {
  if (session.status === 'completed') return session;
  return { ...session, status: 'parked', updatedAt: now.toISOString() };
}

export function tickIntakeSession(session: IntakeSession, elapsedSeconds: number): IntakeSession {
  if (session.status !== 'active' || elapsedSeconds <= 0) return session;
  const remainingSeconds = Math.max(0, session.remainingSeconds - elapsedSeconds);
  return { ...session, remainingSeconds };
}

/**
 * Promotes an active/paused intake session to a new child session (default: Deep Research)
 * linked via `originSessionId`, NEVER mutating the parent session's mode or time cap in place (§2).
 */
export function promoteIntakeSession(
  parentSession: IntakeSession,
  targetMode: IntakeModeId = 'deep_research',
  options: { intent?: string; durationMinutes?: number; decimalPacks?: readonly string[]; now?: Date; sessionId?: string } = {},
): { parent: IntakeSession; child: IntakeSession } {
  const now = options.now ?? new Date();
  // Parent keeps its exact mode, durationMinutes, and hardCapMinutes untouched; return a paused snapshot if it was running.
  const parent: IntakeSession = parentSession.status === 'active'
    ? pauseIntakeSession(parentSession, now)
    : { ...parentSession };
  const child = createIntakeSession({
    mode: targetMode,
    intent: options.intent ?? parentSession.intent,
    durationMinutes: options.durationMinutes,
    decimalPacks: options.decimalPacks ?? parentSession.decimalPacks,
    originSessionId: parentSession.sessionId,
    originMode: parentSession.mode,
    sessionId: options.sessionId,
    now,
  });
  return { parent, child };
}

export function formatRemainingMinutes(remainingSeconds: number): string {
  const minutes = Math.max(0, Math.ceil(remainingSeconds / 60));
  return `${minutes}m left`;
}
