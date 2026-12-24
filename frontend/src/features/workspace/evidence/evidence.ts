import { authenticatedRequest } from '../../../services/authenticatedRequest';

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

export const evidenceApi = {
  find: async (claim: string, area: string): Promise<{ mayCheck: boolean; card: Evidence | null }> =>
    (await request(`?${new URLSearchParams({ claim, area })}`)).json(),
  check: async (claim: string, area: string): Promise<Evidence> =>
    (await request('/checks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim, area }) })).json(),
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

/** The lines `claim: …` and `area: …` of a block. The backend reads them in the same way. */
export function parseEvidenceFence(source: string): { claim: string; area: string } {
  const found = { claim: '', area: '' };
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*(claim|area):(.*)$/.exec(line);
    if (match) found[match[1] as 'claim' | 'area'] = match[2].trim();
  }
  return found;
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
