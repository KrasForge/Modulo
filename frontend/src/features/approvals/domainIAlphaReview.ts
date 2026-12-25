import type { CardOutcome, InboxCard } from './inboxCards';

export const DOMAIN_I_ALPHA_REVIEW_PLUGIN_ID = 'inbox.domain_i_alpha_review';
export const DOMAIN_I_ALPHA_REVIEW_KIND = 'domain_i_alpha_review';
export const DOMAIN_I_ALPHA_REVIEW_SCHEMA = 'aristoteles.mev.alpha_review/v1';

export interface DomainISlipModes {
  exactBackrun: number;
  plus1Tx: number;
  plus1Block: number;
}

export interface DomainISimScorecard {
  netEv: number;
  revertRate: number;
  slipModes: DomainISlipModes;
  bribeHaircutQuantile: number;
  bribeHaircutVerdict: string;
  numeraire: string;
  lookbackBlocks?: number;
  opportunitiesSimulated?: number;
}

export interface DomainIForkDelta {
  forkBase: string;
  forkDeltaRatio: number;
  modifiedFunctions: string[];
}

export interface DomainIAlphaReviewPayload {
  specId: string;
  sourceTargetId?: string;
  chainId?: number;
  archetype?: string;
  promotionSink: string;
  alphaSpecSha256: string;
  choraWitnessRef: string;
  logosSafetyReceipt: string;
  simScorecard: DomainISimScorecard;
  forkDelta: DomainIForkDelta;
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
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function stripShaPrefix(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('sha256:') ? trimmed.slice(7) : trimmed;
}

export function isDomainIAlphaReviewCard(card: InboxCard): boolean {
  return card.kind === DOMAIN_I_ALPHA_REVIEW_KIND;
}

export function parseDomainIAlphaReviewPayload(card: InboxCard): DomainIAlphaReviewPayload | null {
  if (!isDomainIAlphaReviewCard(card)) return null;
  const payload = asRecord(card.payload);
  if (!payload) return null;

  const scorecardRec = asRecord(payload.simScorecard ?? payload.sim_scorecard);
  const forkRec = asRecord(payload.forkDelta ?? payload.fork_delta);
  if (!scorecardRec || !forkRec) return null;

  const slipRec = asRecord(scorecardRec.slipModes ?? scorecardRec.slip_modes);
  if (!slipRec) return null;

  const netEv = asNumber(scorecardRec.netEv ?? scorecardRec.net_ev);
  const revertRate = asNumber(scorecardRec.revertRate ?? scorecardRec.revert_rate);
  const bribeHaircutQuantile = asNumber(
    scorecardRec.bribeHaircutQuantile ?? scorecardRec.bribe_haircut_quantile,
  );
  const exactBackrun = asNumber(slipRec.exact_backrun ?? slipRec.exact ?? slipRec.exactBackrun);
  const plus1Tx = asNumber(slipRec.plus_1_tx ?? slipRec.plus1Tx);
  const plus1Block = asNumber(slipRec.plus_1_block ?? slipRec.plus1Block);

  const forkBase = asString(forkRec.forkBase ?? forkRec.fork_base);
  const forkDeltaRatio = asNumber(forkRec.forkDeltaRatio ?? forkRec.fork_delta_ratio);

  if (
    netEv === undefined ||
    revertRate === undefined ||
    bribeHaircutQuantile === undefined ||
    exactBackrun === undefined ||
    plus1Tx === undefined ||
    plus1Block === undefined ||
    !forkBase ||
    forkDeltaRatio === undefined
  ) {
    return null;
  }

  const verdict =
    asString(scorecardRec.bribeHaircutVerdict ?? scorecardRec.bribe_haircut_verdict ?? scorecardRec.verdict) ??
    (revertRate < 0.02 && plus1Tx > 0 && netEv > 0 ? 'VIABLE_ALPHA' : 'MARGINAL');

  const rawAlphaSpec = asString(payload.alphaSpecSha256 ?? payload.alpha_spec_sha256) ?? card.artifactSha256;
  const rawChoraRef = asString(payload.choraWitnessRef ?? payload.chora_witness_ref) ?? '';
  const rawLogosReceipt = asString(payload.logosSafetyReceipt ?? payload.logos_safety_receipt) ?? '';

  return {
    specId: asString(payload.specId ?? payload.spec_id) ?? card.externalId,
    sourceTargetId: asString(payload.sourceTargetId ?? payload.source_target_id),
    chainId: asNumber(payload.chainId ?? payload.chain_id),
    archetype: asString(payload.archetype),
    promotionSink:
      asString(payload.promotionSink ?? payload.promotion_sink) ?? 'modulo://inbox/domain_i_alpha_review',
    alphaSpecSha256: stripShaPrefix(rawAlphaSpec),
    choraWitnessRef: rawChoraRef,
    logosSafetyReceipt: rawLogosReceipt,
    simScorecard: {
      netEv,
      revertRate,
      slipModes: {
        exactBackrun,
        plus1Tx,
        plus1Block,
      },
      bribeHaircutQuantile,
      bribeHaircutVerdict: verdict,
      numeraire: asString(scorecardRec.numeraire ?? scorecardRec.numeraireSymbol ?? scorecardRec.numeraire_symbol) ?? 'WETH',
      lookbackBlocks: asNumber(scorecardRec.lookbackBlocks ?? scorecardRec.lookback_blocks),
      opportunitiesSimulated: asNumber(
        scorecardRec.opportunitiesSimulated ?? scorecardRec.opportunities_simulated,
      ),
    },
    forkDelta: {
      forkBase,
      forkDeltaRatio,
      modifiedFunctions: asStringList(forkRec.modifiedFunctions ?? forkRec.modified_functions),
    },
  };
}

export function formatEv(value: number, numeraire: string): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(4)} ${numeraire}`;
}

export function formatPercent(ratio: number, digits = 2): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function formatQuantileLabel(quantile: number): string {
  return `P${Math.round(quantile * 100)}`;
}

export function formatShortDigest(digest: string): string {
  const clean = stripShaPrefix(digest);
  if (clean.length <= 16) return clean || '—';
  return `${clean.slice(0, 12)}…${clean.slice(-8)}`;
}

export function defaultAirGapRationale(
  card: InboxCard,
  payload: DomainIAlphaReviewPayload | null,
  outcome: CardOutcome,
): string {
  const spec = payload?.specId ?? card.externalId;
  const shortSha = card.artifactSha256.slice(0, 12);
  if (outcome === 'APPROVED') {
    return `Approved Domain I air-gap export for ${spec} (artifact ${shortSha}).`;
  }
  return `Rejected Domain I alpha promotion for ${spec} (artifact ${shortSha}).`;
}
