import { authenticatedRequest } from '@/services/authenticatedRequest';

export const DEFAULT_INTAKE_ENCLAVE = 'internal_eng' as const;
export const CANONICAL_INTAKE_ENCLAVES = [
  'internal_eng',
  'personal_vault',
  'engagement_airgap',
  'pdk_nda_airgap',
] as const;
export type IntakeEnclave = (typeof CANONICAL_INTAKE_ENCLAVES)[number];

export const ENCLAVE_HEADER = 'X-Modulo-Enclave';
export const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 100;

export type IntakeResult = Record<string, unknown>;
export type IntakeReadiness = { source_mode: string; enabled_feed_subscription_count: number;
  modes: { mode: string; native_start_possible: boolean;
    complete_journey_ready: boolean; blockers: string[] }[] };

export type IntakeCallOptions = {
  enclave?: string;
  signal?: AbortSignal;
};

export type IntakeModeListPage<T = unknown> = IntakeResult & {
  contract?: string;
  sessions: T[];
  next_cursor?: string | null;
  nextCursor?: string | null;
  enclave?: string;
  namespace?: string;
  access_degraded?: boolean;
};

export type ListIntakeModesParams = {
  enclave: string;
  mode?: string;
  limit?: number;
  cursor?: string;
  signal?: AbortSignal;
};

export type ListIntakeModesResult<T = unknown> = {
  sessions: T[];
  nextCursor: string | null;
  enclave: IntakeEnclave;
  accessDegraded: boolean;
};

const CANONICAL_ENCLAVE_SET: ReadonlySet<string> = new Set(CANONICAL_INTAKE_ENCLAVES);

export function isCanonicalIntakeEnclave(raw?: string | null): raw is IntakeEnclave {
  if (typeof raw !== 'string') return false;
  return CANONICAL_ENCLAVE_SET.has(raw.trim().toLowerCase());
}

/** Resolves a canonical enclave identifier, falling back to DEFAULT_INTAKE_ENCLAVE for legacy namespaces. */
export function resolveIntakeEnclave(raw?: string | null): IntakeEnclave {
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (CANONICAL_ENCLAVE_SET.has(normalized)) return normalized as IntakeEnclave;
  }
  return DEFAULT_INTAKE_ENCLAVE;
}

export async function intakeCall<T extends IntakeResult>(
  tool: string,
  args: Record<string, unknown>,
  options?: IntakeCallOptions,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const rawEnclave = options?.enclave?.trim().toLowerCase();
  if (rawEnclave) headers[ENCLAVE_HEADER] = rawEnclave;
  const response = await authenticatedRequest('/api/integrations/noesis/intake/call', {
    method: 'POST',
    headers,
    body: JSON.stringify({ tool, arguments: args }),
    signal: options?.signal,
  });
  const result = await response.json() as T & { error?: { code?: string; message?: string }; code?: string };
  if (!response.ok || result.error) {
    throw new Error(result.error?.message ?? result.error?.code ?? result.code ?? `Noesis request failed (${response.status})`);
  }
  return result;
}

/** Queries enclave-scoped list_intake_modes through the authenticated :8100 bridge using cursor pagination. */
export async function listIntakeModesPage<T = unknown>(
  params: ListIntakeModesParams,
): Promise<ListIntakeModesResult<T>> {
  const normalizedEnclave = (params.enclave ?? '').trim().toLowerCase();
  if (!isCanonicalIntakeEnclave(normalizedEnclave)) {
    throw new Error(`Invalid intake enclave: ${normalizedEnclave || '(empty)'}`);
  }
  const limit = params.limit ?? DEFAULT_LIST_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
    throw new Error(`Intake list limit must be an integer between 1 and ${MAX_LIST_LIMIT}`);
  }
  const args: Record<string, unknown> = {
    namespace: normalizedEnclave,
    limit,
  };
  if (params.mode) args.mode = params.mode;
  if (params.cursor !== undefined) {
    if (typeof params.cursor !== 'string' || !params.cursor.trim()) {
      throw new Error('Intake list cursor must be a non-empty string');
    }
    args.cursor = params.cursor;
  }
  const result = await intakeCall<IntakeModeListPage<T>>(
    'list_intake_modes',
    args,
    { enclave: normalizedEnclave, signal: params.signal },
  );
  const rawCursor = result.next_cursor ?? result.nextCursor ?? null;
  const nextCursor = typeof rawCursor === 'string' && rawCursor.trim().length > 0 ? rawCursor : null;
  return {
    sessions: Array.isArray(result.sessions) ? result.sessions : [],
    nextCursor,
    enclave: normalizedEnclave,
    accessDegraded: Boolean(result.access_degraded),
  };
}

export async function intakePreflight(namespace = 'research'): Promise<{ available: boolean; reason?: string;
  discovery?: IntakeResult; readiness?: IntakeReadiness }> {
  const response = await authenticatedRequest(`/api/integrations/noesis/intake/preflight?namespace=${encodeURIComponent(namespace)}`);
  if (!response.ok) throw new Error(`Noesis preflight failed (${response.status})`);
  return response.json();
}
