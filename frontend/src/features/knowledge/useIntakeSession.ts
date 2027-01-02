import { useEffect, useSyncExternalStore } from 'react';
import { authenticatedRequest } from '@/services/authenticatedRequest';
import {
  INTAKE_MODE_IDS,
  createIntakeSession,
  getIntakeMode,
  parkIntakeSession,
  pauseIntakeSession,
  promoteIntakeSession,
  resumeIntakeSession,
  routeIntakeMode,
  tickIntakeSession,
  type CreateIntakeSessionInput,
  type IntakeModeId,
  type IntakeRouteResult,
  type IntakeSession,
  type IntakeSessionStatus,
} from './intakeModes';

export const INTAKE_PLUGIN_STATE_WORKSPACE = 'personal';
export const INTAKE_PLUGIN_STATE_NAMESPACE = 'information-intake';
export const PENDING_INTAKE_OP_KEY = 'intake.pending-op';
export const PENDING_INTAKE_OP_SCHEMA_ID = 'modulo.workspace.intake.pending-op';
export const INTAKE_CALL_ENDPOINT = '/api/integrations/noesis/intake/call';
export const DEFAULT_INTAKE_ENCLAVE = 'research';
export const TICK_MIRROR_INTERVAL_MS = 60_000;
export const TICK_MIRROR_MAX_SECONDS = 60;

export type IntakeToolName =
  | 'route_intake_mode'
  | 'preflight_intake_mode'
  | 'start_intake_mode'
  | 'command_intake_mode';

export type PendingIntakeOpKind = 'start' | 'pause' | 'resume' | 'extend' | 'promote' | 'park' | 'complete';

export interface PendingIntakeOp {
  readonly request_key: string;
  readonly kind: PendingIntakeOpKind;
  readonly mode: IntakeModeId;
  readonly prompt: string;
  readonly enclave: string;
  readonly workflow?: string;
  readonly decimalPacks?: readonly string[];
  readonly durationMinutes?: number;
  readonly targetMode?: IntakeModeId;
  readonly sessionId?: string;
  readonly expectedRevision?: number;
  readonly createdAt: string;
  readonly attemptCount: number;
}

export interface PendingOpRecord {
  readonly op: PendingIntakeOp | null;
  readonly version: number;
}

export interface PreflightRemediationLink {
  readonly label: string;
  readonly href: string;
  readonly code?: string;
}

export interface PreflightBlocker {
  readonly code: string;
  readonly detail: string;
  readonly remediation: readonly PreflightRemediationLink[];
}

export interface PreflightBlockerState {
  readonly mode: IntakeModeId;
  readonly enclave: string;
  readonly prompt: string;
  readonly requestKey: string;
  readonly blockers: readonly PreflightBlocker[];
  readonly remediation: readonly PreflightRemediationLink[];
}

export interface IntakeSessionBackend {
  loadPendingOp(): Promise<PendingOpRecord>;
  savePendingOp(op: PendingIntakeOp, expectedVersion: number): Promise<number>;
  clearPendingOp(expectedVersion: number): Promise<number>;
  callTool<T extends Record<string, unknown> = Record<string, unknown>>(
    tool: IntakeToolName,
    args: Record<string, unknown>,
  ): Promise<T>;
  getActiveEnclave(): string;
}

export interface IntakeSessionStoreState {
  activeSessionId: string | null;
  sessions: readonly IntakeSession[];
  revisions: Readonly<Record<string, number>>;
  lastParkedAt: string | null;
  lastTickAt: string | null;
  enclave: string;
  pendingOp: PendingIntakeOp | null;
  pendingOpVersion: number;
  pendingOpLoaded: boolean;
  preflightBlockers: PreflightBlockerState | null;
  isPending: boolean;
  lastError: string | null;
}

interface SessionStorageTickMirror {
  activeSessionId: string | null;
  sessions: readonly IntakeSession[];
  revisions: Readonly<Record<string, number>>;
  lastParkedAt: string | null;
  lastTickAt: string | null;
}

export class IntakeCallError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = 'IntakeCallError';
    this.code = code;
    this.status = status;
  }
}

export interface SubmitIntakeStartInput {
  prompt?: string;
  mode?: IntakeModeId;
  enclave?: string;
  workflow?: string;
  decimalPacks?: readonly string[];
  durationMinutes?: number;
  requestKey?: string;
}

export type SubmitIntakeStartResult =
  | {
    readonly status: 'started';
    readonly session: IntakeSession;
    readonly idempotent: boolean;
    readonly route: Record<string, unknown>;
  }
  | {
    readonly status: 'blocked';
    readonly preflight: PreflightBlockerState;
  }
  | {
    readonly status: 'pending_retry';
    readonly pendingOp: PendingIntakeOp;
    readonly error: string;
  }
  | {
    readonly status: 'error';
    readonly error: string;
  };

export type SubmitIntakeCommandKind = 'pause' | 'resume' | 'extend' | 'promote' | 'park' | 'complete';

export interface SubmitIntakeCommandOptions {
  durationMinutes?: number;
  targetMode?: IntakeModeId;
  intent?: string;
  decimalPacks?: readonly string[];
  requestKey?: string;
  enclave?: string;
  onParked?: () => void;
}

export type SubmitIntakeCommandResult =
  | {
    readonly status: 'ok';
    readonly session: IntakeSession;
    readonly idempotent: boolean;
    readonly exitGatePassed?: boolean;
    readonly raw?: Record<string, unknown>;
  }
  | {
    readonly status: 'no_session';
  }
  | {
    readonly status: 'pending_retry';
    readonly pendingOp: PendingIntakeOp;
    readonly error: string;
  }
  | {
    readonly status: 'error';
    readonly error: string;
  };

export type ReplayPendingIntakeResult =
  | { readonly status: 'none' }
  | {
    readonly status: 'replayed';
    readonly op: PendingIntakeOp;
    readonly session: IntakeSession;
    readonly idempotent: boolean;
  }
  | {
    readonly status: 'blocked';
    readonly op: PendingIntakeOp;
    readonly preflight: PreflightBlockerState;
  }
  | {
    readonly status: 'pending_retry';
    readonly op: PendingIntakeOp;
    readonly error: string;
  };

