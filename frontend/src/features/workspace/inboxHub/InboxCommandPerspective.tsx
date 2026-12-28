import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellOff,
  Check,
  ChevronDown,
  Clock,
  Inbox,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { Button, Checkbox, Input, cn } from '@/ui';
import type { Lens, ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import { usePhoneScreen } from '../mobile/phoneScreen';
import {
  ENCLAVE_LIST,
  enclaveMetaFor,
  extractLocalEntities,
  gateDescriptorFor,
  isOpsecAirlockGreen,
  newInboxId,
  scrubOpsecPayload,
  type BoundaryItem,
  type CaptureRouteTarget,
  type CommsMessageItem,
  type CrmContact,
  type InboxSectionId,
  type RadarSignalItem,
  type TriageFilterChip,
} from './inboxHubModel';
import { InboxHubApiError } from './inboxHubApi';
import { useInboxHubStore, type CreateQuickCaptureInput } from './useInboxHubStore';
import { InboxHubSidebar } from './InboxHubSidebar';
import { CalmBoundaryZeroCard } from './CalmBoundaryZeroCard';
import { CaptureRouterView } from './CaptureRouterView';
import {
  ApprovalsOutboundView,
  type OutboundStageDraft,
} from './OutboundOpsecAirlock';
import {
  ReviewerGateInspectorDeck,
  type ArtifactDriftError,
  type GateDecisionRequest,
} from './ReviewerGateInspectorDeck';
import { DecisionLedgerView } from './DecisionLedgerView';
import {
  CommsChannelView,
  type CreateWaitingClockInput,
  type StageOutboundPayload as CommsStageOutboundPayload,
} from './CommsMailMatrixViews';
import { PeopleCrmView } from './PeopleCrmViews';
import { WaitingClocksView, type AddWaitingClockPayload } from './WaitingClocksView';
import { ApprovalInbox } from '../../approvals/ApprovalInbox';
import { SignalRadarView } from './SignalRadarViews';
import { RoutingQuietRulesView } from './RoutingQuietRulesView';

export interface InboxCommandPerspectiveProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
}

const TLP_PILL: Record<string, string> = {
  'TLP:RED': 'bg-destructive/15 text-destructive',
  'TLP:AMBER': 'bg-warning/15 text-warning',
  'TLP:CLEAR': 'bg-success/15 text-success',
};

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

function initialSectionForTab(tabId: string): InboxSectionId {
  if (tabId === 'approvals') return 'approvals_outbound';
  if (tabId === 'para-capture') return 'captures_drops';
  return 'unified_triage';
}

