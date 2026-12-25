/**
 * ADR-009 (MODULO-214): Deterministic bitemporal Knowledge Graph filtering (`valid_at` world time
 * and `as_of` transaction/recorded time) and edge classification (`REFUTES`, `CONTRADICTED`,
 * `LOGOS_INFERRED`) for `<ChoraCanvas />`.
 */
import type { GraphData } from './GraphPicture';

export type AssertionStance = 'SUPPORTS' | 'REFUTES';
export type AssertionDerivationKind = 'EXTRACTED' | 'TABULAR_METRON' | 'LOGOS_INFERRED';

export interface BitemporalEntity {
  id: string;
  name: string;
  kind: string;
  kbId: string;
  decimalDivision?: string;
  cluster?: number;
  x?: number;
  y?: number;
}

export interface BitemporalAssertion {
  assertionId: string;
  subjectId: string;
  predicate: string;
  objectId: string;
  stance: AssertionStance;
  derivationKind: AssertionDerivationKind;
  originClusterId: string;
  /** World time start (ISO-8601), or null for unbounded start. */
  validFrom: string | null;
  /** World time end (ISO-8601), or null for ongoing. */
  validTo: string | null;
  /** Transaction time start (ISO-8601). */
  recordedAt: string;
  /** Transaction time end (ISO-8601), or null if still active belief. */
  supersededAt: string | null;
  /** Populated when `derivationKind === 'LOGOS_INFERRED'`. */
  logosReceiptId?: string | null;
}

export interface BitemporalKgData {
  kbId: string;
  entities: readonly BitemporalEntity[];
  assertions: readonly BitemporalAssertion[];
}

export type EdgeHighlightKind = 'normal' | 'refutes' | 'contradicted' | 'logos_inferred';

export interface ClassifiedBitemporalEdge {
  assertion: BitemporalAssertion;
  subjectName: string;
  objectName: string;
  isRefutes: boolean;
  isContradicted: boolean;
  isLogosInferred: boolean;
  highlight: EdgeHighlightKind;
}

export interface BitemporalFilterResult {
  validAt: string;
  asOf: string;
  visibleEntities: BitemporalEntity[];
  visibleAssertions: ClassifiedBitemporalEdge[];
  refutesEdges: ClassifiedBitemporalEdge[];
  contradictedEdges: ClassifiedBitemporalEdge[];
  logosInferredEdges: ClassifiedBitemporalEdge[];
  graph: GraphData;
}

function toEpochMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Checks whether a bitemporal assertion is visible at `(validAt, asOf)`:
 * - Transaction time (`as_of`): `recordedAt <= asOf` AND (`supersededAt === null` OR `supersededAt > asOf`)
 * - World time (`valid_at`): (`validFrom === null` OR `validFrom <= validAt`) AND (`validTo === null` OR `validTo >= validAt`)
 */
export function isAssertionVisibleAt(
  assertion: BitemporalAssertion,
  validAtIso: string,
  asOfIso: string,
): boolean {
  const validAt = toEpochMs(validAtIso);
  const asOf = toEpochMs(asOfIso);
  if (validAt === null || asOf === null) return false;

  const recordedAt = toEpochMs(assertion.recordedAt);
  if (recordedAt === null || recordedAt > asOf) return false;
  const supersededAt = toEpochMs(assertion.supersededAt);
  if (supersededAt !== null && supersededAt <= asOf) return false;

  const validFrom = toEpochMs(assertion.validFrom);
  if (validFrom !== null && validFrom > validAt) return false;
  const validTo = toEpochMs(assertion.validTo);
  if (validTo !== null && validTo < validAt) return false;

  return true;
}

/**
 * Collects deterministic sorted milestone ISO timestamps for scrubbing `valid_at` (world time)
 * and `as_of` (transaction time).
 */
export function collectBitemporalMilestones(data: BitemporalKgData): {
  validMilestones: string[];
  asOfMilestones: string[];
} {
  const validSet = new Set<string>();
  const asOfSet = new Set<string>();

  for (const a of data.assertions) {
    if (a.validFrom && toEpochMs(a.validFrom) !== null) validSet.add(a.validFrom);
    if (a.validTo && toEpochMs(a.validTo) !== null) validSet.add(a.validTo);
    if (a.recordedAt && toEpochMs(a.recordedAt) !== null) asOfSet.add(a.recordedAt);
    if (a.supersededAt && toEpochMs(a.supersededAt) !== null) asOfSet.add(a.supersededAt);
  }

  const sortIso = (values: Set<string>) =>
    [...values].sort((a, b) => (toEpochMs(a) ?? 0) - (toEpochMs(b) ?? 0) || a.localeCompare(b));

  const asOfMilestones = sortIso(asOfSet);
  const validMilestones = validSet.size > 0 ? sortIso(validSet) : [...asOfMilestones];
  return { validMilestones, asOfMilestones };
}

