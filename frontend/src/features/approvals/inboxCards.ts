import { authenticatedRequest } from '../../services/authenticatedRequest';

export type CardOutcome = 'APPROVED' | 'REJECTED' | 'MERGED' | 'WAIVED';

/** One decision another system waits for (backend: com.modulo.inbox). */
export interface InboxCard {
  id: string;
  source: string;
  externalId: string;
  kind: string;
  title: string;
  summary: string;
  artifactRef: string;
  /** Digest of exactly what is shown here; the decision is bound to it. */
  artifactSha256: string;
  payload: Record<string, unknown>;
  revision: number;
  state: string;
  createdAt: string;
  updatedAt: string;
}

/** What became of a decision in the system it was for; null when that system is not told. */
export interface CardReceipt {
  id: string;
  outcome?: CardOutcome;
  artifactSha256?: string;
  envelope?: Record<string, unknown>;
  delivery: { state: 'PENDING' | 'DELIVERED' | 'REFUSED'; error: string | null } | null;
}

/** A card can allow less than its kind does. */
export function offeredOutcomes(card: InboxCard, ofKind: CardOutcome[]): CardOutcome[] {
  const actions = card.payload.actions;
  return Array.isArray(actions) ? ofKind.filter((outcome) => actions.includes(outcome)) : ofKind;
}

export const KIND_LABELS: Record<string, string> = {
  entity_match: 'Entity match',
  claim_conflict: 'Claim conflict',
  circuit_tripped: 'Circuit tripped',
  large_backfill: 'Large backfill',
  protocol_promotion: 'Protocol promotion',
  fab_release: 'Fabrication release',
  security_finding_triage: 'Security finding',
  effect_release: 'Effect release',
  workflow_gate: 'Workflow question',
  run_failed: 'Failed run',
  agent_proposal: 'Agent proposal',
  layout_review: 'Layout review',
  simulation_card: 'Failed simulation',
  operational_alert: 'Alert',
  wiki_sync: 'Wiki sync',
  agent_anomaly: 'Agent anomaly',
  domain_i_alpha_review: 'Domain I alpha review',
  domain_iv_signoff: 'Domain IV hardware sign-off',
  enclave_purge_order: 'Enclave purge order',
  oikos_rollout_gate: 'Oikos rollout gate',
  chora_missing_params: 'Chora missing parameters',
  job_application_preview: 'Job application',
  career_standing_permission: 'Standing permission',
  career_takeover: 'Browser needs you',
};

/** Sent to the window after a decision, so that the number at the inbox follows. */
export const INBOX_DECIDED = 'modulo:inbox-decided';

const MESSAGES: Record<string, string> = {
  ArtifactDrift: 'It changed after this page was loaded, so nothing was decided. Review the current version.',
  ArtifactUnverifiable: 'The system it came from could not confirm that it is unchanged, so nothing was decided. Try again later.',
  CardAlreadyResolved: 'It was already decided differently.',
  CardWithdrawn: 'The system it came from no longer needs this decision.',
  SigningNotConfigured: 'This server has no signing key for decisions. An operator has to set one up.',
  SignatureTampered: 'The signed decision envelope failed Ed25519 integrity verification.',
  InvalidLeadSelection: 'Lead selection is invalid: a lead cannot be both prioritized and deferred.',
  UnknownLeadId: 'One or more selected lead IDs do not match this checkpoint artifact.',
  TlpCeilingViolation: 'Disclosure blocked: one or more findings exceed the target feed TLP ceiling.',
  KeylessCustodyViolation: 'Promotion bundle blocked: keyless research plane forbids private keys, mnemonics, EOA secrets, or relay credentials.',
  CustodyBlockedAuditScope: 'Promotion bundle blocked: target matches an engagement_airgap client audit scope.',
  InvalidDomainIAlphaReview: 'Invalid Domain I alpha-promotion payload.',
  NdaPdkCustodyViolation: 'Hardware sign-off export blocked (SAB-HW-06): pdk_nda_airgap enforces TLP:RED local-only custody.',
  InvalidDomainIVSignoff: 'Invalid Domain IV hardware sign-off receipt payload.',
  ProvenanceRejected: 'Chora parameter provenance rejected: caller_assumed is forbidden when allow_caller_assumed is false.',
  UnboundParameterStillPresent: 'One or more Chora parameters remain unbound.',
  MissingProvenanceReference: 'Attested or cited Chora parameters require a source_ref or source_digest.',
  InvalidStagedApplication: 'This is not a complete staged application behind a closed submit lock.',
  InvalidChoraMissingParams: 'Invalid Chora needs_parameters payload.',
  UnknownParameterKey: 'Parameter key does not match any unbound slot on this Chora model.',
};

export class InboxCardError extends Error {
  constructor(public status: number, public code: string) {
    super(MESSAGES[code] ?? 'The inbox is not available. Try again.');
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedRequest(`/api/inbox${path}`, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { code?: string };
    throw new InboxCardError(response.status, body.code ?? '');
  }
  return response.json() as Promise<T>;
}

export interface LeadSelectionOptions {
  prioritizedLeadIds?: string[];
  deferredLeadIds?: string[];
}

export interface ParameterBindingPayload {
  key: string;
  value: string;
  source_kind: string;
  source_ref: string;
  source_digest: string;
}

export const inboxCards = {
  waiting: (signal?: AbortSignal) => request<{ waiting: number }>('/count', { signal }).then((found) => (Number.isFinite(found?.waiting) ? found.waiting : 0)),
  open: async (signal?: AbortSignal) => {
    const found = await request<{ cards: InboxCard[]; outcomes: Record<string, CardOutcome[]> }>('/cards?state=OPEN&limit=100', { signal });
    if (!Array.isArray(found?.cards)) throw new InboxCardError(502, '');
    return { cards: found.cards, outcomes: found.outcomes ?? {} };
  },
  resolve: (
    card: InboxCard,
    outcome: CardOutcome,
    rationale: string,
    leadSelection?: LeadSelectionOptions,
    parameterBindings?: ParameterBindingPayload[],
  ) =>
    request<CardReceipt>(`/cards/${encodeURIComponent(card.id)}/resolution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outcome,
        artifactSha256: card.artifactSha256,
        rationale,
        ...(leadSelection?.prioritizedLeadIds ? { prioritizedLeadIds: leadSelection.prioritizedLeadIds } : {}),
        ...(leadSelection?.deferredLeadIds ? { deferredLeadIds: leadSelection.deferredLeadIds } : {}),
        ...(parameterBindings ? { parameterBindings } : {}),
      }),
    }),
};

/** `audit://…` or another address of an artifact: is this card about it? */
export function isAbout(card: InboxCard, address: string): boolean {
  const what = address.replace(/^[a-z-]+:\/\//, '');
  const last = what.split(/[/#]/).pop();
  return [card.artifactRef, card.externalId, card.artifactSha256, `sha256:${card.artifactSha256}`].includes(what)
    || (card.source === 'audit-core' && Boolean(last) && card.artifactRef.endsWith(`#${last}`));
}
