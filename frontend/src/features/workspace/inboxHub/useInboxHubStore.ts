import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ENCLAVE_LIST,
  computeSnoozeIso,
  emptyInboxWorkspaceData,
  enclaveMetaFor,
  evaluateLocalOpsecPreflight,
  extractLocalEntities,
  isAirgapEnclave,
  isOpsecAirlockGreen,
  newInboxId,
  parseInboxWorkspaceData,
  type BoundaryItem,
  type BoundaryItemStatus,
  type CaptureRouteTarget,
  type CustodyEnclave,
  type ExtractedEntities,
  type GateVerdict,
  type InboxHubBootstrap,
  type InboxScope,
  type InboxWorkspaceData,
  type LedgerEntry,
  type LedgerVerifyResult,
  type OpaqueForeignInboxCount,
  type OpsecPreflight,
} from './inboxHubModel';
import {
  InboxHubApiError,
  inboxHubApi,
  isInboxHubBackendUnavailable,
  type CreateBoundaryItemPayload,
  type DecideGatePayload,
  type DecideGateResponse,
  type StageOutboundPayload,
  type UpdateBoundaryItemPayload,
} from './inboxHubApi';
import { useCaptures, type Capture } from '../inbox/useCaptures';
import {
  newParaId,
  type ParaProject,
  type ParaResource,
  type ParaTask,
  type Priority,
} from '../para';
import { useParaStore } from '../useParaStore';
import { useServerWorkspaceStore } from '../useWorkspaceStore';
import { extractDocument } from '../documentExtraction';
import { uploadFile } from '../workspaceTools/attachments';
import type { Lens } from '../plugins/modes';

const UNDO_TTL_MS = 10_000;
const SEVENTY_TWO_HOURS_MS = 72 * 60 * 60 * 1000;
const GENESIS_MERKLE_ROOT = '0000000000000000000000000000000000000000000000000000000000000000';

export type SnoozePreset = 'after_focus' | 'tomorrow_0900' | 'next_monday';

interface LocalBoundaryFallbackStore {
  version: 1;
  items: BoundaryItem[];
  ledger: LedgerEntry[];
}

function emptyFallbackStore(): LocalBoundaryFallbackStore {
  return { version: 1, items: [], ledger: [] };
}

function parseFallbackStore(raw: unknown): LocalBoundaryFallbackStore {
  if (!raw || typeof raw !== 'object') return emptyFallbackStore();
  const obj = raw as Partial<LocalBoundaryFallbackStore>;
  return {
    version: 1,
    items: Array.isArray(obj.items) ? obj.items : [],
    ledger: Array.isArray(obj.ledger) ? obj.ledger : [],
  };
}

interface UndoRecord {
  id: string;
  label: string;
  expiresAt: number;
  undo: () => Promise<void> | void;
}

export interface CreateQuickCaptureInput {
  title: string;
  body?: string;
  captureKind?: ExtractedEntities['captureKind'];
  audioDurationLabel?: string;
  fileName?: string;
  noteId?: number;
  tlp?: BoundaryItem['tlp'];
  missionId?: string;
  custodyTier?: CustodyEnclave;
}

export interface RouteCaptureOptions {
  title?: string;
  body?: string;
  projectId?: string;
  areaId?: string;
  priority?: Priority;
  dueDate?: string;
  estimatedMinutes?: number;
  tags?: string[];
  counterparty?: string;
}

export interface UseInboxHubStoreOptions {
  lens?: Lens;
  initialScope?: InboxScope;
  /** Callback to create a real Vault note when routing a capture or uploading a file. */
  onCreateVaultNote?: (
    title: string,
    content: string,
    tags?: string[],
  ) => Promise<number | undefined> | number | undefined;
}

function defaultCleanPreflight(tlp: BoundaryItem['tlp']): OpsecPreflight {
  return {
    tlpCeilingPass: true,
    tlpCeilingDetail: `TLP ceiling verified (${tlp})`,
    bloomClean: true,
    bloomHitCount: 0,
    metadataScrubbed: true,
    metadataIssues: [],
  };
}

function mapLegacyCaptureKind(kind: Capture['kind']): ExtractedEntities['captureKind'] {
  if (kind === 'Voice') return 'voice';
  if (kind === 'Receipt') return 'receipt';
  if (kind === 'Link') return 'clip';
  return 'text';
}

function noteIdFromSource(sourceId?: string): number | undefined {
  if (!sourceId?.startsWith('note:')) return undefined;
  const n = Number(sourceId.slice(5));
  return Number.isSafeInteger(n) ? n : undefined;
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  const part = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  return (part + part + part + part).slice(0, 64);
}

function isSameUtcDay(iso: string, ref: Date): boolean {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  return (
    parsed.getUTCFullYear() === ref.getUTCFullYear() &&
    parsed.getUTCMonth() === ref.getUTCMonth() &&
    parsed.getUTCDate() === ref.getUTCDate()
  );
}

function computeExpiringClocks(items: BoundaryItem[]): BoundaryItem[] {
  const now = Date.now();
  const horizon = now + SEVENTY_TWO_HOURS_MS;
  return items
    .filter((item) => {
      if (
        item.status === 'archived' ||
        item.status === 'routed' ||
        item.status === 'signed_released'
      ) {
        return false;
      }
      const dueRaw = item.slaDueAt ?? item.snoozedUntil;
      if (!dueRaw) return false;
      const dueMs = Date.parse(dueRaw);
      if (Number.isNaN(dueMs)) return false;
      return dueMs <= horizon;
    })
    .sort((a, b) => {
      const aMs = Date.parse(a.slaDueAt ?? a.snoozedUntil ?? '') || Number.MAX_SAFE_INTEGER;
      const bMs = Date.parse(b.slaDueAt ?? b.snoozedUntil ?? '') || Number.MAX_SAFE_INTEGER;
      return aMs - bMs;
    });
}

function enclavesForScope(scope: InboxScope): CustodyEnclave[] {
  if (scope === 'workspace') {
    return ['personal_vault', 'internal_eng'];
  }
  return [scope];
}

function writeEnclaveForScope(scope: InboxScope): CustodyEnclave {
  if (scope === 'workspace') return 'personal_vault';
  return scope;
}

