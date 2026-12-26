/**
 * ADR-0022 (`LAPLACE-313`) canonical frontend wire contracts and fail-closed verification helpers
 * for Modulo `#062` (`engineering.laplace_trace_viewer`), `#070`
 * (`engineering.incident_postmortem_desk`), and `#045` (`inbox.basanos_severity_judge`).
 */

export const LAPLACE_TRACE_VIEWER_PLUGIN_ID = 'engineering.laplace_trace_viewer' as const;
export const LAPLACE_TRACE_VIEWER_PLUGIN_NUMBER = 62 as const;

export const INCIDENT_POSTMORTEM_DESK_PLUGIN_ID = 'engineering.incident_postmortem_desk' as const;
export const INCIDENT_POSTMORTEM_DESK_PLUGIN_NUMBER = 70 as const;

export const BASANOS_SEVERITY_JUDGE_PLUGIN_ID = 'inbox.basanos_severity_judge' as const;
export const BASANOS_SEVERITY_JUDGE_LEGACY_ALIAS = 'inbox.basanos_finding_triage' as const;
export const BASANOS_SEVERITY_JUDGE_PLUGIN_NUMBER = 45 as const;

export type LaplaceOutcome =
  | 'REPRODUCED'
  | 'CLEAN'
  | 'NONDETERMINISM_LEAK_FAULT'
  | 'UNINITIALIZED_HW_STATE_LEAK'
  | 'CAPSULE_DIGEST_MISMATCH'
  | string;

export interface LaplaceScheduleEvent {
  at_epoch: number;
  kind: string;
  tid?: number | null;
  until_symbol?: string | null;
  syscall?: string | null;
  action?: string | null;
  bytes?: number | null;
  assert_post_recovery?: string | null;
  fault_code?: string | null;
  target_addr?: string | null;
  irq_vector?: number | null;
}

export interface LaplaceScheduleV1 {
  schema: 'laplace.schedule-v1';
  schedule_id: string;
  origin_witness_ref?: string | null;
  master_seed: number;
  virtual_clock_start_ns: number;
  quantum_rbc: number;
  x_scramble_mode?: string | null;
  events: LaplaceScheduleEvent[];
}

export interface TranscriptTimelineEvent {
  epoch: number;
  virtual_time_ns: number;
  tid: number;
  event_kind: string;
  symbol: string;
  detail: string;
  fault_injected?: string | null;
  mmio_addr?: string | null;
  outcome: string;
  raw_frame?: string | null;
}

export interface FaultMatrixEntry {
  fault_id: string;
  at_epoch: number;
  plane: string;
  fault_kind: string;
  target: string;
  injected_action: string;
  recovered: boolean;
  divergence_detected: boolean;
  notes?: string | null;
}

export interface LaplaceTranscriptV1 {
  schema: 'laplace.transcript-v1';
  transcript_id: string;
  archive_uri?: string | null;
  transcript_sha256: string;
  root_snapshot_sha256: string;
  schedule: LaplaceScheduleV1;
  timeline: TranscriptTimelineEvent[];
  fault_matrix: FaultMatrixEntry[];
  lane?: 'fast' | 'heavy' | string;
  custody_class?: string;
  tlp?: string;
  max_exposure?: string;
}

export interface TrapSite {
  epoch: number;
  pc: string;
  symbol: string;
  source_location: string;
  signal_or_assertion: string;
  untrusted_frame?: string | null;
}

export interface CausalHop {
  hop_index: number;
  epoch: number;
  kind: string;
  address_or_reg: string;
  pc: string;
  symbol: string;
  source_location: string;
  detail: string;
  untrusted_frame?: string | null;
}

export interface LaplaceSliceV1 {
  schema: 'laplace.slice-v1';
  slice_id: string;
  trap_site: TrapSite;
  causal_chain: CausalHop[];
  spill_transcript_uri?: string | null;
  byte_size: number;
  untrusted_target_code_sha256?: string | null;
}

