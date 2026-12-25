export const SIM_ENVELOPE_PLUGIN_ID = 'engineering.sim_envelope_block';
export const CHORA_RECEIPT_SCHEMA = 'chora.receipt-v1';

export type SimReceiptStatus =
  | 'verified_envelope'
  | 'invariant_violated'
  | 'needs_parameters'
  | 'provenance_rejected'
  | 'budget_exceeded';

export interface SimFanPoint {
  step: number;
  label: string;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  threshold?: number;
}

export interface SimEnvelopeReceipt {
  schema: string;
  pluginId: string;
  modelId: string;
  domain?: string;
  status: SimReceiptStatus;
  custodyClass: string;
  maxExposure?: string;
  tlp?: string;
  exploratoryAssumptions: boolean;
  allowCallerAssumed: boolean;
  publicGardenBlocked: boolean;
  masterSeed?: number;
  trajectories?: number;
  modelSha256?: string;
  inputProvenanceMerkleRoot?: string;
  outputSha256?: string;
  quantiles: Record<string, number>;
  fanSeries: SimFanPoint[];
  unit?: string;
  witnessReason?: string;
}

const BLOCKED_CUSTODY_CLASSES = new Set([
  'personal_private',
  'tlp_restricted',
  'personal_vault',
  'engagement_airgap',
  'owner_private',
  'pdk_nda_airgap',
]);

const PUBLIC_CUSTODY_CLASSES = new Set([
  'public_eligible',
  'public_reference',
  'public_publish',
]);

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

function normalizeTlp(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith('tlp:')) cleaned = cleaned.slice(4).trim();
  if (cleaned === 'white') cleaned = 'clear';
  return cleaned;
}

/**
 * Mirrors `GardenCompiler` ADR-0017 fail-closed custody gate: blocks `personal_private`,
 * `tlp_restricted`, `personal_vault`, `engagement_airgap`, non-CLEAR TLP, `exploratory_assumptions`,
 * and missing/unknown custody classes from Public Garden export.
 */
export function isSimEnvelopePublicGardenBlocked(receipt: SimEnvelopeReceipt): boolean {
  if (receipt.exploratoryAssumptions || receipt.publicGardenBlocked) return true;
  const custody = receipt.custodyClass.trim().toLowerCase();
  if (!custody || BLOCKED_CUSTODY_CLASSES.has(custody) || !PUBLIC_CUSTODY_CLASSES.has(custody)) {
    return true;
  }
  if (receipt.maxExposure && receipt.maxExposure.trim().toLowerCase() !== 'public_eligible') {
    return true;
  }
  const tlp = normalizeTlp(receipt.tlp);
  if (tlp && tlp !== 'clear') {
    return true;
  }
  return false;
}

export function parseSimEnvelopeReceipt(raw: string | SimEnvelopeReceipt): SimEnvelopeReceipt {
  if (typeof raw !== 'string') return raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Simulation envelope fence must contain valid chora.receipt-v1 JSON.');
  }
  const rec = asRecord(parsed);
  if (!rec) {
    throw new Error('Simulation envelope payload must be a JSON object.');
  }

  const schema = asString(rec.schema) ?? CHORA_RECEIPT_SCHEMA;
  if (schema !== CHORA_RECEIPT_SCHEMA) {
    throw new Error(`Unsupported simulation receipt schema "${schema}". Expected "${CHORA_RECEIPT_SCHEMA}".`);
  }

  const modelId = asString(rec.model_id ?? rec.modelId);
  if (!modelId) {
    throw new Error('Simulation receipt is missing required model_id.');
  }

  const custodyRec = asRecord(rec.custody);
  const custodyClass =
    asString(rec.custody_class ?? rec.custodyClass) ??
    asString(custodyRec?.custody_class ?? custodyRec?.custodyClass) ??
    'personal_private';
  const maxExposure =
    asString(rec.max_exposure ?? rec.maxExposure) ??
    asString(custodyRec?.max_exposure ?? custodyRec?.maxExposure);
  const tlp =
    asString(rec.tlp ?? rec.tlp_level ?? rec.tlpLevel) ??
    asString(custodyRec?.tlp ?? custodyRec?.tlp_level);

  const exploratoryAssumptions =
    rec.exploratory_assumptions === true || rec.exploratoryAssumptions === true;
  const allowCallerAssumed =
    rec.allow_caller_assumed === true || rec.allowCallerAssumed === true || exploratoryAssumptions;
  const explicitBlocked =
    rec.public_garden_blocked === true ||
    rec.publicGardenBlocked === true ||
    custodyRec?.public_garden_blocked === true;

  const rawFan = rec.fan_series ?? rec.fanSeries;
  const fanSeries: SimFanPoint[] = [];
  if (Array.isArray(rawFan)) {
    rawFan.forEach((item, idx) => {
      const p = asRecord(item);
      if (!p) return;
      const p10 = asNumber(p.p10);
      const p25 = asNumber(p.p25) ?? p10;
      const p50 = asNumber(p.p50);
      const p75 = asNumber(p.p75) ?? p50;
      const p90 = asNumber(p.p90);
      if (p10 === undefined || p50 === undefined || p90 === undefined || p25 === undefined || p75 === undefined) {
        return;
      }
      const threshold = asNumber(p.threshold);
      fanSeries.push({
        step: asNumber(p.step) ?? idx + 1,
        label: asString(p.label) ?? `T${idx + 1}`,
        p10,
        p25,
        p50,
        p75,
        p90,
        ...(threshold !== undefined ? { threshold } : {}),
      });
    });
  }

  const quantilesRec = asRecord(rec.quantiles);
  const quantiles: Record<string, number> = {};
  if (quantilesRec) {
    for (const [k, v] of Object.entries(quantilesRec)) {
      if (typeof v === 'number' && Number.isFinite(v)) quantiles[k] = v;
    }
  }

  const witnessRec = asRecord(rec.min_violating_witness ?? rec.minViolatingWitness);
  const status = (asString(rec.status) ?? 'verified_envelope') as SimReceiptStatus;

  const receipt: SimEnvelopeReceipt = {
    schema,
    pluginId: asString(rec.plugin_id ?? rec.pluginId) ?? SIM_ENVELOPE_PLUGIN_ID,
    modelId,
    domain: asString(rec.domain),
    status,
    custodyClass,
    maxExposure,
    tlp,
    exploratoryAssumptions,
    allowCallerAssumed,
    publicGardenBlocked: explicitBlocked,
    masterSeed: asNumber(rec.master_seed ?? rec.masterSeed),
    trajectories: asNumber(rec.trajectories),
    modelSha256: asString(rec.model_sha256 ?? rec.modelSha256),
    inputProvenanceMerkleRoot: asString(
      rec.input_provenance_merkle_root ?? rec.inputProvenanceMerkleRoot,
    ),
    outputSha256: asString(rec.output_sha256 ?? rec.outputSha256),
    quantiles,
    fanSeries,
    unit: asString(rec.unit),
    witnessReason: asString(witnessRec?.reason),
  };

  receipt.publicGardenBlocked = isSimEnvelopePublicGardenBlocked(receipt);
  return receipt;
}

