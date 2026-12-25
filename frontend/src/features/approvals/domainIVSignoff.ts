import type { CardOutcome, InboxCard } from './inboxCards';

export const DOMAIN_IV_SIGNOFF_PLUGIN_ID = 'inbox.domain_iv_signoff';
export const DOMAIN_IV_SIGNOFF_KIND = 'domain_iv_signoff';
export const DOMAIN_IV_SIGNOFF_SCHEMA = 'aristoteles.morphe.signoff_receipt-v1';

export type HardwareCustodyMode = 'open_pdk_local' | 'pdk_nda_airgap';

export interface DomainIVPpaDeltas {
  areaDeltaPct?: number;
  powerDeltaMw?: number;
  freqDeltaMhz?: number;
}

export interface DomainIVStaHistogramBucket {
  label: string;
  count: number;
}

export interface DomainIVVerificationGates {
  formalSvaStatus: string;
  coverVacuityFailures: number;
  cdcSouffleViolations: number;
  hdlMutationKillRate: number;
  staWorstSetupSlackNs: number;
  staWorstHoldSlackNs: number;
  drcViolations: number;
  lvsMismatches: number;
  choraWorstDroopMv: number;
  choraPeakJunctionC: number;
  maxAllowableDroopMv: number;
  maxJunctionTempC: number;
}