/**
 * Deterministically filters a bitemporal KG snapshot at `(validAt, asOf)`, detects `REFUTES`,
 * `CONTRADICTED` (`SUPPORTS` + `REFUTES` collision on the same `(subject, predicate, object)`),
 * and `LOGOS_INFERRED` edges, and produces a `<ChoraCanvas />`-compatible `GraphData` layout.
 */
export function filterBitemporalKg(
  data: BitemporalKgData,
  validAt: string,
  asOf: string,
): BitemporalFilterResult {
  const entityById = new Map<string, BitemporalEntity>();
  for (const entity of data.entities) entityById.set(entity.id, entity);

  const activeAssertions = data.assertions.filter(
    (a) => entityById.has(a.subjectId) && entityById.has(a.objectId) && isAssertionVisibleAt(a, validAt, asOf),
  );

  // Detect INV-02 contradictions: same (subject, predicate, object) with both SUPPORTS and REFUTES.
  const stanceMap = new Map<string, { supports: boolean; refutes: boolean }>();
  for (const a of activeAssertions) {
    const key = `${a.subjectId}\0${a.predicate}\0${a.objectId}`;
    const entry = stanceMap.get(key) ?? { supports: false, refutes: false };
    if (a.stance === 'SUPPORTS') entry.supports = true;
    if (a.stance === 'REFUTES') entry.refutes = true;
    stanceMap.set(key, entry);
  }

  const visibleAssertions: ClassifiedBitemporalEdge[] = activeAssertions.map((assertion) => {
    const key = `${assertion.subjectId}\0${assertion.predicate}\0${assertion.objectId}`;
    const stances = stanceMap.get(key);
    const isContradicted = Boolean(stances?.supports && stances?.refutes);
    const isRefutes = assertion.stance === 'REFUTES';
    const isLogosInferred = assertion.derivationKind === 'LOGOS_INFERRED';
    const highlight: EdgeHighlightKind = isContradicted
      ? 'contradicted'
      : isRefutes
        ? 'refutes'
        : isLogosInferred
          ? 'logos_inferred'
          : 'normal';

    return {
      assertion,
      subjectName: entityById.get(assertion.subjectId)?.name ?? assertion.subjectId,
      objectName: entityById.get(assertion.objectId)?.name ?? assertion.objectId,
      isRefutes,
      isContradicted,
      isLogosInferred,
      highlight,
    };
  });

  const activeEntityIds = new Set<string>();
  const degree = new Map<string, number>();
  for (const edge of visibleAssertions) {
    activeEntityIds.add(edge.assertion.subjectId);
    activeEntityIds.add(edge.assertion.objectId);
    degree.set(edge.assertion.subjectId, (degree.get(edge.assertion.subjectId) ?? 0) + 1);
    degree.set(edge.assertion.objectId, (degree.get(edge.assertion.objectId) ?? 0) + 1);
  }

  const visibleEntities = data.entities.filter((entity) => activeEntityIds.has(entity.id));
  const indexById = new Map<string, number>();
  visibleEntities.forEach((entity, idx) => indexById.set(entity.id, idx));

  const positions = new Float32Array(visibleEntities.length * 2);
  const sizes = new Float32Array(visibleEntities.length);
  const clusters = new Uint32Array(visibleEntities.length);
  const names: string[] = [];

  visibleEntities.forEach((entity, idx) => {
    const angle = idx * 2.399963;
    const radius = Math.sqrt(idx + 1) * 18;
    positions[idx * 2] = entity.x ?? Math.cos(angle) * radius;
    positions[idx * 2 + 1] = entity.y ?? Math.sin(angle) * radius;
    sizes[idx] = Math.max(1, (degree.get(entity.id) ?? 0) + 1);
    clusters[idx] = entity.cluster ?? 0;
    names.push(entity.name);
  });

  const edgeNodes: number[] = [];
  for (const edge of visibleAssertions) {
    const from = indexById.get(edge.assertion.subjectId);
    const to = indexById.get(edge.assertion.objectId);
    if (from !== undefined && to !== undefined) {
      edgeNodes.push(from, to);
    }
  }

  return {
    validAt,
    asOf,
    visibleEntities,
    visibleAssertions,
    refutesEdges: visibleAssertions.filter((e) => e.isRefutes),
    contradictedEdges: visibleAssertions.filter((e) => e.isContradicted),
    logosInferredEdges: visibleAssertions.filter((e) => e.isLogosInferred),
    graph: {
      positions,
      edges: Uint32Array.from(edgeNodes),
      sizes,
      clusters,
      names,
    },
  };
}
