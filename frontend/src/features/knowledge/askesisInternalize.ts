import { useSyncExternalStore } from 'react';
import { boundTo } from '../workspace/drills/drillSources';
import type { Evidence, PdfBboxLocator } from '../workspace/evidence/evidence';
import { collapseOrigins } from '../workspace/evidence/originCollapse';
import { newLearningRecord } from '../workspace/learningTools';
import type { LifeRecord } from '../workspace/lifeStore';
import { dayKey } from '../workspace/noteDates';
import { spanAddress } from '../workspace/shell/omnibar';
import { deviceDocuments } from '../../services/deviceDocuments';
import { orderedDeviceWriter } from '../../services/deviceDocumentWriter';
import { claimLegacyDeviceValue } from '../../services/legacy/legacyDeviceTransfer';

export interface AskesisFsrsSchedule {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  intervalDays: number;
  state: 'new' | 'learning' | 'review';
}

export interface AskesisCardSource {
  bundleSha256: string;
  claim: string;
  verdict: string;
  originOrg?: string;
  publisher?: string | null;
  spanAddress?: string;
  locator?: PdfBboxLocator | null;
  recordedAt: string;
  vintageDate?: string | null;
}

export interface AskesisFsrsCard {
  id: string;
  kind: 'fsrs_card';
  status: 'draft';
  deck: string;
  front: string;
  back: string;
  fsrs: AskesisFsrsSchedule;
  source: AskesisCardSource;
  decimalPacks: string[];
  createdAt: string;
}

export interface AskesisBrierForecastCard {
  id: string;
  kind: 'brier_forecast';
  status: 'draft';
  question: string;
  initialProbability: number;
  resolutionCriteria: string;
  resolveBy: string;
  source: Pick<AskesisCardSource, 'bundleSha256' | 'claim' | 'verdict' | 'recordedAt' | 'vintageDate'>;
  decimalPacks: string[];
  createdAt: string;
}

export type AskesisDraftItem = AskesisFsrsCard | AskesisBrierForecastCard;

export interface InternalizeOptions {
  deck?: string;
  includeBrierForecast?: boolean;
  forecastProbability?: number;
  resolveByDays?: number;
  decimalPacks?: readonly string[];
  now?: Date;
}

export interface InternalizeResult {
  fsrsCards: AskesisFsrsCard[];
  forecastCards: AskesisBrierForecastCard[];
  items: AskesisDraftItem[];
  skippedRetractedCount: number;
}

export interface StageDraftHookPayload {
  target: 'askesis_draft_queue';
  bundleSha256: string;
  items: AskesisDraftItem[];
}

export type StageDraftHook = (payload: StageDraftHookPayload) => Promise<void> | void;

const DRAFT_QUEUE_STORAGE_KEY = 'modulo-askesis-draft-queue-v1';
export const ASKESIS_DRAFTS_EVENT = 'modulo:askesis-drafts-changed';

/** Standard Brier score `(p - o)^2` where `p` is probability in [0, 1] and `o` is 0 or 1. */
export function computeBrierScore(probability: number, outcome: 0 | 1): number {
  const clamped = Math.max(0, Math.min(1, probability));
  return Number(((clamped - outcome) ** 2).toFixed(6));
}

function defaultProbabilityForVerdict(verdict: string): number {
  switch (verdict.toUpperCase()) {
    case 'SUPPORTED': return 0.75;
    case 'REFUTED': return 0.2;
    default: return 0.5;
  }
}

function makeDraftId(prefix: 'fsrs' | 'brier', sha: string, suffix: string): string {
  const shortSha = (sha || 'local').slice(0, 10);
  return `${prefix}-${shortSha}-${suffix}`;
}

/**
 * Distills a verified `noesis-evidence` bundle/card into atomic Askesis FSRS spaced-repetition
 * cards (with primary origin & `spanAddress` / `locator.v1` links) and an optional Brier-scored
 * calibration forecast card. Retracted citations are excluded from recall facts.
 */
