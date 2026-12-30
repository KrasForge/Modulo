import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type {
  BoundaryItem,
  BoundaryItemStatus,
  BoundaryStreamKind,
  CustodyEnclave,
  ExtractedEntities,
  GateVerdict,
  InboxHubBootstrap,
  LedgerEntry,
  LedgerVerifyResult,
  OpsecPreflight,
  TlpLevel,
} from './inboxHubModel';

export type InboxHubErrorCode =
  | 'ArtifactDrift'
  | 'OpsecPreflightFailed'
  | 'Unavailable'
  | 'HttpError';

export interface InboxHubErrorDetails {
  code?: string;
  error?: string;
  message?: string;
  expectedArtifactSha256?: string;
  currentArtifactSha256?: string;
  preflight?: OpsecPreflight;
  issues?: string[];
  [key: string]: unknown;
}

export class InboxHubApiError extends Error {
  readonly status: number;
  readonly code: InboxHubErrorCode | string;
  readonly details: InboxHubErrorDetails;

  constructor(
    message: string,
    status: number,
    code: InboxHubErrorCode | string,
    details: InboxHubErrorDetails = {},
  ) {
    super(message);
    this.name = 'InboxHubApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isInboxHubBackendUnavailable(error: unknown): boolean {
  if (error instanceof InboxHubApiError) {
    return error.status === 0 || error.status === 404 || error.status === 502 || error.status === 503;
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('sign in to continue')
    );
  }
  return false;
}

export interface CreateBoundaryItemPayload {
  custodyTier: CustodyEnclave;
  tlp?: TlpLevel;
  streamKind: BoundaryStreamKind;
  sourcePluginId?: string;
  status?: BoundaryItemStatus;
  title: string;
  summaryPreview?: string;
  artifactSha256?: string;
  praxisBlockerCount?: number;
  clingoPriorityRank?: number;
  contactId?: string;
  missionId?: string;
  opsecPreflight?: OpsecPreflight;
  extractedEntities?: ExtractedEntities;
  gatePayload?: Record<string, unknown>;
  slaDueAt?: string;
  snoozedUntil?: string;
}

export interface UpdateBoundaryItemPayload {
  status?: BoundaryItemStatus;
  title?: string;
  summaryPreview?: string;
  tlp?: TlpLevel;
  slaDueAt?: string | null;
  snoozedUntil?: string | null;
  contactId?: string | null;
  missionId?: string | null;
  opsecPreflight?: OpsecPreflight;
  extractedEntities?: ExtractedEntities;
  gatePayload?: Record<string, unknown>;
  artifactSha256?: string;
  scrubMetadata?: boolean;
}

export type BackendRouteTarget = 'task' | 'note' | 'mission' | 'voucher' | 'fsrs';

export interface RouteCaptureResponse {
  item: BoundaryItem;
  target: BackendRouteTarget;
  destinationRef: string;
}

export interface StageOutboundPayload {
  custodyTier: CustodyEnclave;
  tlp: TlpLevel;
  title: string;
  body: string;
  recipient?: string;
  channel?: string;
  sourcePluginId?: string;
  contactId?: string;
  missionId?: string;
  bloomTokens?: string[];
  opsecPreflight?: OpsecPreflight;
  gatePayload?: Record<string, unknown>;
  slaDueAt?: string;
}

export interface DecideGatePayload {
  verdict: GateVerdict;
  expectedArtifactSha256?: string;
  rationale?: string;
  waiverReason?: string;
  signerKeyId?: string;
  ed25519Signature?: string;
  canonicalPayload?: Record<string, unknown>;
}

export interface DecideGateResponse {
  item: BoundaryItem;
  receipt: LedgerEntry;
  latestMerkleRoot?: string;
}

async function parseErrorBody(response: Response): Promise<InboxHubErrorDetails> {
  try {
    const text = await response.text();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as InboxHubErrorDetails;
      }
      return { message: String(parsed) };
    } catch {
      return { message: text };
    }
  } catch {
    return {};
  }
}

function classifyErrorCode(status: number, details: InboxHubErrorDetails): string {
  const rawCode = typeof details.code === 'string'
    ? details.code
    : typeof details.error === 'string'
      ? details.error
      : '';
  if (status === 409) {
    if (rawCode && rawCode.toLowerCase().includes('drift')) return 'ArtifactDrift';
    return rawCode || 'ArtifactDrift';
  }
  if (status === 422) {
    if (rawCode && rawCode.toLowerCase().includes('opsec')) return 'OpsecPreflightFailed';
    return rawCode || 'OpsecPreflightFailed';
  }
  if (status === 404 || status === 502 || status === 503) {
    return rawCode || 'Unavailable';
  }
  return rawCode || 'HttpError';
}

async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  let response: Response;
  try {
    response = await authenticatedRequest(path, { ...options, headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Inbox Hub request failed';
    throw new InboxHubApiError(message, 0, 'Unavailable');
  }

  if (!response.ok) {
    const details = await parseErrorBody(response);
    const code = classifyErrorCode(response.status, details);
    const message =
      (typeof details.message === 'string' && details.message.trim()) ||
      (response.status === 409
        ? 'ArtifactDrift: underlying artifact hash changed before signing.'
        : response.status === 422
          ? 'OpsecPreflightFailed: outbound OPSEC airlock checks did not pass.'
          : `Inbox Hub API error (${response.status})`);
    throw new InboxHubApiError(message, response.status, code, details);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function bootstrap(
  enclave: CustodyEnclave,
  quietMode: boolean,
): Promise<InboxHubBootstrap> {
  const params = new URLSearchParams({
    enclave,
    quietMode: String(quietMode),
  });
  return requestJson<InboxHubBootstrap>(`/api/inbox-hub/bootstrap?${params.toString()}`, {
    method: 'GET',
  });
}

export function createItem(payload: CreateBoundaryItemPayload): Promise<BoundaryItem> {
  return requestJson<BoundaryItem>('/api/inbox-hub/items', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateItem(
  itemId: string,
  payload: UpdateBoundaryItemPayload,
): Promise<BoundaryItem> {
  return requestJson<BoundaryItem>(`/api/inbox-hub/items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function routeCapture(
  itemId: string,
  target: BackendRouteTarget,
  destinationRef: string,
): Promise<RouteCaptureResponse> {
  return requestJson<RouteCaptureResponse>(
    `/api/inbox-hub/captures/${encodeURIComponent(itemId)}/route`,
    {
      method: 'POST',
      body: JSON.stringify({ target, destinationRef }),
    },
  );
}

export function stageOutbound(payload: StageOutboundPayload): Promise<BoundaryItem> {
  return requestJson<BoundaryItem>('/api/inbox-hub/outbound/stage', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function decideGate(
  itemId: string,
  payload: DecideGatePayload,
): Promise<DecideGateResponse> {
  return requestJson<DecideGateResponse>(
    `/api/inbox-hub/gates/${encodeURIComponent(itemId)}/decide`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function verifyLedger(enclave: CustodyEnclave): Promise<LedgerVerifyResult> {
  const params = new URLSearchParams({ enclave });
  return requestJson<LedgerVerifyResult>(`/api/inbox-hub/ledger/verify?${params.toString()}`, {
    method: 'GET',
  });
}

export const inboxHubApi = {
  bootstrap,
  createItem,
  updateItem,
  routeCapture,
  stageOutbound,
  decideGate,
  verifyLedger,
};
