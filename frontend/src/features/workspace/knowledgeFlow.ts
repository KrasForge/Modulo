// The Knowledge flow: the ten information modes as stages and the handoffs that carry work between them.
//
//                      AWARENESS
//          ┌───────────────┼────────────────┐
//     EXPLORATION     DEEP RESEARCH     PROBLEM-SOLVING
//          └──────────►────┤◄───────────────┘
//                   DECISION SUPPORT
//                       CREATION
//          EXTERNALIZATION ◄──► INTERNALIZATION
//                       ITERATION ──► (feedback loop)
//                 MAINTENANCE (in parallel)

export const FLOW_PLUGIN_ID = 'knowledge-flow';
// User-registered schema ids may not use the reserved "modulo." prefix.
export const HANDOFF_SCHEMA = 'knowledge-handoff';

export const STAGES = ['Awareness', 'Exploration', 'Deep Research', 'Problem-Solving', 'Decision Support', 'Creation',
  'Externalization', 'Internalization', 'Iteration', 'Maintenance'] as const;
export type Stage = typeof STAGES[number];

/** Allowed arrows. Exploration may also escalate into Deep Research; Problem-Solving fixes that recur become playbooks. */
export const FLOW: Record<Stage, readonly Stage[]> = {
  Awareness: ['Exploration', 'Deep Research', 'Problem-Solving'],
  Exploration: ['Deep Research', 'Decision Support', 'Problem-Solving'],
  'Deep Research': ['Decision Support'],
  'Problem-Solving': ['Decision Support', 'Externalization'],
  // Decisions also come back to Iteration on their review date (did the outcome match the expectation?).
  'Decision Support': ['Creation', 'Iteration'],
  Creation: ['Externalization', 'Internalization'],
  Externalization: ['Internalization', 'Iteration'],
  Internalization: ['Externalization', 'Iteration'],
  Iteration: ['Awareness', 'Exploration', 'Externalization', 'Internalization'],
  Maintenance: [],
};

/** The view a stage's incoming work opens in. */
export const STAGE_ENTRY: Record<Stage, string> = {
  Awareness: 'topic-watchlists', Exploration: 'information-intake', 'Deep Research': 'deep-research-projects',
  'Problem-Solving': 'noesis-problem', 'Decision Support': 'decision-journal', Creation: 'writing-manuscripts',
  Externalization: 'personal-sops', Internalization: 'skill-tree', Iteration: 'noesis-iteration', Maintenance: 'workspace-health',
};

/** The stage each Knowledge collection belongs to, for the Hand-off menu on its records. */
export const COLLECTION_STAGE: Record<string, Stage> = {
  'bookmark-read-later': 'Exploration', 'watched-pages': 'Awareness', 'feeds-reading-inbox': 'Awareness',
  'evidence-library': 'Deep Research', 'evidence-claims': 'Deep Research', 'reading-annotations': 'Deep Research', 'evidence-reproducibility': 'Deep Research',
  'writing-manuscripts': 'Creation', 'writing-editorial': 'Creation', 'writing-publishing': 'Creation',
  'skill-tree': 'Internalization', 'flashcards-spaced-repetition': 'Internalization',
};

/** What sending something along an arrow means, in the words shown on the hand-off menu. */
export const ARROW_LABEL: Partial<Record<`${Stage}>${Stage}`, string>> = {
  'Awareness>Exploration': 'Flag for Exploration',
  'Awareness>Deep Research': 'Research this',
  'Awareness>Problem-Solving': 'This is a problem',
  'Exploration>Deep Research': 'Escalate to Deep Research',
  'Exploration>Decision Support': 'Decide on this',
  'Exploration>Problem-Solving': 'This is a problem',
  'Deep Research>Decision Support': 'Decide on this',
  'Problem-Solving>Decision Support': 'Choose a fix',
  'Problem-Solving>Externalization': 'Capture as playbook',
  'Decision Support>Creation': 'Make it',
  'Decision Support>Iteration': 'Review the outcome',
  'Creation>Externalization': 'Encode it',
  'Creation>Internalization': 'Learn this',
  'Externalization>Internalization': 'Practice this',
  'Internalization>Externalization': 'Simplify the procedure',
  'Externalization>Iteration': 'Did it work?',
  'Internalization>Iteration': 'Did it work?',
  'Iteration>Awareness': 'Watch for this',
  'Iteration>Exploration': 'Explore the open question',
  'Iteration>Externalization': 'Update the procedure',
  'Iteration>Internalization': 'Practice again',
};

export const arrowLabel = (from: Stage, to: Stage) => ARROW_LABEL[`${from}>${to}`] ?? `Send to ${to}`;

export type HandoffKind = 'story' | 'page' | 'topic' | 'question' | 'decision' | 'artifact' | 'problem' | 'procedure' | 'skill';
export type HandoffStatus = 'waiting' | 'taken' | 'done' | 'sent' | 'dropped';

export interface Handoff {
  [key: string]: string | undefined;
  id: string;
  from: Stage;
  to: Stage;
  kind: HandoffKind;
  title: string;
  url?: string;
  note?: string;
  selection?: string;
  /** Where the item lives in Modulo, as "<collection>:<record id>". */
  ref?: string;
  /** What produced the handoff: briefing, feeds, extension, wrap-up, … */
  origin: string;
  /** Grouping for queues: watchlist name, research topic, … */
  topic?: string;
  createdAt: string;
  updatedAt: string;
  status: HandoffStatus;
  /** What it became, e.g. "Research topic: X" or "nothing". */
  outcome?: string;
}