/** Declarative `MODULO-231` exploratory receipt helper for `Life` personal runway stress testing. */
export function buildExploratoryLifeRunwayReceipt(input: {
  liquidReserveEur: number;
  monthlyBurnEur: number;
  monthlyIncomeEur: number;
  horizonMonths?: number;
  masterSeed?: number;
}): SimEnvelopeReceipt {
  const months = Math.max(1, Math.min(24, input.horizonMonths ?? 6));
  const net = input.monthlyIncomeEur - input.monthlyBurnEur;
  const fanSeries: SimFanPoint[] = [];
  for (let m = 1; m <= months; m += 1) {
    const mid = Math.round(input.liquidReserveEur + net * m);
    const spread = Math.round(input.monthlyBurnEur * 0.35 * Math.sqrt(m));
    fanSeries.push({
      step: m,
      label: `M${m}`,
      p10: mid - spread * 2,
      p25: mid - spread,
      p50: mid,
      p75: mid + spread,
      p90: mid + spread * 2,
      threshold: 0,
    });
  }
  const last = fanSeries[fanSeries.length - 1];
  return {
    schema: CHORA_RECEIPT_SCHEMA,
    pluginId: SIM_ENVELOPE_PLUGIN_ID,
    modelId: 'life_personal_runway_stress_test',
    domain: 'life',
    status: last.p10 <= 0 ? 'invariant_violated' : 'verified_envelope',
    custodyClass: 'personal_vault',
    maxExposure: 'personal_private',
    tlp: 'TLP:RED',
    exploratoryAssumptions: true,
    allowCallerAssumed: true,
    publicGardenBlocked: true,
    masterSeed: input.masterSeed ?? 20261225,
    trajectories: 512,
    unit: 'EUR',
    quantiles: {
      terminal_reserve_p10_eur: last.p10,
      terminal_reserve_p50_eur: last.p50,
      terminal_reserve_p90_eur: last.p90,
    },
    fanSeries,
  };
}

/** Declarative `MODULO-231` exploratory receipt helper for `Askesis` FSRS review-load forecasting. */
export function buildExploratoryAskesisFsrsReceipt(input: {
  activeCardCount: number;
  dailyCapMinutes?: number;
  horizonDays?: number;
  masterSeed?: number;
}): SimEnvelopeReceipt {
  const days = Math.max(1, Math.min(30, input.horizonDays ?? 7));
  const cap = input.dailyCapMinutes ?? 20;
  const baseMin = Math.max(4, (input.activeCardCount / 400) * 14);
  const fanSeries: SimFanPoint[] = [];
  for (let d = 1; d <= days; d += 1) {
    const mid = Math.round((baseMin + d * 0.4) * 10) / 10;
    const spread = Math.round((1.5 + Math.sqrt(d) * 0.8) * 10) / 10;
    fanSeries.push({
      step: d,
      label: `D${d}`,
      p10: Math.max(0, Math.round((mid - spread * 2) * 10) / 10),
      p25: Math.max(0, Math.round((mid - spread) * 10) / 10),
      p50: mid,
      p75: Math.round((mid + spread) * 10) / 10,
      p90: Math.round((mid + spread * 2) * 10) / 10,
      threshold: cap,
    });
  }
  const last = fanSeries[fanSeries.length - 1];
  return {
    schema: CHORA_RECEIPT_SCHEMA,
    pluginId: SIM_ENVELOPE_PLUGIN_ID,
    modelId: 'askesis_fsrs_review_load_forecast',
    domain: 'askesis',
    status: last.p90 > cap ? 'invariant_violated' : 'verified_envelope',
    custodyClass: 'personal_vault',
    maxExposure: 'personal_private',
    tlp: 'TLP:RED',
    exploratoryAssumptions: true,
    allowCallerAssumed: true,
    publicGardenBlocked: true,
    masterSeed: input.masterSeed ?? 20261226,
    trajectories: 512,
    unit: 'min/day',
    quantiles: {
      daily_minutes_p10: last.p10,
      daily_minutes_p50: last.p50,
      daily_minutes_p90: last.p90,
    },
    fanSeries,
  };
}
