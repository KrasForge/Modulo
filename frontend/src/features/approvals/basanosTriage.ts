import type { InboxCard } from './inboxCards';

export const BASANOS_FINDING_TRIAGE_PLUGIN_ID = 'inbox.basanos_finding_triage';

export type BasanosSubstrate =
  | 'evm_protocol'
  | 'systems_native'
  | 'app_service'
  | 'infra_policy'
  | 'supply_chain';

export type BasanosLeadDecision = 'prioritize' | 'defer';

export type TlpLevel = 'clear' | 'green' | 'amber' | 'amber+strict' | 'red';

const TLP_LATTICE: readonly TlpLevel[] = ['clear', 'green', 'amber', 'amber+strict', 'red'];

export interface BasanosLeadCandidate {
  id: string;
  file?: string;
  line?: number;
  symbol?: string;
  summary?: string;
}

export interface BasanosLeadCluster {
  id: string;
  title: string;
  substrate?: string;
  severityHint?: string;
  laneConvergence?: number;
  defaultAction: BasanosLeadDecision;
  candidates: BasanosLeadCandidate[];
}

export interface BasanosLeadsCheckpointPayload {
  engagement: string;
  phase: string;
  tlp?: TlpLevel;
  substrates: string[];
  estimatedCompute?: {
    p5Minutes?: number;
    p6Minutes?: number;
  };
  openPoints: string[];
  clusters: BasanosLeadCluster[];
}

export interface BasanosFindingPayload {
  engagement: string;
  findingId?: string;
  severity?: string;
  cvss4?: string;
  rubric?: string;
  substrate?: string;
  tlp?: TlpLevel;
  openPoints: string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((s) => s.trim());
}

/** Normalizes a TLP marking (accepting `TLP:*` prefixes and legacy `WHITE`). Returns null if invalid. */
export function normalizeTlpMarking(raw: unknown): TlpLevel | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith('tlp:')) value = value.slice(4).trim();
  if (value === 'white') value = 'clear';
  return TLP_LATTICE.includes(value as TlpLevel) ? (value as TlpLevel) : null;
}

/** Formats a normalized TLP marking for display (`TLP:CLEAR`, `TLP:RED`, etc.). */
export function formatTlpBadge(tlp: TlpLevel): string {
  return `TLP:${tlp.toUpperCase()}`;
}

/**
 * ADR-0015 (`BASANOS-250`) fail-closed client parity helper mirroring `BasanosDisclosureGuard`:
 * returns `true` (blocked) for `TLP:RED` under every feed ceiling, for invalid/missing markings,
 * or whenever `rank(findingTlp) > rank(feedCeilingTlp)`.
 */
export function isTlpDisclosureBlocked(findingTlp: unknown, feedCeilingTlp: unknown): boolean {
  const finding = normalizeTlpMarking(findingTlp);
  const ceiling = normalizeTlpMarking(feedCeilingTlp);
  if (!finding || !ceiling) return true;
  if (finding === 'red' || ceiling === 'red') return true;
  return TLP_LATTICE.indexOf(finding) > TLP_LATTICE.indexOf(ceiling);
}

/** Whether a typed Inbox card belongs to `inbox.basanos_finding_triage`. */
export function isBasanosTriageCard(card: InboxCard): boolean {
  return card.kind === 'security_finding_triage';
}

/** Whether a Basanos triage card is a `p4` `--leads-only` clustered `exploit-candidates.json` checkpoint. */
export function isBasanosLeadsCheckpointCard(card: InboxCard): boolean {
  if (!isBasanosTriageCard(card)) return false;
  const payload = asRecord(card.payload);
  if (!payload) return false;
  if (payload.leadsOnly === true) return true;
  if (asString(payload.mode)?.toLowerCase() === 'leads_only') return true;
  if (asString(payload.checkpoint)?.toLowerCase() === 'p4_leads_only') return true;
  if (asString(payload.schema) === 'basanos.leads-checkpoint/v1') return true;
  return Array.isArray(payload.clusters) && payload.clusters.length > 0;
}

export function parseBasanosLeadsPayload(card: InboxCard): BasanosLeadsCheckpointPayload | null {
  if (!isBasanosLeadsCheckpointCard(card)) return null;
  const payload = asRecord(card.payload) ?? {};
  const rawClusters = Array.isArray(payload.clusters) ? payload.clusters : [];
  const clusters: BasanosLeadCluster[] = rawClusters
    .map((entry, index): BasanosLeadCluster | null => {
      const rec = asRecord(entry);
      if (!rec) return null;
      const id = asString(rec.id) ?? `CL-${index + 1}`;
      const title = asString(rec.title) ?? `Lead cluster ${index + 1}`;
      const rawCandidates = Array.isArray(rec.candidates) ? rec.candidates : [];
      const candidates: BasanosLeadCandidate[] = rawCandidates
        .map((cand, candIdx): BasanosLeadCandidate | null => {
          const candRec = asRecord(cand);
          if (!candRec) return null;
          return {
            id: asString(candRec.id) ?? `${id}-C${candIdx + 1}`,
            file: asString(candRec.file),
            line: asNumber(candRec.line),
            symbol: asString(candRec.symbol),
            summary: asString(candRec.summary),
          };
        })
        .filter((cand): cand is BasanosLeadCandidate => cand !== null);
      const severityHint = asString(rec.severityHint ?? rec.severity_hint ?? rec.severity);
      const explicitAction = asString(rec.defaultAction ?? rec.default_action)?.toLowerCase();
      const defaultAction: BasanosLeadDecision =
        explicitAction === 'defer' || (explicitAction !== 'prioritize' && severityHint?.toLowerCase() === 'low')
          ? 'defer'
          : 'prioritize';
      return {
        id,
        title,
        substrate: asString(rec.substrate),
        severityHint,
        laneConvergence: asNumber(rec.laneConvergence ?? rec.lane_convergence),
        defaultAction,
        candidates,
      };
    })
    .filter((cluster): cluster is BasanosLeadCluster => cluster !== null);

  const compute = asRecord(payload.estimatedCompute ?? payload.estimated_compute);
  const p5Minutes = compute ? asNumber(compute.p5Minutes ?? compute.p5_minutes) : undefined;
  const p6Minutes = compute ? asNumber(compute.p6Minutes ?? compute.p6_minutes) : undefined;

  return {
    engagement: asString(payload.engagement) ?? card.externalId,
    phase: asString(payload.phase) ?? 'p4_manual_review',
    tlp: normalizeTlpMarking(payload.tlp) ?? undefined,
    substrates: asStringList(payload.substrates),
    estimatedCompute:
      p5Minutes !== undefined || p6Minutes !== undefined ? { p5Minutes, p6Minutes } : undefined,
    openPoints: asStringList(payload.openPoints ?? payload.open_points),
    clusters,
  };
}

export function parseBasanosFindingPayload(card: InboxCard): BasanosFindingPayload {
  const payload = asRecord(card.payload) ?? {};
  return {
    engagement: asString(payload.engagement) ?? card.externalId,
    findingId: asString(payload.findingId ?? payload.finding_id),
    severity: asString(payload.severity),
    cvss4: asString(payload.cvss4 ?? payload.cvss_4),
    rubric: asString(payload.rubric),
    substrate: asString(payload.substrate),
    tlp: normalizeTlpMarking(payload.tlp) ?? undefined,
    openPoints: asStringList(payload.openPoints ?? payload.open_points),
  };
}