export interface CanaryDoubleRun {
  run_a_retired_branches: number;
  run_b_retired_branches: number;
  run_a_post_state_sha256: string;
  run_b_post_state_sha256: string;
  epochs_diverged: number;
  x_scramble_seed_a?: number | null;
  x_scramble_seed_b?: number | null;
  x_scramble_diverged_cycle?: number | null;
  x_scramble_mmio_addr?: string | null;
}

export interface LaplaceReceiptV1 {
  schema: 'laplace.receipt-v1';
  receipt_id?: string;
  laplace_binary_sha256: string;
  target_sha256: string;
  schedule_sha256: string;
  transcript_sha256?: string | null;
  canary_double_run: CanaryDoubleRun;
  outcome: LaplaceOutcome;
  minimized_events_count: number;
  heavy_flock_wait_ms: number;
  signature_state?: string | null;
  signature_algorithm?: string | null;
  signer_key_id?: string | null;
  public_key_b64?: string | null;
  signature_b64?: string | null;
  signed_statement?: string | null;
  custody_class?: string | null;
  tlp?: string | null;
  max_exposure?: string | null;
}

export interface LaplaceAlertBanner {
  code: string;
  severity: 'CRITICAL' | 'WARNING';
  sabotage_gate: string;
  message: string;
}

export interface LaplaceReceiptAudit {
  effectiveOutcome: LaplaceOutcome;
  failClosed: boolean;
  canaryVerified: boolean;
  hwStateLeakDetected: boolean;
  epochsDiverged: number;
  digestsValid: boolean;
  signed: boolean;
  banners: LaplaceAlertBanner[];
}

export interface PostmortemCapsuleSummary {
  capsule_id: string;
  incident_id: string;
  postmortem_title: string;
  capsule_sha256: string;
  signer_key_id: string;
  canary_verified: boolean;
  epochs_diverged: number;
  custody_class: string;
  tlp: string;
  max_exposure: string;
  public_garden_blocked: boolean;
  basanos_finding_id?: string | null;
  attached_at?: string;
  receipt: LaplaceReceiptV1;
}

export interface BasanosSeverityLink {
  finding_id: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | string;
  verdict_kind: 'ROOT_CAUSE' | 'COMPENSATING_FIX' | string;
  phase: 'p6' | 'p7' | 'p8' | 'p9' | string;
  capsule_id?: string | null;
  canary_verified: boolean;
  custody_class: string;
}

export interface CapsuleAttachmentValidation {
  allowed: boolean;
  reasonCode: string | null;
  message: string | null;
  publicGardenBlocked: boolean;
}

