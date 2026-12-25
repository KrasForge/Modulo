import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { KbCustodyClass } from '../../knowledge/kbWikiSync';

export interface PdfBboxLocator {
  schema?: 'locator.v1';
  kind?: 'pdf' | 'utf8' | 'html' | 'audio';
  page?: number;
  /** PDF bounding box `[x0, y0, x1, y1]` (normalized `0..1` or PDF page points). */
  bbox?: [number, number, number, number];
  pageWidth?: number;
  pageHeight?: number;
  byteStart?: number;
  byteEnd?: number;
  charStart?: number;
  charEnd?: number;
  sha256?: string;
}

export interface Citation {
  pubId: string;
  sourceKey: string;
  title: string | null;
  url: string | null;
  publisher: string | null;
  revision: number;
  recordedAt: string;
  stance: 'supports' | 'refutes' | null;
  /** Offsets in the document, in Unicode code points. */
  startChar: number;
  endChar: number;
  before: string;
  quote: string;
  after: string;
  /** Domain III v2.2 INV-03 origin collapsing & locator.v1 fields (optional for backward compatibility). */
  originOrg?: string | null;
  parentOrg?: string | null;
  originKind?: 'primary' | 'wire_reprint' | 'affiliated_subsidiary' | 'secondary' | 'unknown';
  wireAgency?: string | null;
  retracted?: boolean;
  retractionNotice?: string | null;
  locator?: PdfBboxLocator | null;
  vintageDate?: string | null;
  degradedNumeracy?: boolean;
  honestyMissing?: string[];
}

/** What Noesis finds for the claim now, when that is not what the card shows. */
export interface EvidenceChange {
  at: string;
  recordedAt: string | null;
  verdict: string | null;
  effectiveOrigins: number | null;
  gone: string[];
  added: number;
  problem: string | null;
}

/** A claim with the evidence it was checked against (backend: com.modulo.evidence). */
export interface Evidence {
  bundleSha256: string;
  claim: string;
  area: string;
  verdict: string;
  reason: string;
  effectiveOrigins: number;
  minIndependentOrigins: number;
  recordedAt: string;
  contradictions: number;
  missing: string[];
  citations: Citation[];
  change: EvidenceChange | null;
  /** Domain III v2.2 epistemic origin/vintage/honesty metadata (optional for backward compatibility). */
  vintageDate?: string | null;
  reprintsCollapsed?: number;
  abstainReason?: string | null;
  retractedOrigin?: boolean;
  degradedNumeracy?: boolean;
  /** ADR-009 multi-corpus KB routing & custody metadata (optional for backward compatibility). */
  kbId?: string | null;
  assertionId?: string | null;
  custodyClass?: KbCustodyClass | null;
}

export interface Vintages {
  fromRecordedAt: string;
  toRecordedAt: string;
  fromVerdict: string;
  toVerdict: string | null;
  fromOrigins: number;
  toOrigins: number | null;
  added: number;
  documents: { sourceKey: string; title: string | null; change: string; fromRevision: number | null; toRevision: number | null; diff: string[] }[];
}

export interface AffectedNote {
  noteId: number;
  title: string | null;
  claim: string;
  area: string;
  change: EvidenceChange;
}

/** A claim that Noesis neither supports nor refutes (ABSTAIN), and the notes that have it. */
export interface Unanswered { claim: string; area: string; reason: string; missing: string[]; recordedAt: string; change: EvidenceChange | null; notes: { noteId: number; title: string | null }[] }

const MESSAGES: Record<string, string> = {
  EvidenceNotAvailable: 'Only the account that is set up as reviewer can ask Noesis.',
  EvidenceMoved: 'The evidence changed during the check. Check again.',
  EvidenceInvalid: 'Noesis sent evidence that does not match its own digests. It was not saved.',
  EvidenceTooLarge: 'The cited documents are too large to be saved.',
  EvidenceRefused: 'Noesis did not accept the claim. Write it as one plain sentence, and check the area.',
  EvidenceUnavailable: 'Noesis cannot be reached. Try again later.',
  SpanNotFound: 'None of your checked claims has this document, or it has no such passage.',
  InvalidClaim: 'A claim has 1 to 2000 characters.',
};

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await authenticatedRequest(`/api/evidence${path}`, init);
  if (!response.ok) {
    const { code } = await response.json().catch(() => ({})) as { code?: string };
    throw new Error(MESSAGES[code ?? ''] ?? 'The evidence could not be loaded. Try again.');
  }
  return response;
}

