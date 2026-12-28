import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ENCLAVE_LIST,
  computeSnoozeIso,
  emptyInboxWorkspaceData,
  enclaveMetaFor,
  evaluateLocalOpsecPreflight,
  extractLocalEntities,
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
import { newParaId, type ParaProject, type ParaResource, type ParaTask } from '../para';
import { useParaStore } from '../useParaStore';
import { useServerWorkspaceStore } from '../useWorkspaceStore';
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
  tlp?: BoundaryItem['tlp'];
  missionId?: string;
}

export interface UseInboxHubStoreOptions {
  lens?: Lens;
  initialEnclave?: CustodyEnclave;
  /** Callback to create a real Vault note when routing a capture with `[n]`. Returns created note ID if any. */
  onCreateVaultNote?: (title: string, content: string) => Promise<number | undefined> | number | undefined;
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

/** Deterministic hex digest for local fallback receipt chaining (uses WebCrypto SHA-256 when available). */
async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Pure JS deterministic fallback (64 hex chars) when subtle crypto is unavailable in headless/non-TLS env.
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

function buildLocalLedgerResult(
  entries: LedgerEntry[],
  enclave: CustodyEnclave,
): LedgerVerifyResult {
  const scoped = entries
    .filter((entry) => entry.custodyTier === enclave)
    .sort((a, b) => a.seqNo - b.seqNo);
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

  let prevRoot = GENESIS_MERKLE_ROOT;
  let verifiedCount = 0;
  for (const entry of scoped) {
    if (entry.prevMerkleRoot !== prevRoot) {
      return {
        valid: false,
        status: 'MERKLE_CHAIN_BROKEN',
        totalEntries: scoped.length,
        verifiedCount,
        todayReceiptsCount,
        latestMerkleRoot: scoped[scoped.length - 1].entryMerkleRoot,
        brokenSeqNo: entry.seqNo,
        brokenReason: `Expected prevMerkleRoot ${prevRoot.slice(0, 12)}…, found ${entry.prevMerkleRoot.slice(0, 12)}…`,
        entries: scoped,
      };
    }
    prevRoot = entry.entryMerkleRoot;
    verifiedCount += 1;
  }

  return {
    valid: true,
    status: 'VERIFIED',
    totalEntries: scoped.length,
    verifiedCount,
    todayReceiptsCount,
    latestMerkleRoot: prevRoot,
    entries: scoped,
  };
}

function buildLocalBootstrap(
  store: LocalBoundaryFallbackStore,
  enclave: CustodyEnclave,
  quietMode: boolean,
): InboxHubBootstrap {
  const now = Date.now();
  const urgentThreshold = now + 24 * 60 * 60 * 1000;
  const scopedItems = store.items.filter((item) => item.custodyTier === enclave);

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
    (meta) => meta.id !== enclave,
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

  const ledgerCheck = buildLocalLedgerResult(store.ledger, enclave);

  return {
    activeEnclave: enclave,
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
  const { lens = 'standard', initialEnclave = 'internal_eng', onCreateVaultNote } = options;

  const [activeEnclave, setActiveEnclave] = useState<CustodyEnclave>(initialEnclave);
  const [quietMode, setQuietMode] = useState<boolean>(lens === 'off-hours');
  const [backendMode, setBackendMode] = useState<'remote' | 'local_fallback'>('remote');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [remoteBootstrap, setRemoteBootstrap] = useState<InboxHubBootstrap | null>(null);
  const [remoteLedgerVerify, setRemoteLedgerVerify] = useState<LedgerVerifyResult | null>(null);

  // Sync quiet mode when Focus / Off-Hours lens toggles (INBOX-INV-05)
  useEffect(() => {
    setQuietMode(lens === 'off-hours');
  }, [lens]);

  // Persistent Inbox Hub workspace data (channels, CRM, availability, radar, rules)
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

  // Durable fallback store when /api/inbox-hub/* is unavailable or returns 404
  const [fallbackStore, setFallbackStore] = useServerWorkspaceStore<LocalBoundaryFallbackStore>(
    'inbox-hub',
    'boundary-fallback',
    'modulo.inbox.hub.boundary-fallback.v1',
    emptyFallbackStore(),
    parseFallbackStore,
    undefined,
    'Inbox Hub Boundary',
  );

  // Bridge live legacy captures & PARA store
  const capturesBridge = useCaptures();
  const [, setPara] = useParaStore();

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

  // Fetch remote bootstrap & ledger verify from /api/inbox-hub/*
  const refresh = useCallback(
    async (enclaveOverride?: CustodyEnclave, quietOverride?: boolean) => {
      const targetEnclave = enclaveOverride ?? activeEnclave;
      const targetQuiet = quietOverride ?? quietMode;
      setLoading(true);
      setError(null);
      try {
        const data = await inboxHubApi.bootstrap(targetEnclave, targetQuiet);
        setRemoteBootstrap(data);
        setBackendMode('remote');
      } catch (err) {
        if (isInboxHubBackendUnavailable(err)) {
          setBackendMode('local_fallback');
          setRemoteBootstrap(null);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load Inbox Hub');
        }
      } finally {
        setLoading(false);
      }
    },
    [activeEnclave, quietMode],
  );

  const refreshLedger = useCallback(
    async (enclaveOverride?: CustodyEnclave): Promise<LedgerVerifyResult> => {
      const targetEnclave = enclaveOverride ?? activeEnclave;
      if (backendMode === 'remote') {
        try {
          const result = await inboxHubApi.verifyLedger(targetEnclave);
          setRemoteLedgerVerify(result);
          return result;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) {
            setError(err instanceof Error ? err.message : 'Failed to verify ledger');
          } else {
            setBackendMode('local_fallback');
          }
        }
      }
      const localResult = buildLocalLedgerResult(fallbackStore.ledger, targetEnclave);
      setRemoteLedgerVerify(localResult);
      return localResult;
    },
    [activeEnclave, backendMode, fallbackStore.ledger],
  );

  useEffect(() => {
    void refresh(activeEnclave, quietMode);
  }, [activeEnclave, quietMode, refresh]);

  // Compute effective bootstrap state (remote or durable local fallback)
  const effectiveBootstrap = useMemo<InboxHubBootstrap>(() => {
    if (backendMode === 'remote' && remoteBootstrap) {
      return remoteBootstrap;
    }
    return buildLocalBootstrap(fallbackStore, activeEnclave, quietMode);
  }, [backendMode, remoteBootstrap, fallbackStore, activeEnclave, quietMode]);

  const effectiveLedgerVerify = useMemo<LedgerVerifyResult>(() => {
    if (backendMode === 'remote' && remoteLedgerVerify) {
      return remoteLedgerVerify;
    }
    return buildLocalLedgerResult(fallbackStore.ledger, activeEnclave);
  }, [backendMode, remoteLedgerVerify, fallbackStore.ledger, activeEnclave]);

  // Bridge live useCaptures() into personal_vault / internal_eng capture stream (zero duplication)
  const bridgedCaptureItems = useMemo<BoundaryItem[]>(() => {
    if (activeEnclave !== 'personal_vault' && activeEnclave !== 'internal_eng') {
      return [];
    }
    const existingLocalIds = new Set<string>();
    for (const item of [...effectiveBootstrap.items, ...effectiveBootstrap.quietBufferedItems]) {
      if (item.localCaptureId) existingLocalIds.add(item.localCaptureId);
      if (item.itemId.startsWith('cap-local-')) {
        existingLocalIds.add(item.itemId.slice('cap-local-'.length));
      }
    }
    const defaultTlp = enclaveMetaFor(activeEnclave).defaultTlp;
    return capturesBridge.captures
      .filter((cap) => !existingLocalIds.has(cap.id))
      .map((cap): BoundaryItem => {
        const title = cap.title.trim() || (cap.noteOnly ? 'Vault note capture' : 'Untitled capture');
        const detail = cap.detail ?? '';
        const entities = extractLocalEntities(`${title}\n${detail}`);
        return {
          itemId: `cap-local-${cap.id}`,
          localCaptureId: cap.id,
          custodyTier: activeEnclave,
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
          },
          gatePayload: cap.sourceId ? { sourceId: cap.sourceId } : {},
          createdAt: cap.capturedAt,
          updatedAt: cap.capturedAt,
        };
      });
  }, [activeEnclave, capturesBridge.captures, effectiveBootstrap.items, effectiveBootstrap.quietBufferedItems]);