function buildLocalLedgerResult(
  entries: LedgerEntry[],
  enclaves: CustodyEnclave[],
): LedgerVerifyResult {
  const allowed = new Set(enclaves);
  const scoped = entries
    .filter((entry) => allowed.has(entry.custodyTier))
    .sort((a, b) => (Date.parse(a.signedAt) || 0) - (Date.parse(b.signedAt) || 0) || a.seqNo - b.seqNo);
  const now = new Date();
  const todayReceiptsCount = scoped.filter((entry) => isSameUtcDay(entry.signedAt, now)).length;
  if (scoped.length === 0) {
    return {
      valid: true,
      status: 'EMPTY',
      totalEntries: 0,
      verifiedCount: 0,
      todayReceiptsCount: 0,
      latestMerkleRoot: GENESIS_MERKLE_ROOT,
      entries: [],
    };
  }

  // Verify each enclave's chain independently so multi-enclave workspace view validates cleanly
  let verifiedCount = 0;
  let latestRoot = GENESIS_MERKLE_ROOT;
  for (const enclave of enclaves) {
    const chain = entries
      .filter((e) => e.custodyTier === enclave)
      .sort((a, b) => a.seqNo - b.seqNo);
    let prevRoot = GENESIS_MERKLE_ROOT;
    for (const entry of chain) {
      if (entry.prevMerkleRoot !== prevRoot) {
        return {
          valid: false,
          status: 'MERKLE_CHAIN_BROKEN',
          totalEntries: scoped.length,
          verifiedCount,
          todayReceiptsCount,
          latestMerkleRoot: chain[chain.length - 1].entryMerkleRoot,
          brokenSeqNo: entry.seqNo,
          brokenReason: `Expected prevMerkleRoot ${prevRoot.slice(0, 12)}…, found ${entry.prevMerkleRoot.slice(0, 12)}…`,
          entries: scoped,
        };
      }
      prevRoot = entry.entryMerkleRoot;
      latestRoot = prevRoot;
      verifiedCount += 1;
    }
  }

  return {
    valid: true,
    status: 'VERIFIED',
    totalEntries: scoped.length,
    verifiedCount,
    todayReceiptsCount,
    latestMerkleRoot: latestRoot,
    entries: scoped,
  };
}

function mergeBootstraps(
  bootstraps: InboxHubBootstrap[],
  scope: InboxScope,
  quietMode: boolean,
): InboxHubBootstrap {
  const includedSet = new Set(enclavesForScope(scope));
  const itemsById = new Map<string, BoundaryItem>();
  const bufferedById = new Map<string, BoundaryItem>();
  const clocksById = new Map<string, BoundaryItem>();
  const foreignByTier = new Map<CustodyEnclave, OpaqueForeignInboxCount>();

  let todayReceipts = 0;
  let anyBroken = false;
  let anyVerified = false;
  let latestRoot = GENESIS_MERKLE_ROOT;

  for (const b of bootstraps) {
    for (const item of b.items) itemsById.set(item.itemId, item);
    for (const item of b.quietBufferedItems) bufferedById.set(item.itemId, item);
    for (const item of b.expiringClocks) clocksById.set(item.itemId, item);
    for (const fc of b.opaqueForeignCounts) {
      if (includedSet.has(fc.custodyTier)) continue;
      const existing = foreignByTier.get(fc.custodyTier);
      if (!existing) {
        foreignByTier.set(fc.custodyTier, fc);
      } else {
        foreignByTier.set(fc.custodyTier, {
          custodyTier: fc.custodyTier,
          pendingGatesCount: Math.max(existing.pendingGatesCount, fc.pendingGatesCount),
          urgentSlaCount: Math.max(existing.urgentSlaCount, fc.urgentSlaCount),
        });
      }
    }
    todayReceipts += b.todaySignedReceiptsCount;
    if (b.ledgerStatus === 'MERKLE_CHAIN_BROKEN') anyBroken = true;
    else if (b.ledgerStatus === 'VERIFIED') anyVerified = true;
    if (b.latestMerkleRoot && b.latestMerkleRoot !== GENESIS_MERKLE_ROOT) {
      latestRoot = b.latestMerkleRoot;
    }
  }

  return {
    activeEnclave: writeEnclaveForScope(scope),
    quietMode,
    items: [...itemsById.values()],
    quietBufferedCount: bufferedById.size,
    quietBufferedItems: [...bufferedById.values()],
    expiringClocks: [...clocksById.values()],
    opaqueForeignCounts: [...foreignByTier.values()],
    todaySignedReceiptsCount: todayReceipts,
    ledgerStatus: anyBroken ? 'MERKLE_CHAIN_BROKEN' : anyVerified ? 'VERIFIED' : 'EMPTY',
    latestMerkleRoot: latestRoot,
  };
}

function buildLocalBootstrap(
  store: LocalBoundaryFallbackStore,
  scope: InboxScope,
  quietMode: boolean,
): InboxHubBootstrap {
  const now = Date.now();
  const urgentThreshold = now + 24 * 60 * 60 * 1000;
  const included = enclavesForScope(scope);
  const includedSet = new Set(included);
  const scopedItems = store.items.filter((item) => includedSet.has(item.custodyTier));

  const quietBufferedItems: BoundaryItem[] = [];
  const visibleItems: BoundaryItem[] = [];
  for (const item of scopedItems) {
    const isExplicitBuffered = item.status === 'buffered_quiet';
    const isQuietSuppressed =
      quietMode &&
      item.status === 'triage' &&
      item.streamKind !== 'reviewer_gate' &&
      item.streamKind !== 'outbound_quarantine' &&
      item.praxisBlockerCount === 0;
    if (isExplicitBuffered || isQuietSuppressed) {
      quietBufferedItems.push(item);
    } else {
      visibleItems.push(item);
    }
  }

  const opaqueForeignCounts: OpaqueForeignInboxCount[] = ENCLAVE_LIST.filter(
    (meta) => !includedSet.has(meta.id),
  ).map((meta) => {
    const foreignActive = store.items.filter(
      (item) => item.custodyTier === meta.id && item.status === 'triage',
    );
    const pendingGatesCount = foreignActive.filter(
      (item) => item.streamKind === 'reviewer_gate' || item.streamKind === 'outbound_quarantine',
    ).length;
    const urgentSlaCount = foreignActive.filter((item) => {
      if (!item.slaDueAt) return false;
      const ms = Date.parse(item.slaDueAt);
      return !Number.isNaN(ms) && ms <= urgentThreshold;
    }).length;
    return {
      custodyTier: meta.id,
      pendingGatesCount,
      urgentSlaCount,
    };
  });

  const ledgerCheck = buildLocalLedgerResult(store.ledger, included);

  return {
    activeEnclave: writeEnclaveForScope(scope),
    quietMode,
    items: visibleItems,
    quietBufferedCount: quietBufferedItems.length,
    quietBufferedItems,
    expiringClocks: computeExpiringClocks(scopedItems),
    opaqueForeignCounts,
    todaySignedReceiptsCount: ledgerCheck.todayReceiptsCount,
    ledgerStatus: ledgerCheck.status,
    latestMerkleRoot: ledgerCheck.latestMerkleRoot,
  };
}