const STORAGE_KEY = 'modulo-noesis-intake-sessions-v1';
const MODE_SET = new Set<string>(INTAKE_MODE_IDS);
const VALID_STATUSES = new Set<IntakeSessionStatus>(['active', 'paused', 'parked', 'completed']);
const VALID_PENDING_KINDS = new Set<PendingIntakeOpKind>(['start', 'pause', 'resume', 'extend', 'promote', 'park', 'complete']);

const EMPTY_STATE: IntakeSessionStoreState = {
  activeSessionId: null,
  sessions: [],
  revisions: {},
  lastParkedAt: null,
  lastTickAt: null,
  enclave: DEFAULT_INTAKE_ENCLAVE,
  pendingOp: null,
  pendingOpVersion: 0,
  pendingOpLoaded: false,
  preflightBlockers: null,
  isPending: false,
  lastError: null,
};

let activeBackend: IntakeSessionBackend | null = null;
let inFlightReplay: Promise<ReplayPendingIntakeResult> | null = null;
let state: IntakeSessionStoreState = loadInitialState();
const listeners = new Set<() => void>();

function pendingOpUrl(): string {
  return `/api/workspaces/${encodeURIComponent(INTAKE_PLUGIN_STATE_WORKSPACE)}`
    + `/plugin-state/${encodeURIComponent(INTAKE_PLUGIN_STATE_NAMESPACE)}`
    + `/${encodeURIComponent(PENDING_INTAKE_OP_KEY)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeModeId(raw: unknown, fallback: IntakeModeId = 'exploration'): IntakeModeId {
  if (typeof raw !== 'string') return fallback;
  const slug = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return MODE_SET.has(slug) ? (slug as IntakeModeId) : fallback;
}

function normalizePositiveInt(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 1) {
    return undefined;
  }
  return raw;
}

function normalizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function parsePendingOp(raw: unknown): PendingIntakeOp | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.request_key !== 'string' || !raw.request_key.trim()) return null;
  if (typeof raw.kind !== 'string' || !VALID_PENDING_KINDS.has(raw.kind as PendingIntakeOpKind)) return null;
  if (typeof raw.mode !== 'string' || !MODE_SET.has(raw.mode)) return null;
  if (typeof raw.prompt !== 'string') return null;
  if (typeof raw.enclave !== 'string' || !raw.enclave.trim()) return null;
  const attemptCount = typeof raw.attemptCount === 'number' && Number.isInteger(raw.attemptCount) && raw.attemptCount >= 1
    ? raw.attemptCount
    : 1;
  return {
    request_key: raw.request_key,
    kind: raw.kind as PendingIntakeOpKind,
    mode: raw.mode as IntakeModeId,
    prompt: raw.prompt,
    enclave: raw.enclave,
    ...(typeof raw.workflow === 'string' ? { workflow: raw.workflow } : {}),
    ...(normalizeStringArray(raw.decimalPacks) ? { decimalPacks: normalizeStringArray(raw.decimalPacks) } : {}),
    ...(normalizePositiveInt(raw.durationMinutes) ? { durationMinutes: normalizePositiveInt(raw.durationMinutes) } : {}),
    ...(typeof raw.targetMode === 'string' && MODE_SET.has(raw.targetMode) ? { targetMode: raw.targetMode as IntakeModeId } : {}),
    ...(typeof raw.sessionId === 'string' && raw.sessionId.trim() ? { sessionId: raw.sessionId } : {}),
    ...(normalizePositiveInt(raw.expectedRevision) ? { expectedRevision: normalizePositiveInt(raw.expectedRevision) } : {}),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    attemptCount,
  };
}

function createDefaultBackend(): IntakeSessionBackend {
  return {
    async loadPendingOp(): Promise<PendingOpRecord> {
      const response = await authenticatedRequest(pendingOpUrl(), { method: 'GET' });
      if (response.status === 404) return { op: null, version: 0 };
      if (!response.ok) {
        throw new IntakeCallError(`Failed to load pending intake operation (${response.status})`, undefined, response.status);
      }
      const record = (await response.json()) as { version?: unknown; deleted?: unknown; value?: unknown };
      const version = typeof record.version === 'number' && Number.isInteger(record.version) && record.version >= 0
        ? record.version
        : 0;
      if (record.deleted === true || record.value === null || record.value === undefined) {
        return { op: null, version };
      }
      return { op: parsePendingOp(record.value), version };
    },
    async savePendingOp(op: PendingIntakeOp, expectedVersion: number): Promise<number> {
      const response = await authenticatedRequest(pendingOpUrl(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion,
          schemaId: PENDING_INTAKE_OP_SCHEMA_ID,
          schemaVersion: 1,
          value: op,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
        throw new IntakeCallError(
          body.message ?? body.code ?? `Failed to persist pendingIntakeOp (${response.status})`,
          body.code,
          response.status,
        );
      }
      const saved = (await response.json()) as { version?: unknown };
      return typeof saved.version === 'number' && Number.isInteger(saved.version) && saved.version >= 1
        ? saved.version
        : expectedVersion + 1;
    },
    async clearPendingOp(expectedVersion: number): Promise<number> {
      if (expectedVersion < 1) return 0;
      const response = await authenticatedRequest(
        `${pendingOpUrl()}?expectedVersion=${encodeURIComponent(String(expectedVersion))}`,
        { method: 'DELETE' },
      );
      if (response.status === 404) return expectedVersion;
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
        throw new IntakeCallError(
          body.message ?? body.code ?? `Failed to clear pendingIntakeOp (${response.status})`,
          body.code,
          response.status,
        );
      }
      const deleted = (await response.json().catch(() => ({}))) as { version?: unknown };
      return typeof deleted.version === 'number' && Number.isInteger(deleted.version) && deleted.version >= 1
        ? deleted.version
        : expectedVersion + 1;
    },
    async callTool<T extends Record<string, unknown>>(
      tool: IntakeToolName,
      args: Record<string, unknown>,
    ): Promise<T> {
      const enclave = typeof args.namespace === 'string' && args.namespace.trim()
        ? args.namespace.trim()
        : state.enclave;
      const response = await authenticatedRequest(INTAKE_CALL_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(enclave ? { 'X-Modulo-Enclave': enclave } : {}),
        },
        body: JSON.stringify({ tool, arguments: args }),
      });
      const result = (await response.json().catch(() => ({}))) as T & {
        error?: { code?: string; message?: string };
        code?: string;
        message?: string;
      };
      if (!response.ok || result.error) {
        const code = result.error?.code ?? result.code;
        const message = result.error?.message ?? result.message ?? code ?? `Noesis request failed (${response.status})`;
        throw new IntakeCallError(message, code, response.status);
      }
      return result;
    },
    getActiveEnclave(): string {
      return state.enclave;
    },
  };
}

function getBackend(): IntakeSessionBackend {
  return activeBackend ?? createDefaultBackend();
}

export function configureIntakeSessionBackend(backend: IntakeSessionBackend | null): void {
  activeBackend = backend;
}

export async function callIntakeTool<T extends Record<string, unknown> = Record<string, unknown>>(
  tool: IntakeToolName,
  args: Record<string, unknown>,
): Promise<T> {
  return getBackend().callTool<T>(tool, args);
}

function extractRawUnmetChecksFromResponse(payload: Record<string, unknown>): unknown[] {
  const exitGate = isRecord(payload.exit_gate) ? payload.exit_gate : null;
  const sources = [
    payload.unmet_checks,
    payload.unmet_completion_checks,
    exitGate?.unmet_checks,
    exitGate?.unmet_completion_checks,
  ];
  const collected: unknown[] = [];
  for (const src of sources) {
    if (Array.isArray(src)) collected.push(...src);
  }
  if (Array.isArray(payload.checks)) {
    for (const item of payload.checks) {
      if (!isRecord(item)) continue;
      const status = typeof item.status === 'string' ? item.status.trim().toLowerCase() : '';
      if (item.passed === false || item.ok === false || item.met === false
        || status === 'unmet' || status === 'failed' || status === 'fail') {
        collected.push(item);
      }
    }
  }
  return collected;
}

function isExitGatePassed(payload: Record<string, unknown>): boolean {
  const unmet = extractRawUnmetChecksFromResponse(payload);
  if (unmet.length > 0) return false;
  if (payload.exit_gate_passed === false) return false;
  const status = typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : '';
  return payload.exit_gate_passed === true || status === 'completed';
}

export function setIntakeEnclave(enclave: string): void {
  const normalized = enclave.trim() || DEFAULT_INTAKE_ENCLAVE;
  updateState({ ...state, enclave: normalized }, false);
}

export function createIntakeRequestKey(prefix: string): string {
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `modulo-intake-${prefix}-${suffix}`;
}

function defaultRemediationForCode(code: string): PreflightRemediationLink {
  const normalized = code.toLowerCase();
  if (normalized.includes('scope') || normalized.includes('enclave') || normalized.includes('unauthorized')
    || normalized.includes('credential') || normalized.includes('token') || normalized.includes('auth')) {
    return { label: 'Open Integration & Enclave Settings', href: '/settings?section=integrations', code };
  }
  if (normalized.includes('feed') || normalized.includes('subscription') || normalized.includes('source')) {
    return { label: 'Configure Feed Subscriptions', href: '/information-intake?tab=feeds', code };
  }
  if (normalized.includes('profile') || normalized.includes('model') || normalized.includes('tlp')
    || normalized.includes('cloud') || normalized.includes('privacy')) {
    return { label: 'Review Runtime & Privacy Profile', href: '/settings?section=privacy', code };
  }
  return { label: 'Open Intake Readiness & Diagnostics', href: '/information-intake?tab=readiness', code };
}

function parseRemediationLinks(raw: unknown, fallbackCode?: string): PreflightRemediationLink[] {
  if (!Array.isArray(raw)) {
    if (isRecord(raw) && typeof raw.href === 'string' && raw.href.trim()) {
      return [{
        label: typeof raw.label === 'string' && raw.label.trim() ? raw.label : 'Resolve blocker',
        href: raw.href,
        ...(typeof raw.code === 'string' ? { code: raw.code } : fallbackCode ? { code: fallbackCode } : {}),
      }];
    }
    return [];
  }
  const links: PreflightRemediationLink[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.href !== 'string' || !item.href.trim()) continue;
    links.push({
      label: typeof item.label === 'string' && item.label.trim() ? item.label : 'Resolve blocker',
      href: item.href,
      ...(typeof item.code === 'string' ? { code: item.code } : fallbackCode ? { code: fallbackCode } : {}),
    });
  }
  return links;
}

function parseBlockerEntries(raw: unknown): PreflightBlocker[] {
  if (!Array.isArray(raw)) return [];
  const blockers: PreflightBlocker[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      const code = item.trim();
      blockers.push({
        code,
        detail: code,
        remediation: [defaultRemediationForCode(code)],
      });
      continue;
    }
    if (!isRecord(item)) continue;
    const code = typeof item.code === 'string' && item.code.trim() ? item.code.trim() : 'preflight_blocked';
    const detail = typeof item.detail === 'string' && item.detail.trim()
      ? item.detail.trim()
      : typeof item.message === 'string' && item.message.trim()
        ? item.message.trim()
        : code;
    const explicitLinks = [
      ...parseRemediationLinks(item.remediation, code),
      ...(typeof item.href === 'string' && item.href.trim()
        ? [{
          label: typeof item.label === 'string' && item.label.trim() ? item.label : 'Resolve blocker',
          href: item.href,
          code,
        }]
        : []),
    ];
    blockers.push({
      code,
      detail,
      remediation: explicitLinks.length > 0 ? explicitLinks : [defaultRemediationForCode(`${code} ${detail}`)],
    });
  }
  return blockers;
}

function dedupeLinks(links: readonly PreflightRemediationLink[]): PreflightRemediationLink[] {
  const seen = new Set<string>();
  const out: PreflightRemediationLink[] = [];
  for (const link of links) {
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
  }
  return out;
}

export function evaluatePreflightReadiness(
  response: Record<string, unknown>,
  mode: IntakeModeId,
  enclave: string,
  prompt: string,
  requestKey: string,
): PreflightBlockerState | null {
  const topReady = typeof response.ready === 'boolean' ? response.ready : undefined;
  let modeReady: boolean | undefined;
  let modeEntry: Record<string, unknown> | undefined;

  if (Array.isArray(response.modes)) {
    for (const entry of response.modes) {
      if (!isRecord(entry)) continue;
      const entryMode = normalizeModeId(entry.slug ?? entry.mode, 'exploration');
      const rawEntryMode = typeof entry.slug === 'string' ? entry.slug : typeof entry.mode === 'string' ? entry.mode : '';
      if (rawEntryMode && entryMode === mode) {
        modeEntry = entry;
        if (typeof entry.ready === 'boolean') modeReady = entry.ready;
        else if (typeof entry.native_start_possible === 'boolean') modeReady = entry.native_start_possible;
        break;
      }
    }
  }

  const ready = modeReady !== undefined ? modeReady : topReady !== undefined ? topReady : true;
  if (ready) return null;

  const blockers = [
    ...parseBlockerEntries(response.blockers),
    ...(modeEntry ? parseBlockerEntries(modeEntry.blockers) : []),
  ];
  if (blockers.length === 0) {
    const reason = typeof response.reason === 'string' && response.reason.trim()
      ? response.reason.trim()
      : 'preflight_not_ready';
    blockers.push({
      code: reason,
      detail: `Mode "${mode}" is not ready to start in enclave "${enclave}".`,
      remediation: [defaultRemediationForCode(reason)],
    });
  }

  const remediation = dedupeLinks([
    ...parseRemediationLinks(response.remediation),
    ...(modeEntry ? parseRemediationLinks(modeEntry.remediation) : []),
    ...blockers.flatMap((b) => b.remediation),
  ]);

  return {
    mode,
    enclave,
    prompt,
    requestKey,
    blockers,
    remediation: remediation.length > 0 ? remediation : [defaultRemediationForCode(mode)],
  };
}

function loadInitialState(): IntakeSessionStoreState {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return EMPTY_STATE;
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<SessionStorageTickMirror>;
    if (!Array.isArray(parsed.sessions)) return EMPTY_STATE;
    const revisions: Record<string, number> = {};
    if (isRecord(parsed.revisions)) {
      for (const [key, value] of Object.entries(parsed.revisions)) {
        const valid = normalizePositiveInt(value);
        if (valid !== undefined) revisions[key] = valid;
      }
    }
    return {
      ...EMPTY_STATE,
      activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : null,
      sessions: parsed.sessions,
      revisions,
      lastParkedAt: typeof parsed.lastParkedAt === 'string' ? parsed.lastParkedAt : null,
      lastTickAt: typeof parsed.lastTickAt === 'string' ? parsed.lastTickAt : null,
    };
  } catch {
    return EMPTY_STATE;
  }
}

function mirrorTickState(next: IntakeSessionStoreState): void {
  const mirror: SessionStorageTickMirror = {
    activeSessionId: next.activeSessionId,
    sessions: next.sessions,
    revisions: next.revisions,
    lastParkedAt: next.lastParkedAt,
    lastTickAt: next.lastTickAt,
  };
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(mirror));
    }
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function updateState(next: IntakeSessionStoreState, writeMirror = true): void {
  state = next;
  if (writeMirror) mirrorTickState(next);
  for (const listener of listeners) listener();
}

function upsertSession(
  sessions: readonly IntakeSession[],
  session: IntakeSession,
): readonly IntakeSession[] {
  const exists = sessions.some((s) => s.sessionId === session.sessionId);
  if (exists) {
    return sessions.map((s) => (s.sessionId === session.sessionId ? session : s));
  }
  return [session, ...sessions].slice(0, 25);
}

function reconcileSessionFromServer(
  payload: Record<string, unknown>,
  fallback: {
    sessionId?: string;
    mode: IntakeModeId;
    intent: string;
    workflow?: string;
    decimalPacks?: readonly string[];
    durationMinutes?: number;
    status?: IntakeSessionStatus;
    originSessionId?: string;
    originMode?: IntakeModeId;
  },
): { session: IntakeSession; revision: number } {
  const sessionId = typeof payload.session_id === 'string' && payload.session_id.trim()
    ? payload.session_id.trim()
    : typeof payload.sessionId === 'string' && payload.sessionId.trim()
      ? payload.sessionId.trim()
      : fallback.sessionId ?? createIntakeRequestKey('session');

  const existing = getIntakeSessionById(sessionId);
  const mode = normalizeModeId(payload.mode ?? existing?.mode, fallback.mode);
  const def = getIntakeMode(mode);
  const rawStatus = typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : undefined;
  const status: IntakeSessionStatus = rawStatus && VALID_STATUSES.has(rawStatus as IntakeSessionStatus)
    ? (rawStatus as IntakeSessionStatus)
    : fallback.status ?? existing?.status ?? 'active';

  const durationMinutes = normalizePositiveInt(payload.duration_minutes)
    ?? fallback.durationMinutes
    ?? existing?.durationMinutes
    ?? def.defaultMinutes;

  const rawRemaining = typeof payload.remaining_seconds === 'number' && Number.isFinite(payload.remaining_seconds)
    ? Math.max(0, Math.round(payload.remaining_seconds))
    : undefined;

  const decimalPacks = normalizeStringArray(payload.decimal_packs)
    ?? (fallback.decimalPacks ? [...fallback.decimalPacks] : undefined)
    ?? (existing ? [...existing.decimalPacks] : [...def.defaultDecimalPacks]);

  const nowIso = new Date().toISOString();
  const baseSession = existing ?? createIntakeSession({
    sessionId,
    mode,
    intent: typeof payload.intent === 'string' ? payload.intent : fallback.intent,
    durationMinutes,
    decimalPacks,
    workflow: typeof payload.workflow === 'string' ? payload.workflow : fallback.workflow,
    originSessionId: typeof payload.origin_session_id === 'string'
      ? payload.origin_session_id
      : fallback.originSessionId,
    originMode: typeof payload.origin_mode === 'string'
      ? normalizeModeId(payload.origin_mode)
      : fallback.originMode,
  });

  const session: IntakeSession = {
    ...baseSession,
    sessionId,
    mode,
    label: def.label,
    intent: typeof payload.intent === 'string' ? payload.intent : (fallback.intent || baseSession.intent),
    status,
    durationMinutes,
    hardCapMinutes: normalizePositiveInt(payload.hard_cap_minutes) ?? baseSession.hardCapMinutes ?? def.hardCapMinutes,
    remainingSeconds: rawRemaining ?? baseSession.remainingSeconds,
    decimalPacks,
    workflow: typeof payload.workflow === 'string' ? payload.workflow : (fallback.workflow ?? baseSession.workflow),
    startedAt: typeof payload.started_at === 'string' ? payload.started_at : baseSession.startedAt,
    updatedAt: typeof payload.updated_at === 'string' ? payload.updated_at : nowIso,
  };

  const prevRev = state.revisions[sessionId] ?? 1;
  const serverRev = normalizePositiveInt(payload.revision);
  const revision = serverRev ?? prevRev;

  return { session, revision };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function ensurePendingOpVersion(backend: IntakeSessionBackend): Promise<number> {
  if (state.pendingOpLoaded) return state.pendingOpVersion;
  const loaded = await backend.loadPendingOp();
  updateState({
    ...state,
    pendingOp: loaded.op,
    pendingOpVersion: loaded.version,
    pendingOpLoaded: true,
  }, false);
  return loaded.version;
}

async function executeStartPipeline(
  backend: IntakeSessionBackend,
  op: PendingIntakeOp,
  savedVersion: number,
): Promise<SubmitIntakeStartResult> {
  const routeRes = await backend.callTool<Record<string, unknown>>('route_intake_mode', {
    namespace: op.enclave,
    prompt: op.prompt,
    request_key: op.request_key,
  });

  const localRoute = routeIntakeMode(op.prompt);
  const routedMode = normalizeModeId(routeRes.mode ?? routeRes.slug, op.mode || localRoute.mode);
  const routedWorkflow = typeof routeRes.workflow === 'string' && routeRes.workflow.trim()
    ? routeRes.workflow.trim()
    : op.workflow ?? localRoute.workflow;
  const routedPacks = normalizeStringArray(routeRes.decimal_packs)
    ?? (op.decimalPacks ? [...op.decimalPacks] : localRoute.decimalPacks);

  let currentVersion = savedVersion;
  let activeOp: PendingIntakeOp = op;
  if (routedMode !== op.mode || routedWorkflow !== op.workflow) {
    activeOp = {
      ...op,
      mode: routedMode,
      workflow: routedWorkflow,
      decimalPacks: routedPacks,
    };
    currentVersion = await backend.savePendingOp(activeOp, currentVersion);
    updateState({ ...state, pendingOp: activeOp, pendingOpVersion: currentVersion }, false);
  }

  const preflightRes = await backend.callTool<Record<string, unknown>>('preflight_intake_mode', {
    namespace: op.enclave,
    mode: routedMode,
    request_key: op.request_key,
  });

  const blockerState = evaluatePreflightReadiness(
    preflightRes,
    routedMode,
    op.enclave,
    op.prompt,
    op.request_key,
  );
  if (blockerState) {
    const clearedVersion = await backend.clearPendingOp(currentVersion).catch(() => currentVersion);
    updateState({
      ...state,
      pendingOp: null,
      pendingOpVersion: clearedVersion,
      preflightBlockers: blockerState,
      isPending: false,
      lastError: null,
    }, false);
    return { status: 'blocked', preflight: blockerState };
  }

  const startRes = await backend.callTool<Record<string, unknown>>('start_intake_mode', {
    namespace: op.enclave,
    mode: routedMode,
    request_key: op.request_key,
    intent: op.prompt,
    workflow: routedWorkflow,
    decimal_packs: routedPacks,
    ...(op.durationMinutes !== undefined ? { duration_minutes: op.durationMinutes } : {}),
  });

  const { session, revision } = reconcileSessionFromServer(startRes, {
    mode: routedMode,
    intent: op.prompt,
    workflow: routedWorkflow,
    decimalPacks: routedPacks,
    durationMinutes: op.durationMinutes,
    status: 'active',
  });

  const clearedVersion = await backend.clearPendingOp(currentVersion).catch(() => currentVersion);
  const pausedOthers = state.sessions.map((existing) => (
    existing.sessionId !== session.sessionId && existing.status === 'active'
      ? pauseIntakeSession(existing)
      : existing
  ));

  updateState({
    ...state,
    activeSessionId: session.sessionId,
    sessions: upsertSession(pausedOthers, session),
    revisions: { ...state.revisions, [session.sessionId]: revision },
    lastTickAt: new Date().toISOString(),
    pendingOp: null,
    pendingOpVersion: clearedVersion,
    pendingOpLoaded: true,
    preflightBlockers: null,
    isPending: false,
    lastError: null,
  }, true);

  return {
    status: 'started',
    session,
    idempotent: Boolean(startRes.idempotent),
    route: routeRes,
  };
}

export async function submitIntakeStart(input: SubmitIntakeStartInput = {}): Promise<SubmitIntakeStartResult> {
  const backend = getBackend();
  const prompt = (input.prompt ?? '').trim();
  const localRoute = routeIntakeMode(prompt);
  const mode = input.mode ?? localRoute.mode;
  const enclave = (input.enclave ?? backend.getActiveEnclave()).trim() || DEFAULT_INTAKE_ENCLAVE;
  const requestKey = input.requestKey ?? createIntakeRequestKey('start');

  const pendingOp: PendingIntakeOp = {
    request_key: requestKey,
    kind: 'start',
    mode,
    prompt,
    enclave,
    workflow: input.workflow ?? localRoute.workflow,
    decimalPacks: input.decimalPacks ?? localRoute.decimalPacks,
    ...(input.durationMinutes !== undefined ? { durationMinutes: input.durationMinutes } : {}),
    createdAt: new Date().toISOString(),
    attemptCount: 1,
  };

  let savedVersion: number;
  try {
    const currentVersion = await ensurePendingOpVersion(backend);
    savedVersion = await backend.savePendingOp(pendingOp, currentVersion);
    updateState({
      ...state,
      pendingOp,
      pendingOpVersion: savedVersion,
      pendingOpLoaded: true,
      preflightBlockers: null,
      isPending: true,
      lastError: null,
    }, false);
  } catch (error) {
    const msg = errorMessage(error);
    updateState({ ...state, isPending: false, lastError: msg }, false);
    return { status: 'error', error: msg };
  }

  try {
    return await executeStartPipeline(backend, pendingOp, savedVersion);
  } catch (error) {
    const msg = errorMessage(error);
    updateState({
      ...state,
      pendingOp,
      pendingOpVersion: savedVersion,
      isPending: false,
      lastError: msg,
    }, false);
    return { status: 'pending_retry', pendingOp, error: msg };
  }
}

async function executeCommandOp(
  backend: IntakeSessionBackend,
  op: PendingIntakeOp,
  savedVersion: number,
  options?: { onParked?: () => void },
): Promise<SubmitIntakeCommandResult> {
  const sessionId = op.sessionId;
  const expectedRevision = op.expectedRevision ?? (sessionId ? state.revisions[sessionId] ?? 1 : 1);
  if (!sessionId) {
    return { status: 'no_session' };
  }

  const commandArgs: Record<string, unknown> = {
    namespace: op.enclave,
    session_id: sessionId,
    command_key: op.request_key,
    request_key: op.request_key,
    expected_revision: expectedRevision,
    action: op.kind,
    ...(op.kind === 'extend' && op.durationMinutes !== undefined ? { duration_minutes: op.durationMinutes } : {}),
    ...(op.kind === 'promote' ? { target_mode: op.targetMode ?? 'deep_research' } : {}),
    ...(op.prompt ? { payload: { intent: op.prompt } } : {}),
  };

  const res = await backend.callTool<Record<string, unknown>>('command_intake_mode', commandArgs);
  const existing = getIntakeSessionById(sessionId);
  const now = new Date();
  const completeExitGatePassed = op.kind === 'complete' ? isExitGatePassed(res) : undefined;
  const nextStatus: IntakeSessionStatus = op.kind === 'pause'
    ? 'paused'
    : op.kind === 'park'
      ? 'parked'
      : op.kind === 'complete'
        ? (completeExitGatePassed ? 'completed' : (existing?.status && existing.status !== 'completed' ? existing.status : 'active'))
        : 'active';

  let sessions = state.sessions;
  let activeSessionId = state.activeSessionId;
  let revisions = { ...state.revisions };
  let targetSession: IntakeSession;
  let nextLastParkedAt = state.lastParkedAt;

  if (op.kind === 'promote') {
    const targetMode = op.targetMode ?? 'deep_research';
    const childId = typeof res.child_session_id === 'string' && res.child_session_id.trim()
      ? res.child_session_id.trim()
      : typeof res.session_id === 'string' && res.session_id.trim() && res.session_id !== sessionId
        ? res.session_id.trim()
        : undefined;
    if (existing) {
      const { parent, child } = promoteIntakeSession(existing, targetMode, {
        intent: op.prompt || undefined,
        durationMinutes: op.durationMinutes,
        decimalPacks: op.decimalPacks,
      });
      const reconciledChild = reconcileSessionFromServer(res, {
        sessionId: childId ?? child.sessionId,
        mode: targetMode,
        intent: child.intent,
        decimalPacks: child.decimalPacks,
        durationMinutes: child.durationMinutes,
        status: 'active',
        originSessionId: parent.sessionId,
        originMode: parent.mode,
      });
      targetSession = reconciledChild.session;
      sessions = upsertSession(upsertSession(sessions, parent), targetSession);
      activeSessionId = targetSession.sessionId;
      revisions = {
        ...revisions,
        [parent.sessionId]: normalizePositiveInt(res.parent_revision) ?? expectedRevision + 1,
        [targetSession.sessionId]: reconciledChild.revision,
      };
    } else {
      const reconciled = reconcileSessionFromServer(res, {
        sessionId: childId,
        mode: targetMode,
        intent: op.prompt,
        decimalPacks: op.decimalPacks,
        durationMinutes: op.durationMinutes,
        status: 'active',
        originSessionId: sessionId,
        originMode: op.mode,
      });
      targetSession = reconciled.session;
      sessions = upsertSession(sessions, targetSession);
      activeSessionId = targetSession.sessionId;
      revisions = { ...revisions, [targetSession.sessionId]: reconciled.revision };
    }
  } else {
    const extendedDuration = op.kind === 'extend' && existing
      ? existing.durationMinutes + (op.durationMinutes ?? 15)
      : undefined;
    const extendedRemaining = op.kind === 'extend' && existing
      ? existing.remainingSeconds + (op.durationMinutes ?? 15) * 60
      : undefined;
    const reconciled = reconcileSessionFromServer(res, {
      sessionId,
      mode: op.mode,
      intent: op.prompt,
      decimalPacks: op.decimalPacks,
      durationMinutes: extendedDuration,
      status: nextStatus,
    });
    targetSession = op.kind === 'extend' && typeof res.remaining_seconds !== 'number' && extendedRemaining !== undefined
      ? { ...reconciled.session, remainingSeconds: extendedRemaining }
      : reconciled.session;
    if (op.kind === 'complete' && !completeExitGatePassed && targetSession.status === 'completed') {
      // Fail-closed: never transition to terminal completed when exit gate fails.
      targetSession = {
        ...targetSession,
        status: existing?.status && existing.status !== 'completed' ? existing.status : 'active',
      };
    }
    const serverRev = normalizePositiveInt(res.revision);
    revisions = {
      ...revisions,
      [targetSession.sessionId]: op.kind === 'complete' && !completeExitGatePassed
        ? (serverRev ?? expectedRevision)
        : (serverRev ?? expectedRevision + 1),
    };
    sessions = upsertSession(sessions, targetSession);
    if (op.kind === 'complete' && completeExitGatePassed) {
      activeSessionId = activeSessionId === targetSession.sessionId ? null : activeSessionId;
    } else {
      activeSessionId = targetSession.sessionId;
    }
    if (op.kind === 'park') {
      nextLastParkedAt = now.toISOString();
    }
  }

  const clearedVersion = await backend.clearPendingOp(savedVersion).catch(() => savedVersion);
  updateState({
    ...state,
    activeSessionId,
    sessions,
    revisions,
    lastParkedAt: nextLastParkedAt,
    lastTickAt: now.toISOString(),
    pendingOp: null,
    pendingOpVersion: clearedVersion,
    pendingOpLoaded: true,
    isPending: false,
    lastError: null,
  }, true);

  if (op.kind === 'park') {
    options?.onParked?.();
  }

  return {
    status: 'ok',
    session: targetSession,
    idempotent: Boolean(res.idempotent),
    ...(op.kind === 'complete' ? { exitGatePassed: completeExitGatePassed, raw: res } : {}),
  };
}

export async function submitIntakeCommand(
  kind: SubmitIntakeCommandKind,
  options?: SubmitIntakeCommandOptions,
): Promise<SubmitIntakeCommandResult> {
  const active = getActiveIntakeSession();
  if (!active) return { status: 'no_session' };

  const backend = getBackend();
  const enclave = (options?.enclave ?? backend.getActiveEnclave()).trim() || DEFAULT_INTAKE_ENCLAVE;
  const expectedRevision = state.revisions[active.sessionId] ?? 1;
  const requestKey = options?.requestKey ?? createIntakeRequestKey(kind);

  const pendingOp: PendingIntakeOp = {
    request_key: requestKey,
    kind,
    mode: active.mode,
    prompt: options?.intent ?? active.intent,
    enclave,
    ...(kind === 'extend' ? { durationMinutes: options?.durationMinutes ?? 15 } : {}),
    ...(kind === 'promote' ? { targetMode: options?.targetMode ?? 'deep_research' } : {}),
    decimalPacks: options?.decimalPacks ?? active.decimalPacks,
    sessionId: active.sessionId,
    expectedRevision,
    createdAt: new Date().toISOString(),
    attemptCount: 1,
  };

  let savedVersion: number;
  try {
    const currentVersion = await ensurePendingOpVersion(backend);
    savedVersion = await backend.savePendingOp(pendingOp, currentVersion);
    updateState({
      ...state,
      pendingOp,
      pendingOpVersion: savedVersion,
      pendingOpLoaded: true,
      isPending: true,
      lastError: null,
    }, false);
  } catch (error) {
    const msg = errorMessage(error);
    updateState({ ...state, isPending: false, lastError: msg }, false);
    return { status: 'error', error: msg };
  }

  try {
    return await executeCommandOp(backend, pendingOp, savedVersion, { onParked: options?.onParked });
  } catch (error) {
    const msg = errorMessage(error);
    updateState({
      ...state,
      pendingOp,
      pendingOpVersion: savedVersion,
      isPending: false,
      lastError: msg,
    }, false);
    return { status: 'pending_retry', pendingOp, error: msg };
  }
}

export async function replayPendingIntakeOp(): Promise<ReplayPendingIntakeResult> {
  if (inFlightReplay) return inFlightReplay;

  const task = (async (): Promise<ReplayPendingIntakeResult> => {
    const backend = getBackend();
    let loaded: PendingOpRecord;
    try {
      loaded = await backend.loadPendingOp();
    } catch {
      return { status: 'none' };
    }

    updateState({
      ...state,
      pendingOp: loaded.op,
      pendingOpVersion: loaded.version,
      pendingOpLoaded: true,
    }, false);

    if (!loaded.op) return { status: 'none' };
    const op = loaded.op;
    updateState({ ...state, isPending: true, lastError: null }, false);

    try {
      if (op.kind === 'start') {
        const res = await executeStartPipeline(backend, op, loaded.version);
        if (res.status === 'started') {
          return { status: 'replayed', op, session: res.session, idempotent: res.idempotent };
        }
        if (res.status === 'blocked') {
          return { status: 'blocked', op, preflight: res.preflight };
        }
        return {
          status: 'pending_retry',
          op,
          error: res.error,
        };
      }

      const cmdRes = await executeCommandOp(backend, op, loaded.version);
      if (cmdRes.status === 'ok') {
        return { status: 'replayed', op, session: cmdRes.session, idempotent: cmdRes.idempotent };
      }
      return {
        status: 'pending_retry',
        op,
        error: cmdRes.status === 'no_session' ? 'Missing target session for replay' : cmdRes.error,
      };
    } catch (error) {
      const msg = errorMessage(error);
      updateState({ ...state, pendingOp: op, pendingOpVersion: loaded.version, isPending: false, lastError: msg }, false);
      return { status: 'pending_retry', op, error: msg };
    }
  })();

  inFlightReplay = task;
  try {
    return await task;
  } finally {
    inFlightReplay = null;
  }
}

export function clearPreflightBlockers(): void {
  if (!state.preflightBlockers) return;
  updateState({ ...state, preflightBlockers: null }, false);
}

export async function dismissPendingIntakeOp(): Promise<void> {
  if (!state.pendingOp) return;
  const backend = getBackend();
  const clearedVersion = await backend.clearPendingOp(state.pendingOpVersion).catch(() => state.pendingOpVersion);
  updateState({
    ...state,
    pendingOp: null,
    pendingOpVersion: clearedVersion,
    lastError: null,
  }, false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): IntakeSessionStoreState {
  return state;
}

export function getActiveIntakeSession(): IntakeSession | null {
  if (!state.activeSessionId) return null;
  return state.sessions.find((s) => s.sessionId === state.activeSessionId) ?? null;
}

export function getIntakeSessionById(sessionId: string): IntakeSession | undefined {
  return state.sessions.find((s) => s.sessionId === sessionId);
}

export function getIntakeSessionRevision(sessionId: string): number {
  return state.revisions[sessionId] ?? 1;
}

export function getPendingIntakeOp(): PendingIntakeOp | null {
  return state.pendingOp;
}

export function getPreflightBlockers(): PreflightBlockerState | null {
  return state.preflightBlockers;
}

export function startIntakeSession(input: CreateIntakeSessionInput): IntakeSession {
  const session = createIntakeSession(input);
  const pausedOthers = state.sessions.map((existing) => (
    existing.status === 'active' ? pauseIntakeSession(existing) : existing
  ));
  updateState({
    ...state,
    activeSessionId: session.sessionId,
    sessions: upsertSession(pausedOthers, session),
    revisions: { ...state.revisions, [session.sessionId]: state.revisions[session.sessionId] ?? 1 },
    lastTickAt: new Date().toISOString(),
  }, true);
  return session;
}

export function routeAndStartIntakeSession(prompt: string): { route: IntakeRouteResult; session: IntakeSession } {
  const route = routeIntakeMode(prompt);
  const session = startIntakeSession({
    mode: route.mode,
    intent: prompt,
    decimalPacks: route.decimalPacks,
    workflow: route.workflow,
  });
  return { route, session };
}

export function toggleIntakeSessionPause(): IntakeSession | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const updated = active.status === 'active' ? pauseIntakeSession(active) : resumeIntakeSession(active);
  updateState({
    ...state,
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? updated : s)),
  }, true);
  return updated;
}

export function promoteActiveIntakeSession(
  targetMode: IntakeModeId = 'deep_research',
  options?: { intent?: string; durationMinutes?: number; decimalPacks?: readonly string[] },
): { parent: IntakeSession; child: IntakeSession } | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const { parent, child } = promoteIntakeSession(active, targetMode, options);
  updateState({
    ...state,
    activeSessionId: child.sessionId,
    sessions: upsertSession(
      state.sessions.map((s) => (s.sessionId === parent.sessionId ? parent : s)),
      child,
    ),
    revisions: { ...state.revisions, [child.sessionId]: 1 },
  }, true);
  return { parent, child };
}

export function parkActiveIntakeSession(): IntakeSession | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const now = new Date();
  const parked = parkIntakeSession(active, now);
  updateState({
    ...state,
    activeSessionId: active.sessionId,
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? parked : s)),
    lastParkedAt: now.toISOString(),
  }, true);
  return parked;
}

export function completeActiveIntakeSession(): void {
  const active = getActiveIntakeSession();
  if (!active) return;
  const nowIso = new Date().toISOString();
  updateState({
    ...state,
    activeSessionId: null,
    sessions: state.sessions.map((s) => (
      s.sessionId === active.sessionId ? { ...s, status: 'completed', updatedAt: nowIso } : s
    )),
  }, true);
}

/** Strictly a <=60-second UI tick mirror stored in sessionStorage (REQ-034). */
export function tickActiveIntakeSession(elapsedSeconds: number): void {
  const active = getActiveIntakeSession();
  if (!active || active.status !== 'active') return;
  const clampedElapsed = Math.min(Math.max(0, elapsedSeconds), TICK_MIRROR_MAX_SECONDS);
  if (clampedElapsed === 0) return;
  const updated = tickIntakeSession(active, clampedElapsed);
  if (updated.remainingSeconds === active.remainingSeconds) return;
  updateState({
    ...state,
    lastTickAt: new Date().toISOString(),
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? updated : s)),
  }, true);
}

export function resetIntakeSessionStore(): void {
  state = EMPTY_STATE;
  inFlightReplay = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
  for (const listener of listeners) listener();
}

export function reloadIntakeSessionFromStorageMirror(): void {
  inFlightReplay = null;
  state = loadInitialState();
  for (const listener of listeners) listener();
}

export function useIntakeSession() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const activeSession = snapshot.activeSessionId
    ? snapshot.sessions.find((s) => s.sessionId === snapshot.activeSessionId) ?? null
    : null;
  const isRunning = activeSession?.status === 'active';

  useEffect(() => {
    if (!snapshot.pendingOpLoaded) {
      void replayPendingIntakeOp();
    }
  }, [snapshot.pendingOpLoaded]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      tickActiveIntakeSession(TICK_MIRROR_MAX_SECONDS);
    }, TICK_MIRROR_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const pauseOrResume = (options?: SubmitIntakeCommandOptions) => {
    const current = getActiveIntakeSession();
    if (!current) return Promise.resolve<SubmitIntakeCommandResult>({ status: 'no_session' });
    const kind: SubmitIntakeCommandKind = current.status === 'active' ? 'pause' : 'resume';
    return submitIntakeCommand(kind, options);
  };

  return {
    session: activeSession,
    sessions: snapshot.sessions,
    revisions: snapshot.revisions,
    lastParkedAt: snapshot.lastParkedAt,
    lastTickAt: snapshot.lastTickAt,
    enclave: snapshot.enclave,
    pendingOp: snapshot.pendingOp,
    preflightBlockers: snapshot.preflightBlockers,
    isPending: snapshot.isPending,
    lastError: snapshot.lastError,
    start: startIntakeSession,
    routeAndStart: routeAndStartIntakeSession,
    submitStart: submitIntakeStart,
    togglePause: toggleIntakeSessionPause,
    pauseOrResume,
    extend: (durationMinutes = 15, options?: Omit<SubmitIntakeCommandOptions, 'durationMinutes'>) => (
      submitIntakeCommand('extend', { ...options, durationMinutes })
    ),
    promote: promoteActiveIntakeSession,
    promoteAsync: (
      targetMode: IntakeModeId = 'deep_research',
      options?: Omit<SubmitIntakeCommandOptions, 'targetMode'>,
    ) => submitIntakeCommand('promote', { ...options, targetMode }),
    park: parkActiveIntakeSession,
    parkAsync: (options?: SubmitIntakeCommandOptions) => submitIntakeCommand('park', options),
    complete: completeActiveIntakeSession,
    submitComplete: (options?: SubmitIntakeCommandOptions) => submitIntakeCommand('complete', options),
    replayPending: replayPendingIntakeOp,
    dismissPending: dismissPendingIntakeOp,
    clearPreflightBlockers,
  };
}