const SHA256_RE = /^sha256:[0-9a-f]{64}$/;
// Strips ANSI CSI, OSC, single-char ESC sequences, and C0 control bytes (excluding \t and \n)
// eslint-disable-next-line no-control-regex
const ANSI_AND_CONTROL_RE = /\u001B\[[0-9;?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[@-Z\\-_]|[\u0000-\u0008\u000B-\u001A\u001C-\u001F\u007F]/g;

const RESTRICTED_CUSTODY_CLASSES = new Set([
  'engagement_airgap',
  'tlp_restricted',
  'personal_private',
  'owner_private',
  'pdk_nda_airgap',
  'personal_vault',
]);

const SIGNED_STATES = new Set(['SIGNED', 'SERVER_SIGNED', 'ED25519_VERIFIED']);

export function isCanonicalSha256(value: string | null | undefined): boolean {
  return typeof value === 'string' && SHA256_RE.test(value.trim());
}

/**
 * Strips ANSI escape sequences and C0 control bytes from untrusted guest frames (`SAB-LAPLACE-04`).
 */
export function stripAnsiEscapes(raw: string | null | undefined): {
  sanitized: string;
  strippedCount: number;
} {
  if (!raw) return { sanitized: '', strippedCount: 0 };
  let strippedCount = 0;
  const sanitized = raw.replace(ANSI_AND_CONTROL_RE, () => {
    strippedCount += 1;
    return '';
  });
  return { sanitized, strippedCount };
}

/**
 * Evaluates whether a `.laplace` artifact is barred from `Public garden` exports.
 */
export function isPublicGardenBlocked(
  custodyClass?: string | null,
  maxExposure?: string | null,
  tlp?: string | null,
): boolean {
  const normCustody = (custodyClass ?? '').trim().toLowerCase();
  const normExposure = (maxExposure ?? '').trim().toLowerCase();
  const normTlp = (tlp ?? '').trim().toLowerCase().replace(/^tlp:/, '');

  if (!normCustody || RESTRICTED_CUSTODY_CLASSES.has(normCustody)) {
    return true;
  }
  if (
    normCustody !== 'public_eligible' &&
    normCustody !== 'public_reference' &&
    normCustody !== 'public_publish'
  ) {
    return true;
  }
  if (normExposure && normExposure !== 'public_eligible') {
    return true;
  }
  if (normTlp && normTlp !== 'clear' && normTlp !== 'white') {
    return true;
  }
  return false;
}

/**
 * Fail-closed client-side mirror of `LAPLACE-INV-02` (`SAB-LAPLACE-01`) and `LAPLACE-INV-03`
 * (`SAB-LAPLACE-03`) for `#062` `engineering.laplace_trace_viewer`.
 */
export function evaluateLaplaceReceiptFailClosed(
  receipt: LaplaceReceiptV1 | null | undefined,
  transcript?: LaplaceTranscriptV1 | null,
): LaplaceReceiptAudit {
  const banners: LaplaceAlertBanner[] = [];
  let canaryVerified = true;
  let hwStateLeakDetected = false;
  let epochsDiverged = 0;

  if (!receipt || !receipt.canary_double_run) {
    canaryVerified = false;
    banners.push({
      code: 'NONDETERMINISM_LEAK_FAULT',
      severity: 'CRITICAL',
      sabotage_gate: 'SAB-LAPLACE-01',
      message:
        'Missing canary_double_run attestation; single-run traces cannot be marked REPRODUCED (LAPLACE-INV-02).',
    });
  } else {
    const c = receipt.canary_double_run;
    epochsDiverged = c.epochs_diverged;
    const branchesMatch =
      c.run_a_retired_branches > 0 && c.run_a_retired_branches === c.run_b_retired_branches;
    const hashesValid =
      isCanonicalSha256(c.run_a_post_state_sha256) && isCanonicalSha256(c.run_b_post_state_sha256);
    const hashesMatch =
      hashesValid && c.run_a_post_state_sha256 === c.run_b_post_state_sha256;

    if (
      c.epochs_diverged !== 0 ||
      !branchesMatch ||
      !hashesMatch ||
      receipt.outcome === 'NONDETERMINISM_LEAK_FAULT'
    ) {
      canaryVerified = false;
      banners.push({
        code: 'NONDETERMINISM_LEAK_FAULT',
        severity: 'CRITICAL',
        sabotage_gate: 'SAB-LAPLACE-01',
        message: `Canary Double-Run diverged (epochs_diverged=${c.epochs_diverged}, rbc=${c.run_a_retired_branches}/${c.run_b_retired_branches}, post_state_match=${hashesMatch}). Failing closed per LAPLACE-INV-02.`,
      });
    }

    if (
      receipt.outcome === 'UNINITIALIZED_HW_STATE_LEAK' ||
      (typeof c.x_scramble_diverged_cycle === 'number' && c.x_scramble_diverged_cycle >= 0)
    ) {
      hwStateLeakDetected = true;
      banners.push({
        code: 'UNINITIALIZED_HW_STATE_LEAK',
        severity: 'CRITICAL',
        sabotage_gate: 'SAB-LAPLACE-03',
        message: `Verilator dual-seed 'X-scrambling diverged at cycle ${c.x_scramble_diverged_cycle ?? 'unspecified'} (MMIO ${c.x_scramble_mmio_addr ?? 'unknown'}). Uninitialized SRAM/register read detected per LAPLACE-INV-03.`,
      });
    }

    if (
      transcript?.transcript_sha256 &&
      receipt.transcript_sha256 &&
      transcript.transcript_sha256 !== receipt.transcript_sha256
    ) {
      banners.push({
        code: 'CAPSULE_DIGEST_MISMATCH',
        severity: 'CRITICAL',
        sabotage_gate: 'LAPLACE-INV-01',
        message: 'Transcript SHA-256 does not match receipt.transcript_sha256.',
      });
    }
  }

  const digestsValid = Boolean(
    receipt &&
      isCanonicalSha256(receipt.laplace_binary_sha256) &&
      isCanonicalSha256(receipt.target_sha256) &&
      isCanonicalSha256(receipt.schedule_sha256),
  );
  const signed = Boolean(
    receipt &&
      SIGNED_STATES.has((receipt.signature_state ?? '').toUpperCase()) &&
      receipt.signer_key_id?.trim() &&
      receipt.signature_b64?.trim(),
  );

  const failClosed = banners.length > 0;
  let effectiveOutcome: LaplaceOutcome = receipt?.outcome ?? 'NONDETERMINISM_LEAK_FAULT';
  if (!canaryVerified) {
    effectiveOutcome = 'NONDETERMINISM_LEAK_FAULT';
  } else if (hwStateLeakDetected) {
    effectiveOutcome = 'UNINITIALIZED_HW_STATE_LEAK';
  } else if (failClosed) {
    effectiveOutcome = 'CAPSULE_DIGEST_MISMATCH';
  }

  return {
    effectiveOutcome,
    failClosed,
    canaryVerified,
    hwStateLeakDetected,
    epochsDiverged: Math.max(0, epochsDiverged),
    digestsValid,
    signed,
    banners,
  };
}

/**
 * Validates whether a `.laplace` receipt capsule may be attached to `#070` postmortems or `#045`
 * Basanos severity judge findings.
 */
export function validateSignedCapsuleForAttachment(
  receipt: LaplaceReceiptV1,
  custodyClass: string,
  maxExposure: string,
  tlp: string,
  publishToPublicGarden = false,
): CapsuleAttachmentValidation {
  const publicGardenBlocked = isPublicGardenBlocked(custodyClass, maxExposure, tlp);
  if (publishToPublicGarden && publicGardenBlocked) {
    return {
      allowed: false,
      reasonCode: 'CUSTODY_PUBLIC_GARDEN_BLOCKED',
      message: `Custody class "${custodyClass}" / ${tlp} is barred from Public Garden export.`,
      publicGardenBlocked,
    };
  }

  const audit = evaluateLaplaceReceiptFailClosed(receipt);
  if (!audit.canaryVerified) {
    return {
      allowed: false,
      reasonCode: 'NONDETERMINISM_LEAK_FAULT',
      message: 'Unverified capsule rejected fail-closed: Canary Double-Run epochs_diverged must equal 0.',
      publicGardenBlocked,
    };
  }
  if (audit.hwStateLeakDetected) {
    return {
      allowed: false,
      reasonCode: 'UNINITIALIZED_HW_STATE_LEAK',
      message: "Unverified hardware capsule rejected fail-closed: dual-seed 'X-scrambling leak detected.",
      publicGardenBlocked,
    };
  }
  if (!audit.digestsValid) {
    return {
      allowed: false,
      reasonCode: 'CAPSULE_DIGEST_INVALID',
      message: 'Capsule requires canonical sha256:<64-hex> binary, target, and schedule digests.',
      publicGardenBlocked,
    };
  }
  if (!audit.signed) {
    return {
      allowed: false,
      reasonCode: 'CAPSULE_SIGNATURE_REQUIRED',
      message: 'Unsigned .laplace capsule rejected: signed attestation and signer_key_id are required.',
      publicGardenBlocked,
    };
  }

  return {
    allowed: true,
    reasonCode: null,
    message: null,
    publicGardenBlocked,
  };
}