export function internalizeEvidenceToAskesis(
  evidence: Evidence,
  options: InternalizeOptions = {},
): InternalizeResult {
  const now = options.now ?? new Date();
  const createdAt = now.toISOString();
  const summary = collapseOrigins(evidence.citations, evidence);
  const deck = (options.deck?.trim() || (evidence.area ? `Noesis · ${evidence.area}` : 'Noesis Evidence')).slice(0, 160);
  const decimalPacks = options.decimalPacks && options.decimalPacks.length > 0
    ? [...new Set(options.decimalPacks.map((pack) => pack.toLowerCase()))]
    : ['d010'];

  const nonRetractedGroups = summary.groups.filter((group) => !group.retracted);
  const skippedRetractedCount = summary.groups.length - nonRetractedGroups.length;

  const fsrsCards: AskesisFsrsCard[] = [];
  const defaultFsrs: AskesisFsrsSchedule = {
    stability: 0.4,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    intervalDays: 0,
    state: 'new',
  };

  // 1. Atomic claim-level FSRS card (skipped if the entire evidence bundle is retracted_origin with no valid origins).
  const isRetractedOnly = Boolean(
    (evidence.retractedOrigin || evidence.abstainReason === 'retracted_origin') && nonRetractedGroups.length === 0,
  );
  if (!isRetractedOnly) {
    const originList = nonRetractedGroups.map((g) => g.originOrg).join(', ') || `${summary.independentOrigins} independent origins`;
    const leadQuote = nonRetractedGroups[0]?.primary.quote;
    const verdictLabel = evidence.verdict || 'ABSTAIN';
    const backLines = [
      `Verdict: ${verdictLabel} (${summary.independentOrigins} independent ${summary.independentOrigins === 1 ? 'origin' : 'origins'}${summary.vintageDate ? `, vintage ${summary.vintageDate}` : ''}).`,
      leadQuote ? `Evidence: "${leadQuote}" (${originList})` : `Origins: ${originList}`,
    ];
    fsrsCards.push({
      id: makeDraftId('fsrs', evidence.bundleSha256, 'claim'),
      kind: 'fsrs_card',
      status: 'draft',
      deck,
      front: `What is the verified epistemic verdict and primary basis for: "${evidence.claim}"?`,
      back: backLines.join('\n'),
      fsrs: { ...defaultFsrs },
      source: {
        bundleSha256: evidence.bundleSha256,
        claim: evidence.claim,
        verdict: verdictLabel,
        originOrg: nonRetractedGroups[0]?.originOrg,
        spanAddress: nonRetractedGroups[0]
          ? spanAddress(nonRetractedGroups[0].primary.pubId, nonRetractedGroups[0].primary.startChar, nonRetractedGroups[0].primary.endChar)
          : undefined,
        locator: nonRetractedGroups[0]?.primary.locator ?? null,
        recordedAt: evidence.recordedAt,
        vintageDate: summary.vintageDate,
      },
      decimalPacks,
      createdAt,
    });
  }

  // 2. Atomic span-level FSRS card per non-retracted canonical origin group.
  const seenSpanKeys = new Set<string>();
  nonRetractedGroups.forEach((group, index) => {
    const primary = group.primary;
    const spanKey = `${primary.pubId}:${primary.startChar}:${primary.endChar}`;
    if (seenSpanKeys.has(spanKey) || !primary.quote.trim()) return;
    seenSpanKeys.add(spanKey);

    const address = spanAddress(primary.pubId, primary.startChar, primary.endChar);
    const stancePhrase = primary.stance === 'refutes' ? 'refute' : 'support';
    fsrsCards.push({
      id: makeDraftId('fsrs', evidence.bundleSha256, `span-${index + 1}`),
      kind: 'fsrs_card',
      status: 'draft',
      deck,
      front: `Which primary finding from ${group.originOrg}${primary.title ? ` (${primary.title})` : ''} helps ${stancePhrase} "${evidence.claim}"?`,
      back: `${primary.quote.trim()}\n— ${group.originOrg}${primary.publisher && primary.publisher !== group.originOrg ? ` via ${primary.publisher}` : ''} [${address}]`,
      fsrs: { ...defaultFsrs },
      source: {
        bundleSha256: evidence.bundleSha256,
        claim: evidence.claim,
        verdict: evidence.verdict,
        originOrg: group.originOrg,
        publisher: primary.publisher,
        spanAddress: address,
        locator: primary.locator ?? null,
        recordedAt: primary.recordedAt || evidence.recordedAt,
        vintageDate: summary.vintageDate,
      },
      decimalPacks,
      createdAt,
    });
  });

  // 3. Optional Brier-scored calibration forecast card.
  const forecastCards: AskesisBrierForecastCard[] = [];
  const includeForecast = options.includeBrierForecast ?? true;
  if (includeForecast) {
    const resolveDays = options.resolveByDays ?? 30;
    const resolveDate = new Date(now.getTime() + resolveDays * 86_400_000);
    const prob = options.forecastProbability !== undefined && Number.isFinite(options.forecastProbability)
      ? Math.max(0.01, Math.min(0.99, options.forecastProbability))
      : defaultProbabilityForVerdict(evidence.verdict);
    forecastCards.push({
      id: makeDraftId('brier', evidence.bundleSha256, 'forecast'),
      kind: 'brier_forecast',
      status: 'draft',
      question: `Will primary evidence still uphold "${evidence.claim}" on re-audit by ${dayKey(resolveDate)}?`,
      initialProbability: prob,
      resolutionCriteria: `Resolve 1 if Noesis /audit-drift verifies SUPPORTED (>= ${evidence.minIndependentOrigins} independent non-retracted origins) without material vintage revision; 0 otherwise.`,
      resolveBy: dayKey(resolveDate),
      source: {
        bundleSha256: evidence.bundleSha256,
        claim: evidence.claim,
        verdict: evidence.verdict,
        recordedAt: evidence.recordedAt,
        vintageDate: summary.vintageDate,
      },
      decimalPacks,
      createdAt,
    });
  }

  return {
    fsrsCards,
    forecastCards,
    items: [...fsrsCards, ...forecastCards],
    skippedRetractedCount,
  };
}