export const isStage = (value: unknown): value is Stage => typeof value === 'string' && (STAGES as readonly string[]).includes(value);
export const canFlow = (from: Stage, to: Stage) => FLOW[from].includes(to);

export function newHandoff(input: { from: Stage; to: Stage; kind: HandoffKind; title: string; origin: string; url?: string; note?: string; selection?: string; ref?: string; topic?: string }, now = new Date()): Handoff {
  if (!canFlow(input.from, input.to)) throw new Error(`${input.from} does not hand off to ${input.to}.`);
  const at = now.toISOString();
  const handoff: Handoff = { id: `handoff-${crypto.randomUUID()}`, from: input.from, to: input.to, kind: input.kind,
    title: input.title.trim().slice(0, 500) || 'Untitled', origin: input.origin, createdAt: at, updatedAt: at, status: 'waiting' };
  for (const key of ['url', 'note', 'selection', 'ref', 'topic'] as const) {
    const value = input[key]?.trim();
    if (value) handoff[key] = value.slice(0, key === 'selection' || key === 'note' ? 4000 : 2000);
  }
  return handoff;
}

/** Validate a stored handoff (also written by the browser extension). */
export function parseHandoff(value: unknown): Handoff | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || !isStage(item.from) || !isStage(item.to) || typeof item.title !== 'string'
    || typeof item.createdAt !== 'string' || !['waiting', 'taken', 'done', 'sent', 'dropped'].includes(String(item.status))) return null;
  for (const field of Object.values(item)) if (field !== undefined && typeof field !== 'string') return null;
  return item as Handoff;
}

export const DAY_MS = 86_400_000;
/** Waiting longer than this counts as stuck (Maintenance) and is offered for return or drop (Exploration). */
export const STALE_DAYS = 28;
export const isStale = (handoff: Handoff, now = new Date()) =>
  handoff.status === 'waiting' && now.getTime() - Date.parse(handoff.createdAt) > STALE_DAYS * DAY_MS;

export const waitingFor = (handoffs: Handoff[], stage: Stage) =>
  handoffs.filter((item) => item.to === stage && item.status === 'waiting').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** JSON Schema registered for the knowledge-flow namespace. */
export const HANDOFF_JSON_SCHEMA = {
  type: 'object',
  required: ['id', 'from', 'to', 'kind', 'title', 'origin', 'createdAt', 'updatedAt', 'status'],
  additionalProperties: false,
  properties: Object.fromEntries(['id', 'from', 'to', 'kind', 'title', 'url', 'note', 'selection', 'ref', 'origin', 'topic', 'createdAt', 'updatedAt', 'status', 'outcome']
    .map((key) => [key, { type: 'string', maxLength: key === 'note' || key === 'selection' ? 4000 : 2000 }])),
};

// ── Browser-extension captures and the shared flow status ─────────────────

export const CAPTURE_SCHEMA = 'knowledge-capture';
export const STATUS_SCHEMA = 'knowledge-flow-status';

export interface Capture { id: string; intent: 'read-later' | 'save-source'; title: string; url: string; selection?: string; note?: string; createdAt: string }

export function parseCapture(value: unknown): Capture | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || !['read-later', 'save-source'].includes(String(item.intent)) || typeof item.title !== 'string'
    || typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) return null;
  return item as unknown as Capture;
}

/** What the browser extension shows on its badge: whether an Exploration is running and until when. */
export interface FlowStatus { [key: string]: string | boolean | undefined; explorationActive: boolean; explorationEndsAt?: string; sessionTitle?: string; updatedAt: string }

export const CAPTURE_JSON_SCHEMA = {
  type: 'object', required: ['id', 'intent', 'title', 'url', 'createdAt'], additionalProperties: false,
  properties: { id: { type: 'string', maxLength: 200 }, intent: { type: 'string', enum: ['read-later', 'save-source'] }, title: { type: 'string', maxLength: 2000 },
    url: { type: 'string', maxLength: 2000 }, selection: { type: 'string', maxLength: 4000 }, note: { type: 'string', maxLength: 4000 }, createdAt: { type: 'string', maxLength: 100 } },
};
/** The running Exploration trail, published for the browser extension's "branch from" picker. */
export const TRAIL_SCHEMA = 'knowledge-exploration-trail';
export interface ExplorationTrail { [key: string]: unknown; sessionTitle: string; updatedAt: string; visits: { visitId: string; title: string; url: string }[] }
export const TRAIL_JSON_SCHEMA = {
  type: 'object', required: ['sessionTitle', 'updatedAt', 'visits'], additionalProperties: false,
  properties: {
    sessionTitle: { type: 'string', maxLength: 500 }, updatedAt: { type: 'string', maxLength: 100 },
    visits: { type: 'array', maxItems: 40, items: { type: 'object', required: ['visitId', 'title', 'url'], additionalProperties: false,
      properties: { visitId: { type: 'string', maxLength: 128 }, title: { type: 'string', maxLength: 300 }, url: { type: 'string', maxLength: 2000 } } } },
  },
};

export const STATUS_JSON_SCHEMA = {
  type: 'object', required: ['explorationActive', 'updatedAt'], additionalProperties: false,
  properties: { explorationActive: { type: 'boolean' }, explorationEndsAt: { type: 'string', maxLength: 100 }, sessionTitle: { type: 'string', maxLength: 500 }, updatedAt: { type: 'string', maxLength: 100 } },
};