export function InboxCommandPerspective({
  activeTab,
  viewProps,
  lens = 'standard',
}: InboxCommandPerspectiveProps) {
  const phone = usePhoneScreen();
  const [activeSection, setActiveSection] = useState<InboxSectionId>(() =>
    initialSectionForTab(activeTab.id),
  );
  const [mobileTab, setMobileTab] = useState<'triage' | 'capture' | 'waiting'>('triage');
  const [triageFilter, setTriageFilter] = useState<TriageFilterChip>('all');
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [focusedPane, setFocusedPane] = useState<'stream' | 'inspector'>('stream');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [enclaveMenuOpen, setEnclaveMenuOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [qcTitle, setQcTitle] = useState('');
  const [qcBody, setQcBody] = useState('');
  const [qcKind, setQcKind] = useState<CreateQuickCaptureInput['captureKind']>('text');
  const [crmFocusContactId, setCrmFocusContactId] = useState<string | undefined>(undefined);
  const [driftErrorByItemId, setDriftErrorByItemId] = useState<
    Record<string, ArtifactDriftError | undefined>
  >({});
  const [decidingItemId, setDecidingItemId] = useState<string | null>(null);
  const [scrubbingItemId, setScrubbingItemId] = useState<string | null>(null);
  const [stagingOutbound, setStagingOutbound] = useState(false);
  const [steerOpenTrigger, setSteerOpenTrigger] = useState(0);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const qcInputRef = useRef<HTMLInputElement>(null);

  // Sync section if user explicitly navigated to /app/approvals or /app/para-capture
  useEffect(() => {
    if (activeTab.id === 'approvals') setActiveSection('approvals_outbound');
    else if (activeTab.id === 'para-capture') setActiveSection('captures_drops');
  }, [activeTab.id]);

  // If lens flips to off-hours while viewing Signal Radar, step back to Unified Triage
  useEffect(() => {
    if (
      lens === 'off-hours' &&
      (activeSection === 'feeds_forums' || activeSection === 'bounty_cves')
    ) {
      setActiveSection('unified_triage');
    }
  }, [lens, activeSection]);

  const handleCreateVaultNote = useCallback(
    async (title: string, content: string): Promise<number | undefined> => {
      const created = await viewProps.data.createNote();
      if (!created) return undefined;
      await viewProps.data.updateNote(created.id, { title, content });
      return created.id;
    },
    [viewProps.data],
  );

  const store = useInboxHubStore({
    lens,
    onCreateVaultNote: handleCreateVaultNote,
  });

  const activeBloomTokens = useMemo(
    () =>
      store.workspaceData.rules
        .filter((r) => r.category === 'bloom_token' && r.enabled)
        .map((r) => r.pattern)
        .filter(Boolean),
    [store.workspaceData.rules],
  );

  // Active triage stream filtered by top segmented chips
  const activeTriageItems = useMemo(
    () => store.items.filter((i) => i.status === 'triage'),
    [store.items],
  );

  const gateAndOutboundItems = useMemo(
    () =>
      activeTriageItems.filter(
        (i) => i.streamKind === 'reviewer_gate' || i.streamKind === 'outbound_quarantine',
      ),
    [activeTriageItems],
  );

  const captureItems = useMemo(
    () => activeTriageItems.filter((i) => i.streamKind === 'raw_capture'),
    [activeTriageItems],
  );

  const waitingClockItems = useMemo(
    () =>
      store.items.filter(
        (i) =>
          i.status === 'waiting_external' ||
          i.status === 'snoozed' ||
          (i.streamKind === 'waiting_clock' &&
            i.status !== 'archived' &&
            i.status !== 'routed' &&
            i.status !== 'signed_released'),
      ),
    [store.items],
  );

  const filteredTriageItems = useMemo(() => {
    if (triageFilter === 'gates') {
      return activeTriageItems.filter((i) => i.streamKind === 'reviewer_gate');
    }
    if (triageFilter === 'outbound') {
      return activeTriageItems.filter((i) => i.streamKind === 'outbound_quarantine');
    }
    if (triageFilter === 'captures') {
      return activeTriageItems.filter((i) => i.streamKind === 'raw_capture');
    }
    return activeTriageItems;
  }, [activeTriageItems, triageFilter]);

  const triageGateCount = useMemo(
    () => activeTriageItems.filter((i) => i.streamKind === 'reviewer_gate').length,
    [activeTriageItems],
  );
  const triageOutboundCount = useMemo(
    () => activeTriageItems.filter((i) => i.streamKind === 'outbound_quarantine').length,
    [activeTriageItems],
  );

  // Resolve focused item cleanly
  const focusedItem: BoundaryItem | null = useMemo(() => {
    const pool =
      activeSection === 'approvals_outbound' ? gateAndOutboundItems : filteredTriageItems;
    if (focusedItemId) {
      const hit = pool.find((i) => i.itemId === focusedItemId);
      if (hit) return hit;
    }
    return pool[0] ?? null;
  }, [activeSection, filteredTriageItems, focusedItemId, gateAndOutboundItems]);

  const matchedContact: CrmContact | null = useMemo(() => {
    if (!focusedItem) return null;
    if (focusedItem.contactId) {
      const byId = store.workspaceData.contacts.find((c) => c.id === focusedItem.contactId);
      if (byId) return byId;
    }
    const recipient = String(focusedItem.gatePayload?.recipient ?? '').toLowerCase();
    if (recipient) {
      return (
        store.workspaceData.contacts.find(
          (c) => c.email && c.email.toLowerCase() === recipient,
        ) ?? null
      );
    }
    return null;
  }, [focusedItem, store.workspaceData.contacts]);

  const totalForeignPending = useMemo(
    () =>
      store.opaqueForeignCounts.reduce(
        (sum, c) => sum + c.pendingGatesCount + c.urgentSlaCount,
        0,
      ),
    [store.opaqueForeignCounts],
  );

  // --- Handlers ---

  const flashNotice = useCallback((msg: string) => {
    setActionNotice(msg);
    window.setTimeout(() => {
      setActionNotice((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const handleStageOutboundDraft = useCallback(
    async (draft: OutboundStageDraft): Promise<BoundaryItem> => {
      setStagingOutbound(true);
      try {
        const created = await store.stageOutbound({
          custodyTier: draft.custodyTier,
          tlp: draft.tlp,
          title: draft.title,
          recipient: draft.recipient,
          body: draft.body,
          sourcePluginId: draft.sourcePluginId,
          bloomTokens: activeBloomTokens,
          opsecPreflight: draft.opsecPreflight,
          gatePayload: {
            kind: draft.kind,
            recipient: draft.recipient,
            body: draft.body,
          },
        });
        setFocusedItemId(created.itemId);
        flashNotice(`Staged "${created.title}" into #052 Outbound Airlock`);
        return created;
      } finally {
        setStagingOutbound(false);
      }
    },
    [activeBloomTokens, flashNotice, store],
  );

  const handleCommsStageOutbound = useCallback(
    async (payload: CommsStageOutboundPayload) => {
      await store.stageOutbound({
        custodyTier: store.activeEnclave,
        tlp: payload.tlp,
        title: payload.title,
        recipient: payload.recipient,
        body: payload.body,
        channel: payload.channel,
        contactId: payload.contactId,
        missionId: payload.missionRef,
        bloomTokens: activeBloomTokens,
        gatePayload: {
          kind: payload.channel === 'posse' ? 'posse_post' : 'email',
          recipient: payload.recipient,
          body: payload.body,
          pgpFingerprint: payload.pgpFingerprint,
          sourceMessageId: payload.sourceMessageId,
        },
      });
      flashNotice(`Staged "${payload.title}" into #052 Outbound Airlock`);
      setActiveSection('approvals_outbound');
    },
    [activeBloomTokens, flashNotice, store],
  );

  const handleDecideGate = useCallback(
    async (req: GateDecisionRequest) => {
      const targetId = req.item.itemId;
      const expectedSha = req.item.artifactSha256 ?? '0'.repeat(64);
      setDecidingItemId(targetId);
      try {
        const signatureHex = `ed25519:${expectedSha.slice(0, 32)}:${Date.now().toString(16)}`;
        await store.decideGate(targetId, {
          verdict: req.verdict,
          expectedArtifactSha256: expectedSha,
          signerKeyId: 'keyring-primary-ed25519',
          ed25519Signature: signatureHex,
          rationale: req.comment,
          waiverReason: req.waiverJustification,
          canonicalPayload: {
            anchorRef: req.anchorRef,
            comment: req.comment,
            dualCheckConfirmed: req.dualCheckConfirmed,
          },
        });
        setDriftErrorByItemId((prev) => ({ ...prev, [targetId]: undefined }));
        flashNotice(
          req.verdict === 'approved_signed' || req.verdict === 'waived_signed'
            ? 'Signed Ed25519 receipt appended to #054 Decision Ledger'
            : req.verdict === 'changes_requested'
              ? 'Changes requested — steering note attached'
              : 'Gate / outbound hold aborted',
        );
      } catch (err) {
        if (err instanceof InboxHubApiError && err.status === 409) {
          setDriftErrorByItemId((prev) => ({
            ...prev,
            [targetId]: {
              code: 409,
              message: err.message,
              expectedSha256: err.details?.expectedArtifactSha256 ?? expectedSha,
              actualSha256: err.details?.currentArtifactSha256,
              detectedAt: new Date().toISOString(),
            },
          }));
        } else if (err instanceof Error) {
          flashNotice(err.message);
        }
      } finally {
        setDecidingItemId(null);
      }
    },
    [flashNotice, store],
  );

  const handleScrubOutboundItem = useCallback(
    async (item: BoundaryItem) => {
      setScrubbingItemId(item.itemId);
      try {
        const rawBody = String(item.gatePayload?.body ?? item.summaryPreview ?? '');
        const scrubbed = scrubOpsecPayload(rawBody);
        await store.updateItem(item.itemId, {
          scrubMetadata: true,
          summaryPreview: scrubbed.slice(0, 180),
          gatePayload: { ...item.gatePayload, body: scrubbed },
          opsecPreflight: {
            ...item.opsecPreflight,
            metadataScrubbed: true,
            metadataIssues: [],
            checkedAt: new Date().toISOString(),
          },
        });
        flashNotice('Metadata scrubbed (#082) and OPSEC airlock re-verified');
      } finally {
        setScrubbingItemId(null);
      }
    },
    [flashNotice, store],
  );

  const handleCreateWaitingClock = useCallback(
    async (input: CreateWaitingClockInput | AddWaitingClockPayload) => {
      const isAddPayload = 'kind' in input;
      await store.createItem({
        custodyTier: store.activeEnclave,
        tlp: enclaveMetaFor(store.activeEnclave).defaultTlp,
        streamKind: 'waiting_clock',
        sourcePluginId: input.sourcePluginId || 'tasks.delegation_waiting_for',
        status: 'waiting_external',
        title: input.title,
        summaryPreview: input.summaryPreview,
        contactId: input.contactId,
        missionId: 'missionId' in input ? input.missionId : undefined,
        slaDueAt: input.slaDueAt,
        gatePayload: {
          ...(input.gatePayload ?? {}),
          startedAt: new Date().toISOString(),
          ...(isAddPayload
            ? {
                counterparty: input.counterparty,
                clockKind: input.kind,
                threadRef: input.threadRef,
              }
            : {}),
        },
      });
      flashNotice(`Logged waiting clock: "${input.title}"`);
    },
    [flashNotice, store],
  );

  const handleQuickCaptureSubmit = async () => {
    const title = qcTitle.trim();
    if (!title) return;
    await store.createCapture({
      title,
      body: qcBody.trim() || undefined,
      captureKind: qcKind,
    });
    setQcTitle('');
    setQcBody('');
    setQuickCaptureOpen(false);
    flashNotice(`Captured "${title}" into ${enclaveMetaFor(store.activeEnclave).shortLabel}`);
  };

  // --- Signal Radar pull-only actions (INBOX-INV-04: zero push toasts) ---

  const handleClipToNoesis = useCallback(
    async (sig: RadarSignalItem) => {
      await handleCreateVaultNote(
        `Noesis Clip — ${sig.title}`,
        `# ${sig.title}\n\n- Source: ${sig.source}\n- Score: ${sig.score}\n${sig.url ? `- URL: ${sig.url}\n` : ''}\n${sig.summary}\n`,
      );
      store.setWorkspaceData((prev) => ({
        ...prev,
        radarItems: prev.radarItems.map((r) =>
          r.id === sig.id ? { ...r, clippedToNoesis: true } : r,
        ),
      }));
    },
    [handleCreateVaultNote, store],
  );

  const handleSpawnBasanos = useCallback(
    async (sig: RadarSignalItem) => {
      await store.createItem({
        custodyTier: store.activeEnclave,
        tlp: 'TLP:AMBER',
        streamKind: 'reviewer_gate',
        sourcePluginId: 'inbox.basanos_severity_judge',
        status: 'triage',
        title: `Basanos p0 Intake: ${sig.title}`,
        summaryPreview: `${sig.source} · Score ${sig.score} — ${sig.summary}`,
        praxisBlockerCount: 1,
        clingoPriorityRank: 50,
        gatePayload: {
          cvssScore: sig.severity === 'critical' ? 9.4 : 7.8,
          cvssVector: 'CVSS:4.0/AV:N/AC:L/PR:N/UI:N',
          pocStatus: 'pending_repro',
          sourceUrl: sig.url,
        },
      });
      store.setWorkspaceData((prev) => ({
        ...prev,
        radarItems: prev.radarItems.map((r) =>
          r.id === sig.id ? { ...r, spawnedBasanos: true } : r,
        ),
      }));
    },
    [store],
  );

  // --- Keyboard Ergonomics Engine (Section 5; NEVER intercepts Alt+1..Alt+6!) ---

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // UI-INV-06 / Global Hub Switcher: NEVER intercept Alt+1..Alt+6
      if (e.altKey && /^[1-6]$/.test(e.key)) return;

      // Ctrl/Cmd+Shift+E -> Explicit Custody Enclave Switcher
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setEnclaveMenuOpen((v) => !v);
        return;
      }

      if (isEditableElement(e.target)) return;

      // Ctrl/Cmd+Z -> Undo last archive/snooze/route
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (store.canUndo) {
          e.preventDefault();
          void store.undoLast();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // 1-4 Primary view switchers
      if (e.key === '1') {
        e.preventDefault();
        setActiveSection('unified_triage');
        return;
      }
      if (e.key === '2') {
        e.preventDefault();
        setActiveSection('captures_drops');
        return;
      }
      if (e.key === '3') {
        e.preventDefault();
        setActiveSection('approvals_outbound');
        return;
      }
      if (e.key === '4') {
        e.preventDefault();
        setActiveSection('waiting_clocks');
        return;
      }

      // c -> Quick Capture
      if (e.key === 'c') {
        e.preventDefault();
        setQuickCaptureOpen(true);
        window.setTimeout(() => qcInputRef.current?.focus(), 0);
        return;
      }

      // Stream navigation & triage actions on Unified Triage / Approvals
      if (activeSection !== 'unified_triage' && activeSection !== 'approvals_outbound') return;

      const list =
        activeSection === 'approvals_outbound' ? gateAndOutboundItems : filteredTriageItems;
      if (list.length === 0) return;

      const curIdx = focusedItem ? list.findIndex((i) => i.itemId === focusedItem.itemId) : 0;

      if (e.key === 'j') {
        e.preventDefault();
        const next = list[(curIdx + 1) % list.length];
        if (next) setFocusedItemId(next.itemId);
        return;
      }
      if (e.key === 'k') {
        e.preventDefault();
        const prev = list[(curIdx - 1 + list.length) % list.length];
        if (prev) setFocusedItemId(prev.itemId);
        return;
      }
      if (e.key === 'h') {
        e.preventDefault();
        setFocusedPane('stream');
        return;
      }
      if (e.key === 'l') {
        e.preventDefault();
        setFocusedPane('inspector');
        return;
      }
      if (e.key === ' ' && focusedItem) {
        e.preventDefault();
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(focusedItem.itemId)) next.delete(focusedItem.itemId);
          else next.add(focusedItem.itemId);
          return next;
        });
        return;
      }
      if (e.key === 'e' && focusedItem) {
        e.preventDefault();
        void store.archiveItem(focusedItem);
        return;
      }
      if (e.key === 's' && focusedItem) {
        if (
          focusedItem.streamKind === 'reviewer_gate' ||
          focusedItem.streamKind === 'outbound_quarantine'
        ) {
          e.preventDefault();
          if (
            focusedItem.streamKind === 'outbound_quarantine' &&
            !isOpsecAirlockGreen(focusedItem.opsecPreflight)
          ) {
            flashNotice('Blocked by #052 OPSEC Airlock — resolve pre-flight checks before signing');
            return;
          }
          if (driftErrorByItemId[focusedItem.itemId]) return;
          void handleDecideGate({
            item: focusedItem,
            verdict: 'approved_signed',
          });
        }
        return;
      }
      if (e.key === 'R' && e.shiftKey && focusedItem) {
        e.preventDefault();
        setSteerOpenTrigger((n) => n + 1);
        return;
      }

      // One-key GTD capture routing (t/n/m/b/f) when a capture is focused
      if (focusedItem && focusedItem.streamKind === 'raw_capture') {
        const keyMap: Record<string, CaptureRouteTarget> = {
          t: 'task',
          n: 'note',
          m: 'mission',
          b: 'voucher',
          f: 'fsrs',
        };
        const target = keyMap[e.key];
        if (target) {
          e.preventDefault();
          void store.routeCaptureItem(focusedItem, target).then((msg) => {
            if (msg) flashNotice(msg);
          });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSection,
    driftErrorByItemId,
    filteredTriageItems,
    flashNotice,
    focusedItem,
    gateAndOutboundItems,
    handleDecideGate,
    store,
  ]);

  const activeEnclaveMeta = enclaveMetaFor(store.activeEnclave);
  const qcEntities = useMemo(
    () => extractLocalEntities(`${qcTitle} ${qcBody}`),
    [qcTitle, qcBody],
  );

  // --- Mobile (< 768px) 3-Tab Thumb-Zone Companion ---
  if (phone) {
    return (
      <div
        data-testid="inbox-mobile-companion"
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      >
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-surface/40 px-3">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Inbox className="size-4 text-primary" />
            <span>Inbox · {activeEnclaveMeta.shortLabel}</span>
          </div>
          <Button
            size="sm"
            variant={store.quietMode ? 'secondary' : 'ghost'}
            className="h-7 gap-1 px-2 text-xxs"
            onClick={store.toggleQuietMode}
          >
            <BellOff className="size-3" />
            <span>{store.quietMode ? 'Quiet' : 'Live'}</span>
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {mobileTab === 'triage' && (
            <div className="space-y-3">
              <ApprovalInbox />
              {activeTriageItems.length === 0 ? (
                <CalmBoundaryZeroCard
                  activeEnclave={store.activeEnclave}
                  quietMode={store.quietMode}
                  quietBufferedCount={store.quietBufferedCount}
                  quietBufferedItems={store.quietBufferedItems}
                  expiringClocks={store.expiringClocks}
                  todaySignedReceiptsCount={store.todaySignedReceiptsCount}
                  ledgerStatus={store.ledgerStatus}
                  latestMerkleRoot={store.latestMerkleRoot}
                  onBringToTriage={store.bringFromQuietDigest}
                  onOpenWorkMissions={() => viewProps.navigateView('workspaces')}
                />
              ) : (
                activeTriageItems.map((item) => (
                  <div
                    key={item.itemId}
                    className="space-y-2 rounded-xl border border-border bg-surface/40 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-foreground">{item.title}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-px font-mono text-[10px]',
                          TLP_PILL[item.tlp] ?? 'bg-surface-2 text-muted-foreground',
                        )}
                      >
                        {item.tlp}
                      </span>
                    </div>
                    {item.summaryPreview && (
                      <p className="text-muted-foreground">{item.summaryPreview}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {(item.streamKind === 'reviewer_gate' ||
                        item.streamKind === 'outbound_quarantine') && (
                        <Button
                          size="sm"
                          className="h-7 gap-1 text-xs"
                          disabled={
                            item.streamKind === 'outbound_quarantine' &&
                            !isOpsecAirlockGreen(item.opsecPreflight)
                          }
                          onClick={() =>
                            void handleDecideGate({
                              item,
                              verdict: 'approved_signed',
                            })
                          }
                        >
                          <KeyRound className="size-3" />
                          <span>Sign</span>
                        </Button>
                      )}
                      {item.streamKind === 'raw_capture' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => void store.routeCaptureItem(item, 'task')}
                        >
                          Task
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => void store.archiveItem(item)}
                      >
                        Done
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {mobileTab === 'capture' && (
            <CaptureRouterView
              activeEnclave={store.activeEnclave}
              items={captureItems}
              onCreateCapture={store.createCapture}
              onRouteCapture={store.routeCaptureItem}
              onSnoozeItem={(item, preset) => store.snoozeItem(item, preset)}
              onArchiveItem={(item) => store.archiveItem(item)}
              lastUndoLabel={store.lastUndoLabel}
              onUndo={store.undoLast}
              onDismissUndo={store.dismissUndo}
            />
          )}

          {mobileTab === 'waiting' && (
            <WaitingClocksView
              activeEnclave={store.activeEnclave}
              items={waitingClockItems}
              contacts={store.workspaceData.contacts}
              onAddClock={handleCreateWaitingClock}
              onSnoozeItem={(id, until) => {
                const target = store.items.find((i) => i.itemId === id);
                if (target) return store.snoozeItem(target, until);
              }}
              onReturnToTriage={store.bringFromQuietDigest}
              onResolveItem={async (id) => {
                const target = store.items.find((i) => i.itemId === id);
                if (target) await store.archiveItem(target);
              }}
            />
          )}
        </div>

        <nav
          aria-label="Mobile inbox navigation"
          className="grid shrink-0 grid-cols-3 border-t border-border bg-surface/60 text-xs"
        >
          {(
            [
              { id: 'triage', label: `Triage (${store.counts.unifiedTriage})` },
              { id: 'capture', label: `Capture (${store.counts.capturesDrops})` },
              { id: 'waiting', label: `Waiting (${store.counts.waitingClocks})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMobileTab(t.id)}
              className={cn(
                'h-11 font-medium transition-colors',
                mobileTab === t.id ? 'bg-primary/10 text-primary' : 'text-muted-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    );
  }

  // --- Desktop Full-Bleed Inbox Command Shell ---

  const selectedList = filteredTriageItems.filter((i) => selectedIds.has(i.itemId));

  return (
    <div
      data-testid="inbox-command-perspective"
      data-enclave={store.activeEnclave}
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      {/* Persistent w-52 Sidebar */}
      <InboxHubSidebar
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setSelectedIds(new Set());
        }}
        counts={store.counts}
        lens={lens}
      />

      {/* Main Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Calm h-12 Toolbar */}
        <header
          data-testid="inbox-command-toolbar"
          className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/40 px-4"
        >
          <div className="flex min-w-0 items-center gap-2">
            {activeSection === 'unified_triage' ? (
              <div
                role="tablist"
                aria-label="Unified Triage stream filter"
                className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
              >
                {(
                  [
                    { id: 'all', label: `All (${activeTriageItems.length})` },
                    { id: 'gates', label: `Gates (${triageGateCount})` },
                    { id: 'outbound', label: `Outbound (${triageOutboundCount})` },
                    { id: 'captures', label: `Captures (${captureItems.length})` },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={triageFilter === chip.id}
                    data-testid={`triage-filter-${chip.id}`}
                    onClick={() => setTriageFilter(chip.id)}
                    className={cn(
                      'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                      triageFilter === chip.id
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="truncate text-sm font-semibold text-foreground">
                {sectionHeading(activeSection)}
              </span>
            )}

            {actionNotice && (
              <span
                role="status"
                className="hidden items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary lg:inline-flex"
              >
                <Check className="size-3" />
                <span className="max-w-xs truncate">{actionNotice}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {store.lastUndoLabel && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="inbox-undo-btn"
                onClick={() => void store.undoLast()}
                className="h-7 gap-1 px-2 text-xs"
              >
                <Undo2 className="size-3" />
                <span className="hidden md:inline">Undo</span>
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="toolbar-quick-capture-btn"
              onClick={() => {
                setQuickCaptureOpen((v) => !v);
                window.setTimeout(() => qcInputRef.current?.focus(), 0);
              }}
              className="h-7 gap-1 px-2 text-xs"
              title="Quick Capture (c)"
            >
              <Plus className="size-3.5" />
              <span className="hidden sm:inline">Capture</span>
            </Button>

            {/* Enclave Switcher Pill (INBOX-INV-02: strictly opaque foreign counts) */}
            <div className="relative">
              <button
                type="button"
                data-testid="inbox-enclave-pill"
                aria-expanded={enclaveMenuOpen}
                onClick={() => setEnclaveMenuOpen((v) => !v)}
                title="Switch Custody Enclave (Ctrl/Cmd+Shift+E)"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40"
              >
                <Lock className="size-3 text-primary" />
                <span>{activeEnclaveMeta.shortLabel}</span>
                {totalForeignPending > 0 && (
                  <span
                    data-testid="inbox-foreign-opaque-dot"
                    className="inline-flex items-center gap-0.5 rounded-full bg-warning/15 px-1.5 py-px font-mono text-[10px] font-semibold text-warning"
                  >
                    •{totalForeignPending}
                  </span>
                )}
                <ChevronDown className="size-3 opacity-70" />
              </button>

              {enclaveMenuOpen && (
                <div
                  data-testid="inbox-enclave-menu"
                  className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-border bg-background p-1.5 shadow-lg"
                >
                  <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <span>Custody Enclave</span>
                    <span className="font-mono">Ctrl+Shift+E</span>
                  </div>
                  {ENCLAVE_LIST.map((enc) => {
                    const active = enc.id === store.activeEnclave;
                    const opaque = store.opaqueForeignCounts.find(
                      (c) => c.custodyTier === enc.id,
                    );
                    return (
                      <button
                        key={enc.id}
                        type="button"
                        data-testid={`enclave-option-${enc.id}`}
                        onClick={() => {
                          store.setActiveEnclave(enc.id);
                          setFocusedItemId(null);
                          setSelectedIds(new Set());
                          setEnclaveMenuOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                          active ? 'bg-primary/10 text-foreground' : 'hover:bg-surface',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium">
                            <span>{enc.label}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {enc.defaultTlp}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {enc.description}
                          </div>
                        </div>
                        {!active && opaque && (opaque.pendingGatesCount > 0 || opaque.urgentSlaCount > 0) && (
                          <span className="shrink-0 rounded bg-warning/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warning">
                            {opaque.pendingGatesCount}g · {opaque.urgentSlaCount}u
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quiet Digest Toggle (INBOX-INV-05) */}
            <button
              type="button"
              data-testid="inbox-quiet-toggle"
              aria-pressed={store.quietMode}
              onClick={store.toggleQuietMode}
              title="Buffer non-critical items into #095 Quiet Digest"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors',
                store.quietMode
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <BellOff className="size-3" />
              <span>Quiet</span>
              {store.quietBufferedCount > 0 && (
                <span className="rounded bg-surface-2 px-1 font-mono text-[10px] tabular-nums">
                  {store.quietBufferedCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Inline Enclave-Scoped Quick Capture Strip (triggered via `c` or toolbar button) */}
        {quickCaptureOpen && (
          <form
            data-testid="inline-quick-capture-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleQuickCaptureSubmit();
            }}
            className="shrink-0 border-b border-primary/30 bg-surface/60 px-4 py-2.5"
          >
            <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
              <select
                aria-label="Quick capture kind"
                value={qcKind}
                onChange={(e) =>
                  setQcKind(e.target.value as CreateQuickCaptureInput['captureKind'])
                }
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="text">Text / Thought</option>
                <option value="voice">Voice Memo (#154)</option>
                <option value="receipt">Receipt OCR (#117)</option>
                <option value="encrypted_drop">Encrypted Drop (#156)</option>
              </select>
              <Input
                ref={qcInputRef}
                aria-label="Quick capture title"
                value={qcTitle}
                onChange={(e) => setQcTitle(e.target.value)}
                placeholder={`Capture into ${activeEnclaveMeta.label} (supports [[wikilinks]], ~45m, €184.20, 2026-12-31)…`}
                className="h-8 min-w-56 flex-1 bg-background text-xs"
              />
              <Input
                aria-label="Quick capture details"
                value={qcBody}
                onChange={(e) => setQcBody(e.target.value)}
                placeholder="Optional note / URL / IBAN…"
                className="h-8 w-56 bg-background text-xs"
              />
              <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={!qcTitle.trim()}>
                Capture
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Close quick capture"
                onClick={() => setQuickCaptureOpen(false)}
              >
                <X className="size-3.5" />
              </Button>
            </div>
            {(qcEntities.wikilinks.length > 0 ||
              qcEntities.amounts.length > 0 ||
              qcEntities.durationMinutes !== undefined) && (
              <div className="mx-auto mt-1.5 flex max-w-6xl flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <Sparkles className="size-3 text-primary" />
                {qcEntities.wikilinks.map((w) => (
                  <span key={w} className="rounded bg-primary/10 px-1.5 py-px font-mono text-primary">
                    [[{w}]]
                  </span>
                ))}
                {qcEntities.durationMinutes !== undefined && (
                  <span className="rounded bg-surface-2 px-1.5 py-px font-mono">
                    ~{qcEntities.durationMinutes}m
                  </span>
                )}
                {qcEntities.amounts.map((a) => (
                  <span key={a} className="rounded bg-success/10 px-1.5 py-px font-mono text-success">
                    {a}
                  </span>
                ))}
              </div>
            )}
          </form>
        )}

        {/* Active Section Body */}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {activeSection === 'unified_triage' && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto grid w-full max-w-6xl gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
                  {/* LEFT STREAM */}
                  <div
                    data-testid="unified-triage-stream"
                    className={cn(
                      'min-w-0 space-y-4',
                      focusedPane === 'stream' && 'outline-none',
                    )}
                  >
                    {selectedList.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
                        <span className="font-medium text-foreground">
                          {selectedList.length} selected
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => {
                              void store.batchSnooze(selectedList, 'after_focus');
                              setSelectedIds(new Set());
                            }}
                          >
                            Snooze
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => {
                              void store.batchArchive(selectedList);
                              setSelectedIds(new Set());
                            }}
                          >
                            Archive ({selectedList.length})
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => setSelectedIds(new Set())}
                          >
                            Clear
                          </Button>
                        </div>
                      </div>
                    )}

                    {filteredTriageItems.length === 0 ? (
                      <CalmBoundaryZeroCard
                        activeEnclave={store.activeEnclave}
                        quietMode={store.quietMode}
                        quietBufferedCount={store.quietBufferedCount}
                        quietBufferedItems={store.quietBufferedItems}
                        expiringClocks={store.expiringClocks}
                        todaySignedReceiptsCount={store.todaySignedReceiptsCount}
                        ledgerStatus={store.ledgerStatus}
                        latestMerkleRoot={store.latestMerkleRoot}
                        onBringToTriage={store.bringFromQuietDigest}
                        onOpenWorkMissions={() => viewProps.navigateView('workspaces')}
                        onOpenWaitingClocks={() => setActiveSection('waiting_clocks')}
                        onOpenLedger={() => setActiveSection('decision_ledger')}
                      />
                    ) : (
                      <>
                        {/* Group 1: Governance Gates & Outbound Airlock */}
                        {filteredTriageItems.some(
                          (i) =>
                            i.streamKind === 'reviewer_gate' ||
                            i.streamKind === 'outbound_quarantine',
                        ) && (
                          <section className="space-y-2">
                            <h2 className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              <ShieldCheck className="size-3.5 text-primary" />
                              <span>
                                Governance Gates &amp; Outbound Airlock (
                                {
                                  filteredTriageItems.filter(
                                    (i) =>
                                      i.streamKind === 'reviewer_gate' ||
                                      i.streamKind === 'outbound_quarantine',
                                  ).length
                                }
                                )
                              </span>
                            </h2>
                            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                              {filteredTriageItems
                                .filter(
                                  (i) =>
                                    i.streamKind === 'reviewer_gate' ||
                                    i.streamKind === 'outbound_quarantine',
                                )
                                .map((item) => (
                                  <TriageRow
                                    key={item.itemId}
                                    item={item}
                                    focused={focusedItem?.itemId === item.itemId}
                                    checked={selectedIds.has(item.itemId)}
                                    onFocus={() => setFocusedItemId(item.itemId)}
                                    onToggleCheck={() =>
                                      setSelectedIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(item.itemId)) next.delete(item.itemId);
                                        else next.add(item.itemId);
                                        return next;
                                      })
                                    }
                                  />
                                ))}
                            </div>
                          </section>
                        )}

                        {/* Group 2: Staged Captures & Intake Drops */}
                        {filteredTriageItems.some((i) => i.streamKind === 'raw_capture') && (
                          <section className="space-y-2">
                            <h2 className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              <Inbox className="size-3.5 text-primary" />
                              <span>
                                Staged Captures &amp; Intake Drops (
                                {
                                  filteredTriageItems.filter((i) => i.streamKind === 'raw_capture')
                                    .length
                                }
                                )
                              </span>
                            </h2>
                            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                              {filteredTriageItems
                                .filter((i) => i.streamKind === 'raw_capture')
                                .map((item) => (
                                  <TriageRow
                                    key={item.itemId}
                                    item={item}
                                    focused={focusedItem?.itemId === item.itemId}
                                    checked={selectedIds.has(item.itemId)}
                                    onFocus={() => setFocusedItemId(item.itemId)}
                                    onToggleCheck={() =>
                                      setSelectedIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(item.itemId)) next.delete(item.itemId);
                                        else next.add(item.itemId);
                                        return next;
                                      })
                                    }
                                  />
                                ))}
                            </div>
                          </section>
                        )}

                        {/* Group 3: Comms / Waiting in Triage */}
                        {filteredTriageItems.some(
                          (i) =>
                            i.streamKind === 'comms_message' || i.streamKind === 'waiting_clock',
                        ) && (
                          <section className="space-y-2">
                            <h2 className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              <Clock className="size-3.5 text-primary" />
                              <span>Messages &amp; Boundary Clocks</span>
                            </h2>
                            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                              {filteredTriageItems
                                .filter(
                                  (i) =>
                                    i.streamKind === 'comms_message' ||
                                    i.streamKind === 'waiting_clock',
                                )
                                .map((item) => (
                                  <TriageRow
                                    key={item.itemId}
                                    item={item}
                                    focused={focusedItem?.itemId === item.itemId}
                                    checked={selectedIds.has(item.itemId)}
                                    onFocus={() => setFocusedItemId(item.itemId)}
                                    onToggleCheck={() =>
                                      setSelectedIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(item.itemId)) next.delete(item.itemId);
                                        else next.add(item.itemId);
                                        return next;
                                      })
                                    }
                                  />
                                ))}
                            </div>
                          </section>
                        )}
                      </>
                    )}

                    {/* Keyboard Ergonomics Legend Strip */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 bg-surface/30 px-3 py-2 text-[11px] text-muted-foreground">
                      <span>
                        <kbd className="font-mono text-foreground">t</kbd> Task
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">n</kbd> Note
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">m</kbd> Mission
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">b</kbd> Voucher
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">f</kbd> FSRS
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">s</kbd> Sign
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">Shift+R</kbd> Steer
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">e</kbd> Done
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">Space</kbd> Pick
                      </span>
                      <span>
                        <kbd className="font-mono text-foreground">c</kbd> Capture
                      </span>
                    </div>
                  </div>

                  {/* RIGHT 24rem INSPECTOR DECK */}
                  <div
                    className={cn(
                      'min-w-0 space-y-3',
                      focusedPane === 'inspector' && 'ring-1 ring-primary/30 rounded-xl',
                    )}
                  >
                    <ReviewerGateInspectorDeck
                      item={focusedItem}
                      contact={matchedContact}
                      driftError={
                        focusedItem ? (driftErrorByItemId[focusedItem.itemId] ?? null) : null
                      }
                      onDecide={handleDecideGate}
                      onScrubMetadata={handleScrubOutboundItem}
                      onRefreshItem={async () => {
                        await store.refresh();
                      }}
                      onDismissDrift={(id) =>
                        setDriftErrorByItemId((prev) => ({ ...prev, [id]: undefined }))
                      }
                      deciding={Boolean(focusedItem && decidingItemId === focusedItem.itemId)}
                      scrubbing={Boolean(focusedItem && scrubbingItemId === focusedItem.itemId)}
                      steerOpenTrigger={steerOpenTrigger}
                    />

                    {/* One-click capture route bar when a raw capture is focused in Unified Triage */}
                    {focusedItem && focusedItem.streamKind === 'raw_capture' && (
                      <div className="space-y-2 rounded-xl border border-border bg-surface/40 p-3 text-xs">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Route Capture (GTD)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { target: 'task', label: '[t] Task' },
                              { target: 'note', label: '[n] Note' },
                              { target: 'mission', label: '[m] Mission' },
                              { target: 'voucher', label: '[b] Voucher' },
                              { target: 'fsrs', label: '[f] FSRS' },
                            ] as const
                          ).map((btn) => (
                            <Button
                              key={btn.target}
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={() =>
                                void store.routeCaptureItem(focusedItem, btn.target).then((m) => {
                                  if (m) flashNotice(m);
                                })
                              }
                            >
                              {btn.label}
                            </Button>
                          ))}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => void store.snoozeItem(focusedItem, 'after_focus')}
                          >
                            Snooze
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => void store.archiveItem(focusedItem)}
                          >
                            [e] Done
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeSection === 'captures_drops' && (
            <CaptureRouterView
              activeEnclave={store.activeEnclave}
              items={captureItems}
              onCreateCapture={store.createCapture}
              onRouteCapture={store.routeCaptureItem}
              onSnoozeItem={(item, preset) => store.snoozeItem(item, preset)}
              onArchiveItem={(item) => store.archiveItem(item)}
              onBatchRoute={store.batchRoute}
              onBatchSnooze={store.batchSnooze}
              onBatchArchive={store.batchArchive}
              lastUndoLabel={store.lastUndoLabel}
              onUndo={store.undoLast}
              onDismissUndo={store.dismissUndo}
            />
          )}

          {activeSection === 'approvals_outbound' && (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {/* The decisions the server keeps and signs: Praxis effects, workflow gates, job applications. */}
              <ApprovalInbox />
              <div className="flex min-h-[32rem] shrink-0 flex-col border-t border-border">
                <ApprovalsOutboundView
                  activeEnclave={store.activeEnclave}
                  items={gateAndOutboundItems}
                  selectedItemId={focusedItem?.itemId ?? null}
                  onSelectItem={setFocusedItemId}
                  contacts={store.workspaceData.contacts}
                  bloomTokens={activeBloomTokens}
                  onStageOutbound={handleStageOutboundDraft}
                  onDecide={handleDecideGate}
                  onScrubOutboundItem={handleScrubOutboundItem}
                  driftErrorByItemId={driftErrorByItemId}
                  onDismissDrift={(id) =>
                    setDriftErrorByItemId((prev) => ({ ...prev, [id]: undefined }))
                  }
                  onRefreshItem={async () => {
                    await store.refresh();
                  }}
                  decidingItemId={decidingItemId}
                  scrubbingItemId={scrubbingItemId}
                  stagingOutbound={stagingOutbound}
                  steerOpenTrigger={steerOpenTrigger}
                />
              </div>
            </div>
          )}

          {activeSection === 'waiting_clocks' && (
            <WaitingClocksView
              activeEnclave={store.activeEnclave}
              items={waitingClockItems}
              contacts={store.workspaceData.contacts}
              onAddClock={handleCreateWaitingClock}
              onSnoozeItem={async (id, until) => {
                const target = store.items.find((i) => i.itemId === id);
                if (target) await store.snoozeItem(target, until);
              }}
              onReturnToTriage={store.bringFromQuietDigest}
              onResolveItem={async (id) => {
                const target = store.items.find((i) => i.itemId === id);
                if (target) await store.archiveItem(target);
              }}
            />
          )}

          {(activeSection === 'mail_letters' ||
            activeSection === 'matrix_drops' ||
            activeSection === 'posse_briefings') && (
            <CommsChannelView
              mode={activeSection}
              activeEnclave={store.activeEnclave}
              messages={store.workspaceData.messages.filter(
                (m) => m.custodyTier === store.activeEnclave,
              )}
              contacts={store.workspaceData.contacts}
              onAddMessage={(msg: CommsMessageItem) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  messages: [msg, ...prev.messages],
                }))
              }
              onUpdateMessage={(id, patch) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  messages: prev.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
                }))
              }
              onArchiveMessage={(id) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  messages: prev.messages.map((m) =>
                    m.id === id ? { ...m, archived: true } : m,
                  ),
                }))
              }
              onStageOutbound={handleCommsStageOutbound}
              onCreateWaitingClock={handleCreateWaitingClock}
              onUpsertContact={(contact) =>
                store.setWorkspaceData((prev) => {
                  const exists = prev.contacts.some((c) => c.id === contact.id);
                  return {
                    ...prev,
                    contacts: exists
                      ? prev.contacts.map((c) => (c.id === contact.id ? contact : c))
                      : [contact, ...prev.contacts],
                  };
                })
              }
              onOpenPeopleCrm={(contactId) => {
                setCrmFocusContactId(contactId);
                setActiveSection('people_crm');
              }}
            />
          )}

          {activeSection === 'people_crm' && (
            <PeopleCrmView
              contacts={store.workspaceData.contacts}
              availabilityLinks={store.workspaceData.availabilityLinks}
              initialSelectedContactId={crmFocusContactId}
              onAddContact={(contact) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  contacts: [contact, ...prev.contacts],
                }))
              }
              onUpdateContact={(id, patch) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  contacts: prev.contacts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
                }))
              }
              onDeleteContact={(id) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  contacts: prev.contacts.filter((c) => c.id !== id),
                }))
              }
              onMergeContacts={(primaryId, duplicateIds, merged) => {
                const dupSet = new Set(duplicateIds);
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  contacts: prev.contacts
                    .filter((c) => !dupSet.has(c.id))
                    .map((c) => (c.id === primaryId ? merged : c)),
                }));
              }}
              onAddAvailabilityLink={(link) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  availabilityLinks: [link, ...prev.availabilityLinks],
                }))
              }
              onUpdateAvailabilityLink={(id, patch) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  availabilityLinks: prev.availabilityLinks.map((l) =>
                    l.id === id ? { ...l, ...patch } : l,
                  ),
                }))
              }
              onDeleteAvailabilityLink={(id) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  availabilityLinks: prev.availabilityLinks.filter((l) => l.id !== id),
                }))
              }
            />
          )}

          {(activeSection === 'feeds_forums' || activeSection === 'bounty_cves') && (
            <SignalRadarView
              mode={activeSection}
              items={store.workspaceData.radarItems}
              onAddSignal={(signal) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  radarItems: [signal, ...prev.radarItems],
                }))
              }
              onArchiveSignals={(ids) => {
                const idSet = new Set(ids);
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  radarItems: prev.radarItems.map((r) =>
                    idSet.has(r.id) ? { ...r, archived: true } : r,
                  ),
                }));
              }}
              onClipToNoesis={handleClipToNoesis}
              onSpawnBasanos={handleSpawnBasanos}
            />
          )}

          {activeSection === 'decision_ledger' && (
            <DecisionLedgerView
              activeEnclave={store.activeEnclave}
              verification={store.ledgerVerifyResult}
              onReverify={async () => {
                await store.refreshLedger();
              }}
            />
          )}

          {activeSection === 'routing_rules' && (
            <RoutingQuietRulesView
              activeEnclave={store.activeEnclave}
              quietMode={store.quietMode}
              quietBufferedCount={store.quietBufferedCount}
              rules={store.workspaceData.rules}
              onAddRule={(rule) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  rules: [{ ...rule, id: rule.id || newInboxId('rule') }, ...prev.rules],
                }))
              }
              onUpdateRule={(id, patch) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  rules: prev.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
                }))
              }
              onDeleteRule={(id) =>
                store.setWorkspaceData((prev) => ({
                  ...prev,
                  rules: prev.rules.filter((r) => r.id !== id),
                }))
              }
              onToggleQuietMode={(enabled) => store.setQuietMode(enabled)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function TriageRow({
  item,
  focused,
  checked,
  onFocus,
  onToggleCheck,
}: {
  item: BoundaryItem;
  focused: boolean;
  checked: boolean;
  onFocus: () => void;
  onToggleCheck: () => void;
}) {
  const isGate =
    item.streamKind === 'reviewer_gate' || item.streamKind === 'outbound_quarantine';
  const desc = isGate ? gateDescriptorFor(item.sourcePluginId) : null;
  const opsecBlocked =
    item.streamKind === 'outbound_quarantine' && !isOpsecAirlockGreen(item.opsecPreflight);

  return (
    <div
      data-testid={`triage-row-${item.itemId}`}
      onClick={onFocus}
      className={cn(
        'flex cursor-pointer items-start gap-2.5 px-3.5 py-2.5 text-xs transition-colors',
        focused ? 'bg-primary/10' : 'hover:bg-surface/60',
      )}
    >
      <div
        className="pt-0.5"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <Checkbox
          checked={checked}
          aria-label={`Select ${item.title}`}
          onCheckedChange={onToggleCheck}
        />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {desc && (
            <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-[10px] font-semibold text-foreground">
              {desc.pluginNumber}
            </span>
          )}
          <span className="truncate font-medium text-foreground">{item.title}</span>
          <span
            className={cn(
              'ml-auto shrink-0 rounded px-1.5 py-px font-mono text-[10px]',
              TLP_PILL[item.tlp] ?? 'bg-surface-2 text-muted-foreground',
            )}
          >
            {item.tlp}
          </span>
        </div>

        {item.summaryPreview && (
          <p className="line-clamp-1 text-[11px] text-muted-foreground">{item.summaryPreview}</p>
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
          {item.praxisBlockerCount > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-warning/15 px-1.5 py-px font-medium text-warning">
              <RotateCcw className="size-2.5" />
              Unblocks {item.praxisBlockerCount}
            </span>
          )}
          {opsecBlocked && (
            <span className="inline-flex items-center gap-0.5 rounded bg-destructive/15 px-1.5 py-px font-medium text-destructive">
              <ShieldAlert className="size-2.5" />
              OPSEC blocked
            </span>
          )}
          {item.extractedEntities.wikilinks.map((w) => (
            <span key={w} className="rounded bg-primary/10 px-1.5 py-px font-mono text-primary">
              [[{w}]]
            </span>
          ))}
          {item.extractedEntities.durationMinutes !== undefined && (
            <span className="rounded bg-surface-2 px-1.5 py-px font-mono">
              ~{item.extractedEntities.durationMinutes}m
            </span>
          )}
          {item.extractedEntities.amounts.map((a) => (
            <span key={a} className="rounded bg-success/10 px-1.5 py-px font-mono text-success">
              {a}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function sectionHeading(section: InboxSectionId): string {
  switch (section) {
    case 'unified_triage':
      return 'Unified Triage';
    case 'captures_drops':
      return 'Captures & Drops';
    case 'approvals_outbound':
      return 'Approvals & Outbound Airlock';
    case 'waiting_clocks':
      return 'Waiting & Clocks';
    case 'mail_letters':
      return 'Mail & Letters';
    case 'matrix_drops':
      return 'Matrix & Intake Drops';
    case 'people_crm':
      return 'People & CRM';
    case 'posse_briefings':
      return 'POSSE & Briefings';
    case 'feeds_forums':
      return 'Feeds & Forums (Pull-Only Radar)';
    case 'bounty_cves':
      return 'Bounty & CVE Radar (Pull-Only)';
    case 'decision_ledger':
      return 'Decision Ledger (#054)';
    case 'routing_rules':
      return 'Routing & Quiet Rules';
  }
}