/** Converts an Askesis FSRS draft card into a Modulo `flashcards-spaced-repetition` LifeRecord. */
export function toFlashcardLifeRecord(card: AskesisFsrsCard, now = new Date()): LifeRecord {
  return {
    ...newLearningRecord('Draft', 'Askesis'),
    title: card.front.slice(0, 200),
    date: dayKey(now),
    tags: [...card.decimalPacks, 'askesis-draft'],
    values: {
      front: card.front,
      back: card.back,
      deck: card.deck,
      source: `evidence:${card.source.bundleSha256}`,
      spanAddress: card.source.spanAddress ?? '',
      originOrg: card.source.originOrg ?? '',
      stability: String(card.fsrs.stability),
      difficulty: String(card.fsrs.difficulty),
      intervalDays: String(card.fsrs.intervalDays),
      reps: String(card.fsrs.reps),
      lapses: String(card.fsrs.lapses),
      ...boundTo(card.back),
    },
  };
}

// ── Non-destructive Askesis Draft Queue Store ────────────────────────────────

let draftQueue: readonly AskesisDraftItem[] = [];
let queueLoaded = false;
let clearedBeforeLoad = false;
const queueListeners = new Set<() => void>();
const storeDraftQueue = orderedDeviceWriter(DRAFT_QUEUE_STORAGE_KEY);

/** Resolves once the queue stored on this device has been added to the one in memory. */
export const askesisDraftQueueLoaded: Promise<void> = loadDraftQueue();

async function loadDraftQueue(): Promise<void> {
  let saved: readonly AskesisDraftItem[] = [];
  try {
    const documents = deviceDocuments();
    const stored = await documents.get<unknown>(DRAFT_QUEUE_STORAGE_KEY)
      ?? await claimLegacyDeviceValue(DRAFT_QUEUE_STORAGE_KEY, DRAFT_QUEUE_STORAGE_KEY, documents, (raw) => {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : undefined;
      });
    if (Array.isArray(stored)) saved = stored as AskesisDraftItem[];
  } catch {
    // Unreadable device storage: start with what is in memory.
  }
  queueLoaded = true;
  const inMemory = new Set(draftQueue.map((item) => item.id));
  const restored = clearedBeforeLoad ? [] : saved.filter((item) => !inMemory.has(item.id));
  if (restored.length || draftQueue.length || clearedBeforeLoad) saveDraftQueue([...draftQueue, ...restored]);
}

function saveDraftQueue(next: readonly AskesisDraftItem[]) {
  draftQueue = next;
  if (queueLoaded) void storeDraftQueue(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ASKESIS_DRAFTS_EVENT, { detail: { count: next.length } }));
  }
  for (const listener of queueListeners) listener();
}

export function getAskesisDraftQueue(): readonly AskesisDraftItem[] {
  return draftQueue;
}

export function clearAskesisDraftQueue(): void {
  if (!queueLoaded) clearedBeforeLoad = true;
  saveDraftQueue([]);
}

/**
 * Stages generated Askesis FSRS and Brier cards non-destructively into the Knowledge draft queue
 * (deduplicating by item id without modifying active study decks) and invokes an optional
 * `stageDraftHook` (e.g., `modulo/stage_draft` or `KnowledgeProvider` callback) when provided.
 */
export async function stageAskesisDrafts(
  items: readonly AskesisDraftItem[],
  options: { bundleSha256?: string; stageDraftHook?: StageDraftHook } = {},
): Promise<{ staged: number; totalQueued: number }> {
  const existingIds = new Set(draftQueue.map((item) => item.id));
  const fresh = items.filter((item) => !existingIds.has(item.id));
  const next = [...fresh, ...draftQueue];
  saveDraftQueue(next);
  if (options.stageDraftHook && items.length > 0) {
    await options.stageDraftHook({
      target: 'askesis_draft_queue',
      bundleSha256: options.bundleSha256 ?? items[0].source.bundleSha256,
      items: [...items],
    });
  }
  return { staged: fresh.length, totalQueued: next.length };
}

export function useAskesisDraftQueue(): readonly AskesisDraftItem[] {
  return useSyncExternalStore(
    (listener) => {
      queueListeners.add(listener);
      return () => { queueListeners.delete(listener); };
    },
    getAskesisDraftQueue,
    getAskesisDraftQueue,
  );
}