export function useInboxHubStore(options: UseInboxHubStoreOptions = {}) {
  const { lens = 'standard', initialScope = 'workspace', onCreateVaultNote } = options;

  const [scope, setScope] = useState<InboxScope>(initialScope);
  const activeEnclave: CustodyEnclave = writeEnclaveForScope(scope);
  const [quietMode, setQuietMode] = useState<boolean>(lens === 'off-hours');
  const [backendMode, setBackendMode] = useState<'remote' | 'local_fallback'>('remote');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [remoteBootstrap, setRemoteBootstrap] = useState<InboxHubBootstrap | null>(null);
  const [remoteLedgerVerify, setRemoteLedgerVerify] = useState<LedgerVerifyResult | null>(null);
  const [recentCompleted, setRecentCompleted] = useState<BoundaryItem[]>([]);

  useEffect(() => {
    setQuietMode(lens === 'off-hours');
  }, [lens]);

  const [workspaceData, setWorkspaceData, workspaceReady] =
    useServerWorkspaceStore<InboxWorkspaceData>(
      'inbox-hub',
      'workspace',
      'modulo.inbox.hub.v1',
      emptyInboxWorkspaceData(),
      parseInboxWorkspaceData,
      undefined,
      'Inbox Hub',
    );

  const [fallbackStore, setFallbackStore] = useServerWorkspaceStore<LocalBoundaryFallbackStore>(
    'inbox-hub',
    'boundary-fallback',
    'modulo.inbox.hub.boundary-fallback.v1',
    emptyFallbackStore(),
    parseFallbackStore,
    undefined,
    'Inbox Hub Boundary',
  );

  const capturesBridge = useCaptures();
  const [para, setPara] = useParaStore();

  // 10-second Undo stack
  const [undoStack, setUndoStack] = useState<UndoRecord[]>([]);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pruneExpiredUndo = useCallback(() => {
    const now = Date.now();
    setUndoStack((prev) => prev.filter((entry) => entry.expiresAt > now));
  }, []);

  useEffect(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (undoStack.length === 0) return;
    const earliest = Math.min(...undoStack.map((u) => u.expiresAt));
    const delay = Math.max(50, earliest - Date.now() + 25);
    undoTimerRef.current = setTimeout(pruneExpiredUndo, delay);
    return () => {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
    };
  }, [undoStack, pruneExpiredUndo]);

  const pushUndo = useCallback((label: string, undo: () => Promise<void> | void) => {
    const entry: UndoRecord = {
      id: newInboxId('undo'),
      label,
      expiresAt: Date.now() + UNDO_TTL_MS,
      undo,
    };
    setUndoStack((prev) => [...prev.filter((item) => item.expiresAt > Date.now()), entry]);
  }, []);

  const undoLast = useCallback(async (): Promise<boolean> => {
    const now = Date.now();
    const active = undoStack.filter((entry) => entry.expiresAt > now);
    if (active.length === 0) {
      setUndoStack([]);
      return false;
    }
    const last = active[active.length - 1];
    setUndoStack(active.slice(0, -1));
    await last.undo();
    return true;
  }, [undoStack]);

  const dismissUndo = useCallback(() => {
    setUndoStack([]);
  }, []);

  const lastUndoLabel = undoStack.length > 0 ? undoStack[undoStack.length - 1].label : null;

  // Fetch remote bootstrap from /api/inbox-hub/*
  const refresh = useCallback(
    async (scopeOverride?: InboxScope, quietOverride?: boolean) => {
      const targetScope = scopeOverride ?? scope;
      const targetQuiet = quietOverride ?? quietMode;
      const enclaves = enclavesForScope(targetScope);
      setLoading(true);
      setError(null);
      try {
        const results = await Promise.all(
          enclaves.map((enc) => inboxHubApi.bootstrap(enc, targetQuiet)),
        );
        const merged =
          results.length === 1 ? results[0] : mergeBootstraps(results, targetScope, targetQuiet);
        setRemoteBootstrap(merged);
        setBackendMode('remote');
      } catch (err) {
        if (isInboxHubBackendUnavailable(err)) {
          setBackendMode('local_fallback');
          setRemoteBootstrap(null);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load Inbox');
        }
      } finally {
        setLoading(false);
      }
    },
    [scope, quietMode],
  );

  const refreshLedger = useCallback(
    async (scopeOverride?: InboxScope): Promise<LedgerVerifyResult> => {
      const targetScope = scopeOverride ?? scope;
      const enclaves = enclavesForScope(targetScope);
      if (backendMode === 'remote') {
        try {
          const results = await Promise.all(enclaves.map((enc) => inboxHubApi.verifyLedger(enc)));
          const broken = results.find((r) => r.status === 'MERKLE_CHAIN_BROKEN');
          const entries = results
            .flatMap((r) => r.entries)
            .sort((a, b) => (Date.parse(b.signedAt) || 0) - (Date.parse(a.signedAt) || 0));
          const merged: LedgerVerifyResult = {
            valid: !broken,
            status: broken
              ? 'MERKLE_CHAIN_BROKEN'
              : entries.length > 0
                ? 'VERIFIED'
                : 'EMPTY',
            totalEntries: results.reduce((sum, r) => sum + r.totalEntries, 0),
            verifiedCount: results.reduce((sum, r) => sum + r.verifiedCount, 0),
            todayReceiptsCount: results.reduce((sum, r) => sum + r.todayReceiptsCount, 0),
            latestMerkleRoot:
              results.find((r) => r.latestMerkleRoot !== GENESIS_MERKLE_ROOT)?.latestMerkleRoot ??
              GENESIS_MERKLE_ROOT,
            brokenSeqNo: broken?.brokenSeqNo,
            brokenReason: broken?.brokenReason,
            entries,
          };
          setRemoteLedgerVerify(merged);
          return merged;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) {
            setError(err instanceof Error ? err.message : 'Failed to verify ledger');
          } else {
            setBackendMode('local_fallback');
          }
        }
      }
      const localResult = buildLocalLedgerResult(fallbackStore.ledger, enclaves);
      setRemoteLedgerVerify(localResult);
      return localResult;
    },
    [scope, backendMode, fallbackStore.ledger],
  );

  useEffect(() => {
    void refresh(scope, quietMode);
  }, [scope, quietMode, refresh]);

  const effectiveBootstrap = useMemo<InboxHubBootstrap>(() => {
    if (backendMode === 'remote' && remoteBootstrap) {
      return remoteBootstrap;
    }
    return buildLocalBootstrap(fallbackStore, scope, quietMode);
  }, [backendMode, remoteBootstrap, fallbackStore, scope, quietMode]);

  const effectiveLedgerVerify = useMemo<LedgerVerifyResult>(() => {
    if (backendMode === 'remote' && remoteLedgerVerify) {
      return remoteLedgerVerify;
    }
    return buildLocalLedgerResult(fallbackStore.ledger, enclavesForScope(scope));
  }, [backendMode, remoteLedgerVerify, fallbackStore.ledger, scope]);

  // Bridge live useCaptures() into non-airgap scopes (never leaks into airgap enclaves)
  const bridgedCaptureItems = useMemo<BoundaryItem[]>(() => {
    if (isAirgapEnclave(scope)) {
      return [];
    }
    const existingLocalIds = new Set<string>();
    for (const item of [...effectiveBootstrap.items, ...effectiveBootstrap.quietBufferedItems]) {
      if (item.localCaptureId) existingLocalIds.add(item.localCaptureId);
      if (item.itemId.startsWith('cap-local-')) {
        existingLocalIds.add(item.itemId.slice('cap-local-'.length));
      }
    }
    const targetEnclave: CustodyEnclave =
      scope === 'internal_eng' ? 'internal_eng' : 'personal_vault';
    const defaultTlp = enclaveMetaFor(targetEnclave).defaultTlp;
    return capturesBridge.captures
      .filter((cap) => !existingLocalIds.has(cap.id))
      .map((cap): BoundaryItem => {
        const title = cap.title.trim() || (cap.noteOnly ? 'Note capture' : 'Untitled capture');
        const detail = cap.detail ?? '';
        const entities = extractLocalEntities(`${title}\n${detail}`);
        const linkedNoteId = noteIdFromSource(cap.sourceId);
        return {
          itemId: `cap-local-${cap.id}`,
          localCaptureId: cap.id,
          custodyTier: targetEnclave,
          tlp: defaultTlp,
          streamKind: 'raw_capture',
          sourcePluginId: 'inbox.universal_capture',
          status: 'triage',
          title,
          summaryPreview: detail,
          praxisBlockerCount: 0,
          clingoPriorityRank: 50,
          opsecPreflight: defaultCleanPreflight(defaultTlp),
          extractedEntities: {
            ...entities,
            captureKind: mapLegacyCaptureKind(cap.kind),
            noteId: linkedNoteId,
          },
          gatePayload: cap.sourceId ? { sourceId: cap.sourceId } : {},
          createdAt: cap.capturedAt,
          updatedAt: cap.capturedAt,
        };
      });
  }, [scope, capturesBridge.captures, effectiveBootstrap.items, effectiveBootstrap.quietBufferedItems]);

  const items = useMemo<BoundaryItem[]>(() => {
    const merged = [...effectiveBootstrap.items, ...bridgedCaptureItems];
    return merged.sort((a, b) => {
      if (a.praxisBlockerCount !== b.praxisBlockerCount) {
        return b.praxisBlockerCount - a.praxisBlockerCount;
      }
      if (a.clingoPriorityRank !== b.clingoPriorityRank) {
        return a.clingoPriorityRank - b.clingoPriorityRank;
      }
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    });
  }, [effectiveBootstrap.items, bridgedCaptureItems]);

  const completedItems = useMemo<BoundaryItem[]>(() => {
    const allowed = new Set(enclavesForScope(scope));
    const fromFallback = fallbackStore.items.filter(
      (i) =>
        allowed.has(i.custodyTier) &&
        (i.status === 'archived' || i.status === 'routed' || i.status === 'signed_released'),
    );
    const byId = new Map<string, BoundaryItem>();
    for (const item of [...recentCompleted, ...fromFallback]) {
      if (allowed.has(item.custodyTier)) {
        byId.set(item.itemId, item);
      }
    }
    return [...byId.values()].sort(
      (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
    );
  }, [fallbackStore.items, recentCompleted, scope]);

  const expiringClocks = useMemo<BoundaryItem[]>(() => {
    if (effectiveBootstrap.expiringClocks.length > 0) {
      return effectiveBootstrap.expiringClocks;
    }
    return computeExpiringClocks(items);
  }, [effectiveBootstrap.expiringClocks, items]);

  const recordCompleted = useCallback((item: BoundaryItem, status: BoundaryItemStatus) => {
    setRecentCompleted((prev) => [
      { ...item, status, updatedAt: new Date().toISOString() },
      ...prev.filter((p) => p.itemId !== item.itemId).slice(0, 99),
    ]);
  }, []);

  // --- Mutations ---

  const createItem = useCallback(
    async (payload: CreateBoundaryItemPayload): Promise<BoundaryItem> => {
      const now = new Date().toISOString();
      const tlp = payload.tlp ?? enclaveMetaFor(payload.custodyTier).defaultTlp;
      const entities =
        payload.extractedEntities ??
        extractLocalEntities(`${payload.title}\n${payload.summaryPreview ?? ''}`);
      if (backendMode === 'remote') {
        try {
          const created = await inboxHubApi.createItem({
            ...payload,
            tlp,
            extractedEntities: entities,
          });
          await refresh(scope, quietMode);
          return created;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
      }

      const artifactSha256 =
        payload.artifactSha256 ??
        (await sha256Hex(
          JSON.stringify({
            title: payload.title,
            summaryPreview: payload.summaryPreview ?? '',
            gatePayload: payload.gatePayload ?? {},
          }),
        ));
      const created: BoundaryItem = {
        itemId: newInboxId('bi'),
        custodyTier: payload.custodyTier,
        tlp,
        streamKind: payload.streamKind,
        sourcePluginId: payload.sourcePluginId ?? 'inbox.universal_capture',
        status: payload.status ?? 'triage',
        title: payload.title.trim(),
        summaryPreview: payload.summaryPreview ?? '',
        artifactSha256,
        praxisBlockerCount: payload.praxisBlockerCount ?? 0,
        clingoPriorityRank: payload.clingoPriorityRank ?? 50,
        contactId: payload.contactId,
        missionId: payload.missionId,
        opsecPreflight: payload.opsecPreflight ?? defaultCleanPreflight(tlp),
        extractedEntities: entities,
        gatePayload: payload.gatePayload ?? {},
        slaDueAt: payload.slaDueAt,
        snoozedUntil: payload.snoozedUntil,
        createdAt: now,
        updatedAt: now,
      };
      setFallbackStore((prev) => ({
        ...prev,
        items: [created, ...prev.items],
      }));
      return created;
    },
    [backendMode, quietMode, refresh, scope, setFallbackStore],
  );

  const createCapture = useCallback(
    async (input: CreateQuickCaptureInput): Promise<BoundaryItem> => {
      const title = input.title.trim();
      const body = input.body?.trim() ?? '';
      const entities = extractLocalEntities(`${title}\n${body}`);
      entities.captureKind = input.captureKind ?? 'text';
      if (input.audioDurationLabel) entities.audioDurationLabel = input.audioDurationLabel;
      if (input.fileName) entities.fileName = input.fileName;
      if (input.noteId !== undefined) entities.noteId = input.noteId;

      const targetEnclave = input.custodyTier ?? activeEnclave;
      const tlp = input.tlp ?? enclaveMetaFor(targetEnclave).defaultTlp;
      return createItem({
        custodyTier: targetEnclave,
        tlp,
        streamKind: 'raw_capture',
        sourcePluginId:
          input.captureKind === 'encrypted_drop'
            ? 'inbox.encrypted_drop'
            : input.captureKind === 'voice'
              ? 'inbox.voice_memo'
              : input.captureKind === 'receipt'
                ? 'inbox.receipt_ocr'
                : 'inbox.universal_capture',
        status: 'triage',
        title,
        summaryPreview: body,
        missionId: input.missionId,
        extractedEntities: entities,
        gatePayload: {
          ...(input.fileName ? { fileName: input.fileName } : {}),
          ...(input.noteId !== undefined ? { noteId: input.noteId } : {}),
        },
        slaDueAt: entities.isoDates[0] ? `${entities.isoDates[0]}T17:00:00.000Z` : undefined,
      });
    },
    [activeEnclave, createItem],
  );

  /**
   * Real file/image/PDF/email/voice capture:
   * - Reads text for .md/.txt/.eml
   * - Runs OCR via /api/knowledge/extract for PDFs and images
   * - Creates a Vault note and attaches the original file via /api/attachments/upload
   */
  const createFileCapture = useCallback(
    async (
      file: File,
      titleOverride?: string,
      notes?: string,
    ): Promise<{ item: BoundaryItem; attachmentWarning?: string }> => {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error('Choose a file smaller than 10 MB.');
      }

      const textual = /\.(md|txt|eml)$/i.test(file.name) || file.type.startsWith('text/');
      const isAudio = file.type.startsWith('audio/');
      const isScanned =
        !textual &&
        !isAudio &&
        (file.type === 'application/pdf' ||
          file.type.startsWith('image/') ||
          /\.pdf$/i.test(file.name));

      let extractedText = '';
      if (textual) {
        extractedText = (await file.text()).slice(0, 180_000);
      } else if (isScanned) {
        try {
          extractedText = (await extractDocument(file, file.name)).text.trim();
        } catch (err) {
          extractedText = `Text extraction unavailable: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      const title = titleOverride?.trim() || file.name;
      const bodyParts = [notes?.trim(), extractedText].filter(Boolean);
      const body = bodyParts.join('\n\n');

      let noteId: number | undefined;
      let attachmentWarning: string | undefined;
      if (onCreateVaultNote) {
        try {
          noteId = await onCreateVaultNote(title, body || `Attached file: ${file.name}`);
          if (noteId !== undefined) {
            await uploadFile(noteId, file);
          }
        } catch (err) {
          attachmentWarning =
            err instanceof Error ? err.message : 'File captured, but attachment upload failed.';
        }
      }

      const captureKind: ExtractedEntities['captureKind'] = isAudio
        ? 'voice'
        : isScanned
          ? 'receipt'
          : 'file';

      const item = await createCapture({
        title,
        body: body || `Attached ${file.name}`,
        captureKind,
        fileName: file.name,
        noteId,
      });
      return { item, attachmentWarning };
    },
    [createCapture, onCreateVaultNote],
  );

  const updateItem = useCallback(
    async (itemId: string, patch: UpdateBoundaryItemPayload): Promise<BoundaryItem | null> => {
      const now = new Date().toISOString();
      if (backendMode === 'remote' && !itemId.startsWith('cap-local-')) {
        try {
          const updated = await inboxHubApi.updateItem(itemId, patch);
          await refresh(scope, quietMode);
          return updated;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
      }

      // If editing a bridged local capture, update PARA inbox directly
      if (itemId.startsWith('cap-local-') && (patch.title !== undefined || patch.summaryPreview !== undefined)) {
        const localId = itemId.slice('cap-local-'.length);
        setPara((prev) => ({
          ...prev,
          inbox: prev.inbox.map((entry) =>
            entry.id === localId
              ? {
                  ...entry,
                  title: patch.title ?? entry.title,
                  detail: patch.summaryPreview ?? entry.detail,
                }
              : entry,
          ),
        }));
      }

      let updatedResult: BoundaryItem | null = null;
      setFallbackStore((prev) => ({
        ...prev,
        items: prev.items.map((item) => {
          if (item.itemId !== itemId) return item;
          const next: BoundaryItem = {
            ...item,
            status: patch.status ?? item.status,
            title: patch.title ?? item.title,
            summaryPreview: patch.summaryPreview ?? item.summaryPreview,
            tlp: patch.tlp ?? item.tlp,
            slaDueAt: patch.slaDueAt === null ? undefined : (patch.slaDueAt ?? item.slaDueAt),
            snoozedUntil:
              patch.snoozedUntil === null ? undefined : (patch.snoozedUntil ?? item.snoozedUntil),
            contactId:
              patch.contactId === null ? undefined : (patch.contactId ?? item.contactId),
            missionId:
              patch.missionId === null ? undefined : (patch.missionId ?? item.missionId),
            opsecPreflight: patch.opsecPreflight ?? item.opsecPreflight,
            extractedEntities: patch.extractedEntities ?? item.extractedEntities,
            gatePayload: patch.gatePayload ?? item.gatePayload,
            artifactSha256: patch.artifactSha256 ?? item.artifactSha256,
            updatedAt: now,
          };
          updatedResult = next;
          return next;
        }),
      }));
      return updatedResult;
    },
    [backendMode, quietMode, refresh, scope, setFallbackStore, setPara],
  );

  const archiveItem = useCallback(
    async (item: BoundaryItem, recordUndo = true): Promise<void> => {
      recordCompleted(item, 'archived');
      if (item.localCaptureId) {
        const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
        if (legacyCap) {
          const undoLegacy = capturesBridge.file(legacyCap);
          if (recordUndo && undoLegacy) {
            pushUndo(`Archived "${item.title}"`, () => {
              undoLegacy();
              setRecentCompleted((prev) => prev.filter((p) => p.itemId !== item.itemId));
            });
          }
          return;
        }
      }

      const prevStatus: BoundaryItemStatus = item.status;
      await updateItem(item.itemId, { status: 'archived' });
      if (recordUndo) {
        pushUndo(`Archived "${item.title}"`, async () => {
          await updateItem(item.itemId, { status: prevStatus });
          setRecentCompleted((prev) => prev.filter((p) => p.itemId !== item.itemId));
        });
      }
    },
    [capturesBridge, pushUndo, recordCompleted, updateItem],
  );

  const restoreItem = useCallback(
    async (item: BoundaryItem): Promise<void> => {
      setRecentCompleted((prev) => prev.filter((p) => p.itemId !== item.itemId));
      if (!item.localCaptureId) {
        await updateItem(item.itemId, { status: 'triage', snoozedUntil: null });
      }
    },
    [updateItem],
  );

  const snoozeItem = useCallback(
    async (
      item: BoundaryItem,
      presetOrIso: SnoozePreset | string,
      recordUndo = true,
    ): Promise<void> => {
      const snoozedUntil =
        presetOrIso === 'after_focus' ||
        presetOrIso === 'tomorrow_0900' ||
        presetOrIso === 'next_monday'
          ? computeSnoozeIso(presetOrIso)
          : presetOrIso;

      if (item.localCaptureId) {
        const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
        const created = await createItem({
          custodyTier: item.custodyTier,
          tlp: item.tlp,
          streamKind: 'raw_capture',
          sourcePluginId: item.sourcePluginId,
          status: 'snoozed',
          title: item.title,
          summaryPreview: item.summaryPreview,
          extractedEntities: item.extractedEntities,
          snoozedUntil,
        });
        const undoLegacy = legacyCap ? capturesBridge.file(legacyCap) : null;
        if (recordUndo) {
          pushUndo(`Snoozed "${item.title}"`, async () => {
            await updateItem(created.itemId, { status: 'archived', snoozedUntil: null });
            undoLegacy?.();
          });
        }
        return;
      }

      const prevStatus = item.status;
      const prevSnooze = item.snoozedUntil ?? null;
      await updateItem(item.itemId, { status: 'snoozed', snoozedUntil });
      if (recordUndo) {
        pushUndo(`Snoozed "${item.title}"`, async () => {
          await updateItem(item.itemId, { status: prevStatus, snoozedUntil: prevSnooze });
        });
      }
    },
    [capturesBridge, createItem, pushUndo, updateItem],
  );

  const bringFromQuietDigest = useCallback(
    async (itemId: string): Promise<void> => {
      await updateItem(itemId, { status: 'triage', snoozedUntil: null });
    },
    [updateItem],
  );

  const routeCaptureItem = useCallback(
    async (
      item: BoundaryItem,
      target: CaptureRouteTarget,
      routeOptions: RouteCaptureOptions = {},
      recordUndo = true,
    ): Promise<string> => {
      const title = (routeOptions.title ?? item.title).trim() || item.title;
      const body = (routeOptions.body ?? item.summaryPreview).trim();
      const tags =
        routeOptions.tags && routeOptions.tags.length > 0
          ? routeOptions.tags
          : item.extractedEntities.wikilinks;
      const dueDate = routeOptions.dueDate || item.extractedEntities.isoDates[0];
      const estimatedMinutes =
        routeOptions.estimatedMinutes ?? item.extractedEntities.durationMinutes;

      let destinationRef = '';
      let undoDestination: () => void = () => {};

      if (target === 'task') {
        const task: ParaTask = {
          id: newParaId('task'),
          title,
          status: 'Next',
          priority: routeOptions.priority ?? 'P2',
          energy: 'Medium',
          estimatedMinutes,
          deadline: dueDate,
          projectId: routeOptions.projectId || undefined,
          areaId: routeOptions.areaId || undefined,
          tags: tags.length > 0 ? tags : undefined,
          context: body || undefined,
          sourceId: `inbox-hub:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
        destinationRef = `Task: ${title}`;
        undoDestination = () => {
          setPara((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== task.id) }));
        };
      } else if (target === 'mission') {
        const project: ParaProject = {
          id: newParaId('proj'),
          name: title,
          outcome: body || '',
          status: 'Active',
          areaIds: routeOptions.areaId ? [routeOptions.areaId] : [],
          deadline: dueDate,
          priority: routeOptions.priority ?? 'P2',
          inWorkHub: true,
          sourceId: `inbox-hub:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, projects: [project, ...prev.projects] }));
        destinationRef = `Project: ${title}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            projects: prev.projects.filter((p) => p.id !== project.id),
          }));
        };
      } else if (target === 'note') {
        const mdLines = [
          `# ${title}`,
          '',
          body,
          tags.length > 0 ? `\nTags: ${tags.map((t) => `#${t}`).join(' ')}` : '',
        ].filter(Boolean);
        const existingNoteId = item.extractedEntities.noteId;
        const createdNoteId =
          existingNoteId ??
          (onCreateVaultNote ? await onCreateVaultNote(title, mdLines.join('\n'), tags) : undefined);
        const resource: ParaResource = {
          id: newParaId('res'),
          title,
          type: 'Note',
          status: 'In Progress',
          content: mdLines.join('\n'),
          noteId: createdNoteId,
          projectIds: routeOptions.projectId ? [routeOptions.projectId] : [],
          areaIds: routeOptions.areaId ? [routeOptions.areaId] : [],
          sourceId: `inbox-hub-note:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, resources: [resource, ...prev.resources] }));
        destinationRef = `Vault Note: ${title}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            resources: prev.resources.filter((r) => r.id !== resource.id),
          }));
        };
      } else if (target === 'waiting') {
        const slaIso = dueDate
          ? new Date(`${dueDate}T17:00:00Z`).toISOString()
          : new Date(Date.now() + 7 * 86_400_000).toISOString();
        const createdClock = await createItem({
          custodyTier: item.custodyTier,
          tlp: item.tlp,
          streamKind: 'waiting_clock',
          sourcePluginId: 'tasks.delegation_waiting_for',
          status: 'waiting_external',
          title,
          summaryPreview: routeOptions.counterparty
            ? `Waiting on ${routeOptions.counterparty}${body ? ` — ${body}` : ''}`
            : body,
          slaDueAt: slaIso,
          gatePayload: {
            clockKind: 'waiting_for',
            counterparty: routeOptions.counterparty,
            startedAt: new Date().toISOString(),
          },
        });
        destinationRef = `Waiting: ${title}`;
        undoDestination = () => {
          void updateItem(createdClock.itemId, { status: 'archived' });
        };
      }

      // Settle source capture
      let undoSource: () => Promise<void> | void = () => {};
      recordCompleted({ ...item, title, summaryPreview: body }, 'routed');
      if (item.localCaptureId) {
        const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
        if (legacyCap) {
          const undoLegacy = capturesBridge.file(legacyCap);
          if (undoLegacy) undoSource = undoLegacy;
        }
      } else {
        const prevStatus = item.status;
        const apiTarget = target === 'waiting' ? 'task' : target;
        if (backendMode === 'remote') {
          try {
            await inboxHubApi.routeCapture(item.itemId, apiTarget, destinationRef);
            await refresh(scope, quietMode);
          } catch (err) {
            if (!isInboxHubBackendUnavailable(err)) throw err;
            setBackendMode('local_fallback');
            await updateItem(item.itemId, { status: 'routed' });
          }
        } else {
          await updateItem(item.itemId, { status: 'routed' });
        }
        undoSource = async () => {
          await updateItem(item.itemId, { status: prevStatus });
        };
      }

      if (recordUndo) {
        const targetLabels: Record<CaptureRouteTarget, string> = {
          task: 'Task',
          note: 'Vault Note',
          mission: 'Project',
          waiting: 'Waiting',
        };
        pushUndo(`Routed "${title}" to ${targetLabels[target]}`, async () => {
          undoDestination();
          await undoSource();
          setRecentCompleted((prev) => prev.filter((p) => p.itemId !== item.itemId));
        });
      }

      return destinationRef;
    },
    [
      backendMode,
      capturesBridge,
      createItem,
      onCreateVaultNote,
      pushUndo,
      quietMode,
      recordCompleted,
      refresh,
      scope,
      setPara,
      updateItem,
    ],
  );

  const batchArchive = useCallback(
    async (targets: BoundaryItem[]): Promise<void> => {
      if (targets.length === 0) return;
      const undoFns: Array<() => Promise<void> | void> = [];
      for (const item of targets) {
        recordCompleted(item, 'archived');
        if (item.localCaptureId) {
          const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
          if (legacyCap) {
            const u = capturesBridge.file(legacyCap);
            if (u) undoFns.push(u);
          }
        } else {
          const prevStatus = item.status;
          await updateItem(item.itemId, { status: 'archived' });
          undoFns.push(() => updateItem(item.itemId, { status: prevStatus }).then(() => undefined));
        }
      }
      pushUndo(`Archived ${targets.length} items`, async () => {
        for (const fn of undoFns.reverse()) {
          await fn();
        }
      });
    },
    [capturesBridge, pushUndo, recordCompleted, updateItem],
  );

  const batchSnooze = useCallback(
    async (targets: BoundaryItem[], preset: SnoozePreset): Promise<void> => {
      if (targets.length === 0) return;
      for (const item of targets) {
        await snoozeItem(item, preset, false);
      }
      pushUndo(`Snoozed ${targets.length} items`, async () => {
        for (const item of targets) {
          if (!item.localCaptureId) {
            await updateItem(item.itemId, {
              status: item.status,
              snoozedUntil: item.snoozedUntil ?? null,
            });
          }
        }
      });
    },
    [pushUndo, snoozeItem, updateItem],
  );

  const batchRoute = useCallback(
    async (targets: BoundaryItem[], target: CaptureRouteTarget): Promise<void> => {
      if (targets.length === 0) return;
      for (const item of targets) {
        await routeCaptureItem(item, target, {}, false);
      }
    },
    [routeCaptureItem],
  );

  const stageOutbound = useCallback(
    async (payload: StageOutboundPayload): Promise<BoundaryItem> => {
      const bloomTokens = payload.bloomTokens ?? workspaceData.bloomTokens;
      const preflight =
        payload.opsecPreflight ??
        evaluateLocalOpsecPreflight({
          tlp: payload.tlp,
          custodyTier: payload.custodyTier,
          body: payload.body,
          recipient: payload.recipient,
          bloomTokens,
        });

      if (backendMode === 'remote') {
        try {
          const staged = await inboxHubApi.stageOutbound({
            ...payload,
            bloomTokens,
            opsecPreflight: preflight,
          });
          await refresh(scope, quietMode);
          return staged;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
      }

      return createItem({
        custodyTier: payload.custodyTier,
        tlp: payload.tlp,
        streamKind: 'outbound_quarantine',
        sourcePluginId: payload.sourcePluginId ?? 'inbox.outbound_comms_gate',
        status: 'triage',
        title: payload.title,
        summaryPreview: payload.body,
        contactId: payload.contactId,
        missionId: payload.missionId,
        opsecPreflight: preflight,
        gatePayload: {
          recipient: payload.recipient,
          channel: payload.channel ?? 'mail',
          body: payload.body,
          ...(payload.gatePayload ?? {}),
        },
        slaDueAt: payload.slaDueAt,
      });
    },
    [backendMode, createItem, quietMode, refresh, scope, workspaceData.bloomTokens],
  );

  const decideGate = useCallback(
    async (itemId: string, payload: DecideGatePayload): Promise<DecideGateResponse> => {
      if (backendMode === 'remote') {
        try {
          const result = await inboxHubApi.decideGate(itemId, payload);
          recordCompleted(result.item, result.item.status);
          await refresh(scope, quietMode);
          return result;
        } catch (err) {
          if (err instanceof InboxHubApiError && (err.status === 409 || err.status === 422)) {
            throw err;
          }
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
      }

      const target = fallbackStore.items.find((i) => i.itemId === itemId);
      if (!target) {
        throw new InboxHubApiError('Boundary item not found', 404, 'Unavailable');
      }

      if (
        payload.expectedArtifactSha256 &&
        target.artifactSha256 &&
        payload.expectedArtifactSha256 !== target.artifactSha256
      ) {
        throw new InboxHubApiError(
          'ArtifactDrift: artifact hash changed since review opened. Reload before signing.',
          409,
          'ArtifactDrift',
          {
            expectedArtifactSha256: payload.expectedArtifactSha256,
            currentArtifactSha256: target.artifactSha256,
          },
        );
      }

      const releasingVerdict: GateVerdict[] = ['approved_signed', 'waived_signed'];
      if (
        target.streamKind === 'outbound_quarantine' &&
        releasingVerdict.includes(payload.verdict) &&
        !isOpsecAirlockGreen(target.opsecPreflight)
      ) {
        throw new InboxHubApiError(
          'OpsecPreflightFailed: outbound OPSEC airlock checks must all be green before release.',
          422,
          'OpsecPreflightFailed',
          {
            preflight: target.opsecPreflight,
            issues: target.opsecPreflight.metadataIssues,
          },
        );
      }

      const signedAt = new Date().toISOString();
      const enclaveLedger = fallbackStore.ledger
        .filter((e) => e.custodyTier === target.custodyTier)
        .sort((a, b) => a.seqNo - b.seqNo);
      const prevMerkleRoot =
        enclaveLedger.length > 0
          ? enclaveLedger[enclaveLedger.length - 1].entryMerkleRoot
          : GENESIS_MERKLE_ROOT;
      const seqNo =
        enclaveLedger.length > 0 ? enclaveLedger[enclaveLedger.length - 1].seqNo + 1 : 1;
      const artifactSha256 = target.artifactSha256 ?? (await sha256Hex(target.title));
      const canonicalPayload: Record<string, unknown> = {
        itemId: target.itemId,
        verdict: payload.verdict,
        rationale: payload.rationale ?? '',
        waiverReason: payload.waiverReason ?? '',
        ...(payload.canonicalPayload ?? {}),
      };
      const entryMerkleRoot = await sha256Hex(
        `${prevMerkleRoot}|${seqNo}|${target.custodyTier}|${target.sourcePluginId}|${payload.verdict}|${artifactSha256}|${signedAt}`,
      );
      const ed25519Signature = await sha256Hex(`local-ed25519:${entryMerkleRoot}`);

      const receipt: LedgerEntry = {
        seqNo,
        receiptId: newInboxId('rcpt'),
        custodyTier: target.custodyTier,
        gatePluginId: target.sourcePluginId,
        boundaryItemId: target.itemId,
        verdict: payload.verdict,
        artifactSha256,
        canonicalPayload,
        signerKeyId: payload.signerKeyId ?? 'local-operator-key',
        ed25519Signature,
        prevMerkleRoot,
        entryMerkleRoot,
        signedAt,
      };

      const nextStatus: BoundaryItemStatus =
        payload.verdict === 'approved_signed' || payload.verdict === 'waived_signed'
          ? 'signed_released'
          : payload.verdict === 'changes_requested'
            ? 'waiting_external'
            : 'archived';

      const updatedItem: BoundaryItem = {
        ...target,
        status: nextStatus,
        updatedAt: signedAt,
      };

      setFallbackStore((prev) => ({
        ...prev,
        items: prev.items.map((i) => (i.itemId === itemId ? updatedItem : i)),
        ledger: [...prev.ledger, receipt],
      }));
      recordCompleted(updatedItem, nextStatus);

      return {
        item: updatedItem,
        receipt,
        latestMerkleRoot: entryMerkleRoot,
      };
    },
    [
      backendMode,
      fallbackStore.items,
      fallbackStore.ledger,
      quietMode,
      recordCompleted,
      refresh,
      scope,
      setFallbackStore,
    ],
  );

  const addBloomToken = useCallback(
    (token: string) => {
      const clean = token.trim();
      if (clean.length < 4) return;
      setWorkspaceData((prev) => ({
        ...prev,
        bloomTokens: prev.bloomTokens.includes(clean)
          ? prev.bloomTokens
          : [clean, ...prev.bloomTokens],
      }));
    },
    [setWorkspaceData],
  );

  const removeBloomToken = useCallback(
    (token: string) => {
      setWorkspaceData((prev) => ({
        ...prev,
        bloomTokens: prev.bloomTokens.filter((t) => t !== token),
      }));
    },
    [setWorkspaceData],
  );

  const toggleQuietMode = useCallback(() => {
    setQuietMode((prev) => !prev);
  }, []);

  const setActiveEnclave = useCallback((next: CustodyEnclave) => {
    setScope(next);
  }, []);

  return {
    scope,
    setScope,
    activeEnclave,
    setActiveEnclave,
    quietMode,
    setQuietMode,
    toggleQuietMode,
    backendMode,
    loading,
    error,
    items,
    completedItems,
    quietBufferedCount: effectiveBootstrap.quietBufferedCount,
    quietBufferedItems: effectiveBootstrap.quietBufferedItems,
    expiringClocks,
    opaqueForeignCounts: effectiveBootstrap.opaqueForeignCounts,
    todaySignedReceiptsCount: effectiveBootstrap.todaySignedReceiptsCount,
    ledgerStatus: effectiveBootstrap.ledgerStatus,
    latestMerkleRoot: effectiveBootstrap.latestMerkleRoot,
    ledgerVerifyResult: effectiveLedgerVerify,
    bloomTokens: workspaceData.bloomTokens,
    addBloomToken,
    removeBloomToken,
    para,
    workspaceReady,
    refresh,
    refreshLedger,
    createItem,
    createCapture,
    createFileCapture,
    updateItem,
    archiveItem,
    restoreItem,
    snoozeItem,
    bringFromQuietDigest,
    routeCaptureItem,
    batchArchive,
    batchSnooze,
    batchRoute,
    stageOutbound,
    decideGate,
    pushUndo,
    undoLast,
    dismissUndo,
    lastUndoLabel,
    canUndo: undoStack.length > 0,
  };
}

export type InboxHubStore = ReturnType<typeof useInboxHubStore>;