export interface EvidenceKbRouting {
  kbId?: string;
  assertionId?: string;
}

export interface ParsedEvidenceFence {
  claim: string;
  area: string;
  kbId?: string;
  assertionId?: string;
}

export const evidenceApi = {
  find: async (claim: string, area: string, routing?: EvidenceKbRouting): Promise<{ mayCheck: boolean; card: Evidence | null }> => {
    const params = new URLSearchParams({ claim, area });
    if (routing?.kbId) params.set('kb_id', routing.kbId);
    if (routing?.assertionId) params.set('assertion_id', routing.assertionId);
    return (await request(`?${params}`)).json();
  },
  check: async (claim: string, area: string, routing?: EvidenceKbRouting): Promise<Evidence> => {
    const body: Record<string, string> = { claim, area };
    if (routing?.kbId) body.kb_id = routing.kbId;
    if (routing?.assertionId) body.assertion_id = routing.assertionId;
    return (await request('/checks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  },
  affected: async (): Promise<AffectedNote[]> => {
    const answer = await (await request('/affected-notes')).json();
    return Array.isArray(answer?.notes) ? answer.notes : []; // the panel is in every note, and must not break it
  },
  unanswered: async (): Promise<Unanswered[]> => (await (await request('/unanswered')).json()).claims ?? [],
  span: async (publication: string, start: number, end: number): Promise<Citation> =>
    (await request(`/spans?${new URLSearchParams({ publication, start: String(start), end: String(end) })}`)).json(),
  compare: async (sha256: string): Promise<Vintages> => (await request(`/bundles/${sha256}/diff`)).json(),
  bundle: async (sha256: string): Promise<Blob> => (await request(`/bundles/${sha256}`)).blob(),
};

/**
 * Parses `claim:`, `area:`, and ADR-009 `kb_id:` / `assertion_id:` lines from a `noesis-evidence` block.
 * Optional `kbId` and `assertionId` keys are omitted when absent for backward compatibility.
 */
export function parseEvidenceFence(source: string): ParsedEvidenceFence {
  const found: ParsedEvidenceFence = { claim: '', area: '' };
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*(claim|area|kb_id|assertion_id):(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    const value = match[2].trim();
    if (key === 'claim') found.claim = value;
    else if (key === 'area') found.area = value;
    else if (key === 'kb_id' && value) found.kbId = value;
    else if (key === 'assertion_id' && value) found.assertionId = value;
  }
  return found;
}

/** Builds a Knowledge Hub navigation route targeting a specific Noesis KB (and optional assertion). */
export function buildKbEvidenceRoute(kbId: string, assertionId?: string): string {
  const params = new URLSearchParams({ kb: kbId });
  if (assertionId) params.set('assertion', assertionId);
  return `information-intake?${params}`;
}

/** Canonical address URI for a KB-scoped bitemporal assertion. */
export function kbAssertionAddress(kbId: string, assertionId?: string): string {
  return assertionId ? `noesis://kb/${kbId}/assertion/${assertionId}` : `noesis://kb/${kbId}`;
}

/** `2026-01-02T03:04:05.123456Z` as `2026-01-02 03:04 UTC`. */
export const recorded = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;

export function describeChange(change: EvidenceChange, verdict?: string): string {
  if (change.verdict === null) return 'Noesis could not check this claim lately.';
  const parts: string[] = [];
  if (change.verdict !== verdict) parts.push(`the verdict is now ${change.verdict}`);
  if (change.gone.length) parts.push(`${change.gone.length} cited ${change.gone.length === 1 ? 'passage no longer counts' : 'passages no longer count'}`);
  if (change.added) parts.push(`${change.added} new ${change.added === 1 ? 'source' : 'sources'}`);
  return `The evidence changed: ${parts.join(', ')}.`;
}
