// Uphill discovery links, RAID/RTM receipt advancement, and parked mission session selectors (WBS 4.4).
import type { IntakeModeId, IntakeSession } from '../knowledge/intakeModes';
import { startIntakeSession } from '../knowledge/useIntakeSession';
import { sha256 } from './advancedTools';
import { intakeCall, type IntakeResult } from './plugins/builtins/noesisIntakeApi';
import { sweApi, type Raid, type Scope, type SwePackage } from './swe/sweApi';

export const HILL_CREST_PCT = 50;
export const UPHILL_COMPLETION_MODES = ['problem_solving', 'decision_support'] as const;
export type UphillCompletionMode = (typeof UPHILL_COMPLETION_MODES)[number];

export type UphillLinkKind = 'wbs_package' | 'mission' | 'raid' | 'rtm';

export interface UphillWorkspaceLink {
  system: 'modulo';
  workspace_id: string;
  kind: UphillLinkKind;
  id: string;
  version: number;
}

export interface BuildWorkspaceLinksInput {
  workspaceId?: string;
  packageId?: string | null;
  packageVersion?: number;
  missionId?: string | null;
  missionVersion?: number;
  raidId?: string | null;
  raidVersion?: number;
  rtmKey?: string | null;
  rtmVersion?: number;
}

export interface PendingUphillLinkRecord {
  packageId: string;
  scope: Scope;
  pkg: SwePackage;
  existingRaid?: Raid;
  existingRtmKey?: string;
  sessionId?: string;
}

export interface StartUphillDiscoveryInput {
  namespace: string;
  intent: string;
  workspaceLinks: UphillWorkspaceLink[];
  mode?: 'Problem-Solving' | 'Decision Support' | 'Deep Research';
  intakeMode?: IntakeModeId;
  decimalPacks?: readonly string[];
  trail?: readonly string[];
  enclaveCustody?: string;
  requestKey?: string;
  pendingLink?: Omit<PendingUphillLinkRecord, 'sessionId'>;
}

export interface StartUphillDiscoveryResult {
  remote: IntakeResult & { session_id?: string; revision?: number; status?: string };
  local: IntakeSession;
  workspaceLinks: UphillWorkspaceLink[];
}

export interface SessionReceiptInput {
  session_id: string;
  mode: string;
  status: string;
  revision?: number;
  receipt_digest?: string;
  receipt_sha256?: string;
  workspace_links?: readonly UphillWorkspaceLink[];
}

export interface AttachReceiptInput {
  scope: Scope;
  pkg: SwePackage;
  session: SessionReceiptInput;
  existingRaid?: Raid;
  existingRtmKey?: string;
  now?: Date;
}

export type UphillAdvancementResult =
  | {
      advanced: true;
      receiptDigest: string;
      hillPositionPct: number;
      raidId: string;
      rtmKey: string | null;
      updatedPackage: SwePackage;
    }
  | {
      advanced: false;
      reason: 'not_completed' | 'mode_not_eligible' | 'missing_workspace_link';
    };

const PENDING_LINKS_KEY = 'modulo.uphill-discovery.pending-links.v1';
const HEX64_RE = /^[0-9a-f]{64}$/i;
const SHA256_PREFIX_RE = /^sha256:([0-9a-f]{64})$/i;

const pendingLinksMemory = new Map<string, PendingUphillLinkRecord>();

export function isUphillItem(hillPositionPct: number): boolean {
  return hillPositionPct < HILL_CREST_PCT;
}

export function computeHillCrestPosition(currentPct: number): number {
  return Math.max(currentPct, HILL_CREST_PCT);
}

