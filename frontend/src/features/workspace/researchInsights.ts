// Deep Research → Internalization helpers: Definition-of-Done progress with linked evidence, evidence
// alerts on settled claims, flashcards from a topic's claims, and which flashcards are due.
import { newLifeId, type LifeRecord } from './lifeStore';
import { boundTo, claimText, drillCards } from './drills/drillSources';
import { claimSources } from './evidenceOutline';
import type { Bundle } from './researchBundle';

// ── Definition of done ─────────────────────────────────────────────────────
export interface CriterionState { met: boolean; evidence: string[] }
export type CriteriaState = Record<string, CriterionState>;

export function parseCriteria(raw: string | undefined): CriteriaState {
  try {
    const value = JSON.parse(raw ?? '{}') as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const result: CriteriaState = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const item = entry as Partial<CriterionState>;
      result[key] = { met: item?.met === true, evidence: Array.isArray(item?.evidence) ? item.evidence.filter((id): id is string => typeof id === 'string').slice(0, 20) : [] };
    }
    return result;
  } catch { return {}; }
}

export function criteriaProgress(criteria: string[], state: CriteriaState) {
  const met = criteria.filter((criterion) => state[criterion]?.met).length;
  return { met, total: criteria.length, ratio: criteria.length ? met / criteria.length : 0 };
}

// ── Evidence alerts ────────────────────────────────────────────────────────
export type AlertKind = 'unsupported' | 'source-integrity' | 'source-offline' | 'contradicted';
export interface EvidenceAlert { kind: AlertKind; claim: LifeRecord; detail: string }
const SETTLED = ['Supported', 'Accepted'];
const ids = (value: string | undefined) => (value ?? '').split(/[,\n]/).map((item) => item.trim()).filter(Boolean);

/**
 * Settled claims whose footing changed: no source behind them, a source with a correction or retraction
 * notice, sources that are all offline, or a related claim that contradicts them and is itself settled
 * or contested.
 */
export function evidenceAlerts(topicId: string, claims: LifeRecord[], sources: LifeRecord[]): EvidenceAlert[] {
  const mine = claims.filter((claim) => claim.values.researchProjectId === topicId);
  const byId = new Map(claims.map((claim) => [claim.id, claim]));
  const alerts: EvidenceAlert[] = [];
  for (const claim of mine.filter((item) => SETTLED.includes(item.status))) {
    const backing = claimSources(claim, sources);
    if (!backing.length) alerts.push({ kind: 'unsupported', claim, detail: 'Marked settled, but no source is linked.' });
    const flagged = backing.filter((source) => source.values.integrity && source.values.integrity !== 'None');
    for (const source of flagged) alerts.push({ kind: 'source-integrity', claim, detail: `${source.title}: ${source.values.integrity}.` });
    if (backing.length && backing.every((source) => source.values.linkStatus === 'dead')) alerts.push({ kind: 'source-offline', claim, detail: 'Every linked source is offline; check for an archived copy.' });
    const contradicting = [...ids(claim.values.relatedClaimIds).map((id) => byId.get(id)),
      ...mine.filter((other) => other.id !== claim.id && ids(other.values.relatedClaimIds).includes(claim.id))]
      .filter((other): other is LifeRecord => Boolean(other) && other!.values.relation === 'Contradicts' && ['Supported', 'Accepted', 'Contested'].includes(other!.status));
    for (const other of new Set(contradicting)) alerts.push({ kind: 'contradicted', claim, detail: `Contradicted by “${other.title}” (${other.status.toLowerCase()}).` });
  }
  return alerts;
}

// ── Practice from research ─────────────────────────────────────────────────
const today = () => new Date().toISOString().slice(0, 10);
/** One recall card per known or uncertain claim not yet carded; front asks for the claim, back gives its status and sources. */
export function claimFlashcards(topic: string, bundle: Bundle, allSources: LifeRecord[], existing: LifeRecord[]): LifeRecord[] {
  const carded = new Set(existing.map((card) => card.values.source));
  return [...bundle.known, ...bundle.uncertain].filter((claim) => !carded.has(`claim:${claim.id}`)).map((claim) => {
    const sources = claimSources(claim, allSources).map((source) => source.title);
    const settled = bundle.known.includes(claim);
    return {
      id: newLifeId('record'), title: claim.title.slice(0, 200), status: 'New', category: 'Concept', recurrence: 'Once', favorite: false, tags: ['research'], checklist: [], log: [], date: today(),
      values: {
        deck: topic.slice(0, 200), source: `claim:${claim.id}`, ...boundTo(claimText(claim)),
        front: `${topic}: what does the evidence say${claim.values.scope ? ` about ${claim.values.scope}` : ''}? Recall the claim, how settled it is, and why.`,
        back: [claim.title, `${settled ? 'Settled' : 'Uncertain'}: ${claim.status}${claim.values.confidence ? `, ${claim.values.confidence} confidence` : ''}.`, sources.length ? `Sources: ${sources.join('; ')}` : ''].filter(Boolean).join('\n\n'),
      },
    };
  });
}

/** Flashcards due today: new cards and cards whose next review date has come (suspended cards never). */
export function dueCards(cards: LifeRecord[], day = today(), annotations: readonly LifeRecord[] = []): LifeRecord[] {
  return drillCards(cards, annotations).filter((card) => card.status !== 'Suspended' && (card.status === 'New' || !card.date || card.date <= day));
}