  const items = useMemo<BoundaryItem[]>(() => {
    const merged = [...effectiveBootstrap.items, ...bridgedCaptureItems];
    return merged.sort((a, b) => {
      if (a.clingoPriorityRank !== b.clingoPriorityRank) {
        return a.clingoPriorityRank - b.clingoPriorityRank;
      }
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    });
  }, [effectiveBootstrap.items, bridgedCaptureItems]);

  const expiringClocks = useMemo<BoundaryItem[]>(() => {
    if (effectiveBootstrap.expiringClocks.length > 0) {
      return effectiveBootstrap.expiringClocks;
    }
    return computeExpiringClocks(items);
  }, [effectiveBootstrap.expiringClocks, items]);

  // --- Mutations (Remote with seamless durable local fallback) ---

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
          await refresh(payload.custodyTier, quietMode);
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
    [backendMode, quietMode, refresh, setFallbackStore],
  );

  const createCapture = useCallback(
    async (input: CreateQuickCaptureInput): Promise<BoundaryItem> => {
      const title = input.title.trim();
      const body = input.body?.trim() ?? '';
      const entities = extractLocalEntities(`${title}\n${body}`);
      entities.captureKind = input.captureKind ?? 'text';
      if (input.audioDurationLabel) {
        entities.audioDurationLabel = input.audioDurationLabel;
      }
      const tlp = input.tlp ?? enclaveMetaFor(activeEnclave).defaultTlp;
      return createItem({
        custodyTier: activeEnclave,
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
        slaDueAt: entities.isoDates[0] ? `${entities.isoDates[0]}T17:00:00.000Z` : undefined,
      });
    },
    [activeEnclave, createItem],
  );

  const updateItem = useCallback(
    async (itemId: string, patch: UpdateBoundaryItemPayload): Promise<BoundaryItem | null> => {
      const now = new Date().toISOString();
      if (backendMode === 'remote' && !itemId.startsWith('cap-local-')) {
        try {
          const updated = await inboxHubApi.updateItem(itemId, patch);
          await refresh(activeEnclave, quietMode);
          return updated;
        } catch (err) {
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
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
    [activeEnclave, backendMode, quietMode, refresh, setFallbackStore],
  );

  const archiveItem = useCallback(
    async (item: BoundaryItem, recordUndo = true): Promise<void> => {
      if (item.localCaptureId) {
        const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
        if (legacyCap) {
          const undoLegacy = capturesBridge.file(legacyCap);
          if (recordUndo && undoLegacy) {
            pushUndo(`Archived "${item.title}"`, () => {
              undoLegacy();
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
        });
      }
    },
    [capturesBridge, pushUndo, updateItem],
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
        // Materialize bridged capture into boundary store as snoozed and file from legacy inbox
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
      await updateItem(itemId, { status: 'triage' });
    },
    [updateItem],
  );

  const routeCaptureItem = useCallback(
    async (
      item: BoundaryItem,
      target: CaptureRouteTarget,
      recordUndo = true,
    ): Promise<string> => {
      let destinationRef = '';
      let undoDestination: () => void = () => {};

      if (target === 'task') {
        const task: ParaTask = {
          id: newParaId('task'),
          title: item.title,
          status: 'Next',
          priority: 'P2',
          energy: 'Medium',
          estimatedMinutes: item.extractedEntities.durationMinutes,
          deadline: item.extractedEntities.isoDates[0],
          tags: item.extractedEntities.wikilinks.length > 0 ? item.extractedEntities.wikilinks : undefined,
          context: item.summaryPreview || undefined,
          sourceId: `inbox-hub:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
        destinationRef = `para:task:${task.id}`;
        undoDestination = () => {
          setPara((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== task.id) }));
        };
      } else if (target === 'mission') {
        const project: ParaProject = {
          id: newParaId('proj'),
          name: item.title,
          outcome: item.summaryPreview || '',
          status: 'Active',
          areaIds: [],
          deadline: item.extractedEntities.isoDates[0],
          priority: 'P2',
          inWorkHub: true,
          sourceId: `inbox-hub:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, projects: [project, ...prev.projects] }));
        destinationRef = `para:project:${project.id}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            projects: prev.projects.filter((p) => p.id !== project.id),
          }));
        };
      } else if (target === 'note') {
        const mdLines = [
          `# ${item.title}`,
          '',
          item.summaryPreview || '',
          item.extractedEntities.wikilinks.length > 0
            ? `\nLinks: ${item.extractedEntities.wikilinks.map((w) => `[[${w}]]`).join(', ')}`
            : '',
        ].filter(Boolean);
        const createdNoteId = onCreateVaultNote
          ? await onCreateVaultNote(item.title, mdLines.join('\n'))
          : undefined;
        const resource: ParaResource = {
          id: newParaId('res'),
          title: item.title,
          type: 'Note',
          status: 'In Progress',
          content: mdLines.join('\n'),
          noteId: createdNoteId,
          projectIds: [],
          areaIds: [],
          sourceId: `inbox-hub-note:${item.itemId}`,
        };
        setPara((prev) => ({ ...prev, resources: [resource, ...prev.resources] }));
        destinationRef =
          createdNoteId !== undefined ? `vault:note:${createdNoteId}` : `para:resource:${resource.id}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            resources: prev.resources.filter((r) => r.id !== resource.id),
          }));
        };
      } else if (target === 'voucher') {
        const voucherContent = [
          item.summaryPreview,
          item.extractedEntities.amounts.length > 0
            ? `Amounts: ${item.extractedEntities.amounts.join(', ')}`
            : '',
          item.extractedEntities.ibans.length > 0
            ? `IBAN: ${item.extractedEntities.ibans.join(', ')}`
            : '',
          item.extractedEntities.isoDates.length > 0
            ? `Date: ${item.extractedEntities.isoDates.join(', ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');
        const resource: ParaResource = {
          id: newParaId('res'),
          title: `Voucher: ${item.title}`,
          type: 'Reference',
          status: 'Queued',
          content: voucherContent,
          projectIds: [],
          areaIds: [],
          sourceId: `inbox-hub-voucher:${item.itemId}`,
          externalRefs: [
            {
              pluginId: 'life.finance_ledger_view',
              entityType: 'receipt_voucher',
              entityId: item.itemId,
            },
          ],
        };
        setPara((prev) => ({ ...prev, resources: [resource, ...prev.resources] }));
        destinationRef = `para:voucher:${resource.id}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            resources: prev.resources.filter((r) => r.id !== resource.id),
          }));
        };
      } else if (target === 'fsrs') {
        const resource: ParaResource = {
          id: newParaId('res'),
          title: `FSRS: ${item.title}`,
          type: 'Note',
          status: 'Queued',
          content: item.summaryPreview || item.title,
          projectIds: [],
          areaIds: [],
          sourceId: `inbox-hub-fsrs:${item.itemId}`,
          externalRefs: [
            {
              pluginId: 'knowledge.fsrs_deck',
              entityType: 'fsrs_card',
              entityId: item.itemId,
            },
          ],
        };
        setPara((prev) => ({ ...prev, resources: [resource, ...prev.resources] }));
        destinationRef = `para:fsrs:${resource.id}`;
        undoDestination = () => {
          setPara((prev) => ({
            ...prev,
            resources: prev.resources.filter((r) => r.id !== resource.id),
          }));
        };
      }

      // Now settle the source capture (legacy bridge vs boundary item)
      let undoSource: () => Promise<void> | void = () => {};
      if (item.localCaptureId) {
        const legacyCap = capturesBridge.captures.find((c) => c.id === item.localCaptureId);
        if (legacyCap) {
          const undoLegacy = capturesBridge.file(legacyCap);
          if (undoLegacy) undoSource = undoLegacy;
        }
      } else {
        const prevStatus = item.status;
        if (backendMode === 'remote') {
          try {
            await inboxHubApi.routeCapture(item.itemId, target, destinationRef);
            await refresh(activeEnclave, quietMode);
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
          mission: 'Mission',
          voucher: 'Voucher',
          fsrs: 'FSRS Card',
        };
        pushUndo(`Routed "${item.title}" to ${targetLabels[target]}`, async () => {
          undoDestination();
          await undoSource();
        });
      }

      return destinationRef;
    },
    [
      activeEnclave,
      backendMode,
      capturesBridge,
      onCreateVaultNote,
      pushUndo,
      quietMode,
      refresh,
      setPara,
      updateItem,
    ],
  );

  const batchArchive = useCallback(
    async (targets: BoundaryItem[]): Promise<void> => {
      if (targets.length === 0) return;
      const undoFns: Array<() => Promise<void> | void> = [];
      for (const item of targets) {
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
      pushUndo(`Archived ${targets.length} captures`, async () => {
        for (const fn of undoFns.reverse()) {
          await fn();
        }
      });
    },
    [capturesBridge, pushUndo, updateItem],
  );

  const batchSnooze = useCallback(
    async (targets: BoundaryItem[], preset: SnoozePreset): Promise<void> => {
      if (targets.length === 0) return;
      for (const item of targets) {
        await snoozeItem(item, preset, false);
      }
      pushUndo(`Snoozed ${targets.length} captures`, async () => {
        for (const item of targets) {
          if (!item.localCaptureId) {
            await updateItem(item.itemId, { status: item.status, snoozedUntil: item.snoozedUntil ?? null });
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
        await routeCaptureItem(item, target, false);
      }
    },
    [routeCaptureItem],
  );

  const stageOutbound = useCallback(
    async (payload: StageOutboundPayload): Promise<BoundaryItem> => {
      const bloomTokens =
        payload.bloomTokens ??
        workspaceData.rules
          .filter((r) => r.enabled && r.category === 'bloom_token')
          .map((r) => r.pattern);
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
          await refresh(payload.custodyTier, quietMode);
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
    [backendMode, createItem, quietMode, refresh, workspaceData.rules],
  );

  const decideGate = useCallback(
    async (itemId: string, payload: DecideGatePayload): Promise<DecideGateResponse> => {
      if (backendMode === 'remote') {
        try {
          const result = await inboxHubApi.decideGate(itemId, payload);
          await refresh(activeEnclave, quietMode);
          return result;
        } catch (err) {
          // Always propagate 409 ArtifactDrift and 422 OpsecPreflightFailed directly to UI
          if (err instanceof InboxHubApiError && (err.status === 409 || err.status === 422)) {
            throw err;
          }
          if (!isInboxHubBackendUnavailable(err)) throw err;
          setBackendMode('local_fallback');
        }
      }

      // Durable local fallback with real 409 ArtifactDrift & 422 OpsecPreflightFailed enforcement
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

      return {
        item: updatedItem,
        receipt,
        latestMerkleRoot: entryMerkleRoot,
      };
    },
    [activeEnclave, backendMode, fallbackStore.items, fallbackStore.ledger, quietMode, refresh, setFallbackStore],
  );

  // Derived sidebar & surface counts
  const counts = useMemo(() => {
    const activeTriage = items.filter((i) => i.status === 'triage');
    const captures = activeTriage.filter((i) => i.streamKind === 'raw_capture');
    const approvalsOutbound = activeTriage.filter(
      (i) => i.streamKind === 'reviewer_gate' || i.streamKind === 'outbound_quarantine',
    );
    const waitingClocks = items.filter(
      (i) =>
        i.status === 'waiting_external' ||
        i.status === 'snoozed' ||
        (i.streamKind === 'waiting_clock' &&
          i.status !== 'archived' &&
          i.status !== 'routed' &&
          i.status !== 'signed_released'),
    );
    return {
      unifiedTriage: activeTriage.length,
      capturesDrops: captures.length,
      approvalsOutbound: approvalsOutbound.length,
      waitingClocks: waitingClocks.length,
    };
  }, [items]);

  const toggleQuietMode = useCallback(() => {
    setQuietMode((prev) => !prev);
  }, []);

  return {
    activeEnclave,
    setActiveEnclave,
    quietMode,
    setQuietMode,
    toggleQuietMode,
    backendMode,
    loading,
    error,
    items,
    quietBufferedCount: effectiveBootstrap.quietBufferedCount,
    quietBufferedItems: effectiveBootstrap.quietBufferedItems,
    expiringClocks,
    opaqueForeignCounts: effectiveBootstrap.opaqueForeignCounts,
    todaySignedReceiptsCount: effectiveBootstrap.todaySignedReceiptsCount,
    ledgerStatus: effectiveBootstrap.ledgerStatus,
    latestMerkleRoot: effectiveBootstrap.latestMerkleRoot,
    ledgerVerifyResult: effectiveLedgerVerify,
    counts,
    workspaceData,
    setWorkspaceData,
    workspaceReady,
    refresh,
    refreshLedger,
    createItem,
    createCapture,
    updateItem,
    archiveItem,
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