export function normalizeSessionMode(mode: string): string {
  return mode.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function isAdvancingSessionMode(mode: string): mode is UphillCompletionMode {
  const normalized = normalizeSessionMode(mode);
  return (UPHILL_COMPLETION_MODES as readonly string[]).includes(normalized);
}

export function buildUphillWorkspaceLinks(input: BuildWorkspaceLinksInput): UphillWorkspaceLink[] {
  const workspaceId = input.workspaceId?.trim() || 'personal';
  const links: UphillWorkspaceLink[] = [];
  if (input.packageId) {
    links.push({
      system: 'modulo',
      workspace_id: workspaceId,
      kind: 'wbs_package',
      id: input.packageId,
      version: Math.max(1, input.packageVersion ?? 1),
    });
  }
  if (input.missionId) {
    links.push({
      system: 'modulo',
      workspace_id: workspaceId,
      kind: 'mission',
      id: input.missionId,
      version: Math.max(1, input.missionVersion ?? 1),
    });
  }
  if (input.raidId) {
    links.push({
      system: 'modulo',
      workspace_id: workspaceId,
      kind: 'raid',
      id: input.raidId,
      version: Math.max(1, input.raidVersion ?? 1),
    });
  }
  if (input.rtmKey) {
    links.push({
      system: 'modulo',
      workspace_id: workspaceId,
      kind: 'rtm',
      id: input.rtmKey,
      version: Math.max(1, input.rtmVersion ?? 1),
    });
  }
  return links;
}

export function selectParkedMissionSessions(
  sessions: readonly IntakeSession[],
  missionId: string,
): IntakeSession[] {
  return sessions.filter(
    (session) =>
      session.status === 'parked' &&
      Boolean(session.workspaceLinks?.some((link) => link.kind === 'mission' && link.id === missionId)),
  );
}

export function formatReceiptDigest(raw: string): string {
  const trimmed = raw.trim();
  const prefixed = SHA256_PREFIX_RE.exec(trimmed);
  if (prefixed) return `sha256:${prefixed[1].toLowerCase()}`;
  if (HEX64_RE.test(trimmed)) return `sha256:${trimmed.toLowerCase()}`;
  return trimmed;
}

export async function computeSessionReceiptDigest(session: SessionReceiptInput): Promise<string> {
  const provided = session.receipt_digest ?? session.receipt_sha256;
  if (provided) {
    const formatted = formatReceiptDigest(provided);
    if (SHA256_PREFIX_RE.test(formatted)) {
      return formatted;
    }
  }
  const canonical = JSON.stringify({
    session_id: session.session_id,
    mode: normalizeSessionMode(session.mode),
    status: session.status,
    revision: session.revision ?? 1,
    workspace_links: session.workspace_links ?? [],
  });
  const hex = await sha256(canonical);
  return `sha256:${hex}`;
}

function makeRequestKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function mapToIntakeModeId(mode: 'Problem-Solving' | 'Decision Support' | 'Deep Research'): IntakeModeId {
  if (mode === 'Decision Support') return 'decision_support';
  if (mode === 'Deep Research') return 'deep_research';
  return 'problem_solving';
}

function persistPendingLinks(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const entries = [...pendingLinksMemory.entries()];
    window.sessionStorage.setItem(PENDING_LINKS_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

function hydratePendingLinks(): void {
  if (pendingLinksMemory.size > 0) return;
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const raw = window.sessionStorage.getItem(PENDING_LINKS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as [string, PendingUphillLinkRecord][];
    if (!Array.isArray(parsed)) return;
    for (const [key, value] of parsed) {
      if (typeof key === 'string' && value && typeof value === 'object') {
        pendingLinksMemory.set(key, value);
      }
    }
  } catch {
    // Ignore malformed storage data.
  }
}

export function registerPendingUphillLink(record: PendingUphillLinkRecord): void {
  pendingLinksMemory.set(record.packageId, record);
  persistPendingLinks();
}

export function getPendingUphillLink(packageId: string): PendingUphillLinkRecord | undefined {
  hydratePendingLinks();
  return pendingLinksMemory.get(packageId);
}

export function clearPendingUphillLink(packageId: string): void {
  pendingLinksMemory.delete(packageId);
  persistPendingLinks();
}

export function resetPendingUphillLinks(): void {
  pendingLinksMemory.clear();
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(PENDING_LINKS_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
}

export async function startUphillDiscoverySession(
  input: StartUphillDiscoveryInput,
): Promise<StartUphillDiscoveryResult> {
  const mode = input.mode ?? 'Problem-Solving';
  const intakeMode = input.intakeMode ?? mapToIntakeModeId(mode);
  const requestKey = input.requestKey ?? makeRequestKey('modulo-uphill');
  const decimalPacks = input.decimalPacks?.length ? [...input.decimalPacks] : undefined;
  const enclaveCustody = input.enclaveCustody ?? input.namespace;

  const remote = await intakeCall<IntakeResult & { session_id?: string; revision?: number; status?: string }>(
    'start_intake_mode',
    {
      namespace: input.namespace,
      mode,
      request_key: requestKey,
      intent: input.intent,
      workspace_links: input.workspaceLinks,
      ...(decimalPacks ? { decimal_packs: decimalPacks } : {}),
    },
  );

  const sessionId = typeof remote.session_id === 'string' && remote.session_id ? remote.session_id : undefined;
  const local = startIntakeSession({
    mode: intakeMode,
    intent: input.intent,
    decimalPacks,
    sessionId,
    workspaceLinks: input.workspaceLinks,
    trail: input.trail,
    enclaveCustody,
  });

  if (input.pendingLink) {
    registerPendingUphillLink({
      ...input.pendingLink,
      sessionId: local.sessionId,
    });
  }

  return { remote, local, workspaceLinks: input.workspaceLinks };
}

function appendDigestOnce(existing: string, tag: string): string {
  if (existing.includes(tag)) return existing;
  return existing.trim() ? `${existing.trim()} | ${tag}` : tag;
}

export async function attachReceiptAndAdvancePackage(
  input: AttachReceiptInput,
): Promise<UphillAdvancementResult> {
  const { scope, pkg, session, existingRaid, existingRtmKey, now = new Date() } = input;
  if (session.status !== 'completed') {
    return { advanced: false, reason: 'not_completed' };
  }
  if (!isAdvancingSessionMode(session.mode)) {
    return { advanced: false, reason: 'mode_not_eligible' };
  }
  const links = session.workspace_links ?? [];
  const hasPackageLink = links.some((link) => link.kind === 'wbs_package' && link.id === pkg.package_id);
  if (!hasPackageLink) {
    return { advanced: false, reason: 'missing_workspace_link' };
  }

  const receiptDigest = await computeSessionReceiptDigest(session);
  const receiptTag = `[receipt: ${receiptDigest}]`;
  const normalizedMode = normalizeSessionMode(session.mode);
  const note = `Uphill discovery receipt: ${receiptDigest} (session ${session.session_id}, mode ${normalizedMode})`;

  const linkedRaidId = links.find((link) => link.kind === 'raid')?.id;
  const raidId = existingRaid?.raid_id ?? linkedRaidId ?? `raid-uphill-${pkg.package_id}`;
  const raidBody: Raid = existingRaid
    ? {
        ...existingRaid,
        mitigation_or_test: appendDigestOnce(existingRaid.mitigation_or_test, receiptTag),
        status: existingRaid.status === 'open' ? 'validated' : existingRaid.status,
        updated_at: now.toISOString(),
      }
    : {
        raid_id: raidId,
        raid_kind: 'assumption',
        title: `Uphill discovery: ${pkg.wbs_code} ${pkg.title}`,
        likelihood_1_5: null,
        impact_1_5: null,
        mitigation_or_test: appendDigestOnce(note, receiptTag),
        owner_daci_driver: '',
        due_at: null,
        status: 'validated',
        history: [],
        updated_at: now.toISOString(),
      };
  await sweApi.save(scope, 'raid', raidId, raidBody);

  const rtmKey =
    existingRtmKey ??
    links.find((link) => link.kind === 'rtm')?.id ??
    pkg.acceptance_ears_json[0]?.id ??
    null;
  if (rtmKey) {
    await sweApi.confirm(scope, rtmKey, note);
  }

  const hillPositionPct = computeHillCrestPosition(pkg.hill_position_pct);
  const updatedPackage = await sweApi.savePackage(scope, pkg.package_id, {
    hill_position_pct: hillPositionPct,
  });

  return {
    advanced: true,
    receiptDigest,
    hillPositionPct,
    raidId,
    rtmKey,
    updatedPackage,
  };
}