export interface DomainIVSignoffPayload {
  capsuleId: string;
  tier: number;
  pdk: string;
  custodyMode: HardwareCustodyMode;
  tlpCeiling: 'TLP:RED' | 'TLP:AMBER';
  localOnlyCustody: boolean;
  rtlCommitSha: string;
  systemrdlSha256: string;
  gdsiiSha256: string;
  verificationGates: DomainIVVerificationGates;
  ppaDeltas?: DomainIVPpaDeltas;
  staSlackHistogram: DomainIVStaHistogramBucket[];
  moduloInboxApprovalRef?: string;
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

function stripShaPrefix(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('sha256:') ? trimmed.slice(7) : trimmed;
}

export function isDomainIVSignoffCard(card: InboxCard): boolean {
  return card.kind === DOMAIN_IV_SIGNOFF_KIND;
}

export function parseDomainIVSignoffPayload(card: InboxCard): DomainIVSignoffPayload | null {
  if (!isDomainIVSignoffCard(card)) return null;
  const payload = asRecord(card.payload);
  if (!payload) return null;

  const artifactsRec = asRecord(payload.artifacts);
  const gatesRec = asRecord(payload.verificationGates ?? payload.verification_gates);
  if (!artifactsRec || !gatesRec) return null;

  const capsuleId = asString(payload.capsuleId ?? payload.capsule_id) ?? card.externalId;
  const tier = asNumber(payload.tier) ?? 3;
  const pdk = asString(payload.pdk) ?? 'unknown-pdk';
  const rawMode = (asString(payload.custodyMode ?? payload.custody_mode) ?? 'open_pdk_local').toLowerCase();
  const isNda = rawMode === 'pdk_nda_airgap' || payload.pdk_nda_airgap === true || payload.pdkNdaAirgap === true;
  const custodyMode: HardwareCustodyMode = isNda ? 'pdk_nda_airgap' : 'open_pdk_local';

  const formalSvaStatus = asString(gatesRec.formalSvaStatus ?? gatesRec.formal_sva_status);
  const coverVacuityFailures = asNumber(gatesRec.coverVacuityFailures ?? gatesRec.cover_vacuity_failures);
  const cdcSouffleViolations = asNumber(gatesRec.cdcSouffleViolations ?? gatesRec.cdc_souffle_violations);
  const hdlMutationKillRate = asNumber(gatesRec.hdlMutationKillRate ?? gatesRec.hdl_mutation_kill_rate);
  const staWorstSetupSlackNs = asNumber(gatesRec.staWorstSetupSlackNs ?? gatesRec.sta_worst_setup_slack_ns);
  const staWorstHoldSlackNs = asNumber(gatesRec.staWorstHoldSlackNs ?? gatesRec.sta_worst_hold_slack_ns);
  const drcViolations = asNumber(gatesRec.drcViolations ?? gatesRec.drc_violations);
  const lvsMismatches = asNumber(gatesRec.lvsMismatches ?? gatesRec.lvs_mismatches);
  const choraWorstDroopMv = asNumber(gatesRec.choraWorstDroopMv ?? gatesRec.chora_worst_droop_mv);
  const choraPeakJunctionC = asNumber(gatesRec.choraPeakJunctionC ?? gatesRec.chora_peak_junction_c);

  if (
    !formalSvaStatus ||
    coverVacuityFailures === undefined ||
    cdcSouffleViolations === undefined ||
    hdlMutationKillRate === undefined ||
    staWorstSetupSlackNs === undefined ||
    staWorstHoldSlackNs === undefined ||
    drcViolations === undefined ||
    lvsMismatches === undefined ||
    choraWorstDroopMv === undefined ||
    choraPeakJunctionC === undefined
  ) {
    return null;
  }

  const maxAllowableDroopMv =
    asNumber(gatesRec.maxAllowableDroopMv ?? gatesRec.max_allowable_droop_mv) ?? 110.0;
  const maxJunctionTempC =
    asNumber(gatesRec.maxJunctionTempC ?? gatesRec.max_junction_temp_c) ?? 125.0;

  const ppaRec = asRecord(payload.ppaDeltas ?? payload.ppa_deltas);
  const ppaDeltas: DomainIVPpaDeltas | undefined = ppaRec
    ? {
        areaDeltaPct: asNumber(ppaRec.areaDeltaPct ?? ppaRec.area_delta_pct),
        powerDeltaMw: asNumber(ppaRec.powerDeltaMw ?? ppaRec.power_delta_mw),
        freqDeltaMhz: asNumber(ppaRec.freqDeltaMhz ?? ppaRec.freq_delta_mhz),
      }
    : undefined;

  const rawHist = payload.staSlackHistogram ?? payload.sta_slack_histogram;
  const staSlackHistogram: DomainIVStaHistogramBucket[] = Array.isArray(rawHist)
    ? rawHist
        .map((item) => {
          const rec = asRecord(item);
          const label = rec ? asString(rec.label) : undefined;
          const count = rec ? asNumber(rec.count) : undefined;
          return label && count !== undefined ? { label, count } : null;
        })
        .filter((b): b is DomainIVStaHistogramBucket => b !== null)
    : [];

  return {
    capsuleId,
    tier,
    pdk,
    custodyMode,
    tlpCeiling: isNda ? 'TLP:RED' : 'TLP:AMBER',
    localOnlyCustody: isNda,
    rtlCommitSha: asString(artifactsRec.rtlCommitSha ?? artifactsRec.rtl_commit_sha) ?? '',
    systemrdlSha256: stripShaPrefix(
      asString(artifactsRec.systemrdlSha256 ?? artifactsRec.systemrdl_sha256 ?? artifactsRec.systemRdlSha256) ?? '',
    ),
    gdsiiSha256: stripShaPrefix(
      asString(artifactsRec.gdsiiSha256 ?? artifactsRec.gdsii_sha256) ?? card.artifactSha256,
    ),
    verificationGates: {
      formalSvaStatus,
      coverVacuityFailures,
      cdcSouffleViolations,
      hdlMutationKillRate,
      staWorstSetupSlackNs,
      staWorstHoldSlackNs,
      drcViolations,
      lvsMismatches,
      choraWorstDroopMv,
      choraPeakJunctionC,
      maxAllowableDroopMv,
      maxJunctionTempC,
    },
    ppaDeltas,
    staSlackHistogram,
    moduloInboxApprovalRef: asString(payload.moduloInboxApprovalRef ?? payload.modulo_inbox_approval_ref),
  };
}

export function formatShortSha(sha: string): string {
  const clean = stripShaPrefix(sha);
  if (clean.length <= 16) return clean || '—';
  return `${clean.slice(0, 12)}…${clean.slice(-8)}`;
}

export function defaultHardwareSignoffRationale(
  card: InboxCard,
  parsed: DomainIVSignoffPayload | null,
  outcome: CardOutcome,
): string {
  const capsule = parsed?.capsuleId ?? card.externalId;
  const shortSha = card.artifactSha256.slice(0, 12);
  const custodyNote = parsed?.localOnlyCustody ? ' [pdk_nda_airgap TLP:RED local-only]' : '';
  if (outcome === 'APPROVED') {
    return `Approved Domain IV hardware sign-off for ${capsule} (GDSII ${shortSha})${custodyNote}.`;
  }
  return `Rejected Domain IV hardware sign-off for ${capsule} (GDSII ${shortSha})${custodyNote}.`;
}
