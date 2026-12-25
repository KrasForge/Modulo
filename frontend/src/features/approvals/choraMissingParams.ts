import type { CardOutcome, InboxCard } from './inboxCards';

export const CHORA_MISSING_PARAMS_PLUGIN_ID = 'inbox.chora_missing_params';
export const CHORA_MISSING_PARAMS_KIND = 'chora_missing_params';

export type ChoraSourceKind =
  | 'ast_extracted'
  | 'metron_attested'
  | 'noesis_cited'
  | 'morphe_lumped'
  | 'caller_assumed';

export const STRICT_SOURCE_KINDS: readonly ChoraSourceKind[] = [
  'ast_extracted',
  'metron_attested',
  'noesis_cited',
  'morphe_lumped',
];

export const ALL_BOUND_SOURCE_KINDS: readonly ChoraSourceKind[] = [
  ...STRICT_SOURCE_KINDS,
  'caller_assumed',
];

export interface MissingParameterSpec {
  key: string;
  type: string;
  unit?: string;
  description?: string;
}

export interface ChoraMissingParamsPayload {
  modelId: string;
  modelSha256: string;
  allowCallerAssumed: boolean;
  custodyClass: string;
  missingParameters: MissingParameterSpec[];
}

export interface ChoraParameterBinding {
  key: string;
  value: string;
  source_kind: ChoraSourceKind;
  source_ref: string;
  source_digest: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export function isChoraMissingParamsCard(card: InboxCard): boolean {
  return card.kind === CHORA_MISSING_PARAMS_KIND;
}

export function parseChoraMissingParamsPayload(card: InboxCard): ChoraMissingParamsPayload | null {
  if (!isChoraMissingParamsCard(card)) return null;
  const payload = asRecord(card.payload);
  if (!payload) return null;

  const modelId = asString(payload.model_id ?? payload.modelId) ?? card.externalId;
  const modelSha256 = asString(payload.model_sha256 ?? payload.modelSha256) ?? card.artifactSha256;
  const policy = asRecord(payload.provenance_policy ?? payload.provenancePolicy);
  const allowCallerAssumed =
    payload.allow_caller_assumed === true ||
    payload.allowCallerAssumed === true ||
    policy?.allow_caller_assumed === true ||
    policy?.allowCallerAssumed === true;
  const custodyClass = asString(payload.custody_class ?? payload.custodyClass) ?? 'personal_private';

  const rawMissing = payload.missing_parameters ?? payload.missingParameters ?? payload.unbound_keys;
  if (!Array.isArray(rawMissing) || rawMissing.length === 0) return null;

  const missingParameters: MissingParameterSpec[] = [];
  for (const item of rawMissing) {
    if (typeof item === 'string' && item.trim()) {
      missingParameters.push({ key: item.trim(), type: 'f64' });
    } else {
      const rec = asRecord(item);
      const key = rec ? asString(rec.key ?? rec.name) : undefined;
      if (!key) continue;
      missingParameters.push({
        key,
        type: asString(rec?.type) ?? 'f64',
        unit: asString(rec?.unit),
        description: asString(rec?.description),
      });
    }
  }
  if (missingParameters.length === 0) return null;

  return {
    modelId,
    modelSha256,
    allowCallerAssumed,
    custodyClass,
    missingParameters,
  };
}

export function validateChoraBindingsClient(
  parsed: ChoraMissingParamsPayload,
  bindings: readonly ChoraParameterBinding[],
): string | null {
  for (const spec of parsed.missingParameters) {
    const found = bindings.find((b) => b.key === spec.key);
    if (!found || !found.value.trim()) {
      return `Parameter "${spec.key}" is still unbound. Every missing constant requires a value.`;
    }
    if (found.source_kind === 'caller_assumed' && !parsed.allowCallerAssumed) {
      return `Provenance rejected: "${spec.key}" cannot use caller_assumed when allow_caller_assumed is false.`;
    }
    if (
      found.source_kind !== 'caller_assumed' &&
      !found.source_ref.trim() &&
      !found.source_digest.trim()
    ) {
      return `Parameter "${spec.key}" (${found.source_kind}) requires a source_ref or source_digest.`;
    }
  }
  return null;
}

export function defaultChoraMissingParamsRationale(
  card: InboxCard,
  parsed: ChoraMissingParamsPayload | null,
  outcome: CardOutcome,
  bindings: readonly ChoraParameterBinding[],
): string {
  const model = parsed?.modelId ?? card.externalId;
  if (outcome === 'APPROVED') {
    const summary = bindings.map((b) => `${b.key}=${b.value}[${b.source_kind}]`).join(', ');
    return `Bound missing Chora parameters for ${model}: ${summary}.`;
  }
  return `Rejected parameter binding request for Chora model ${model}.`;
}
