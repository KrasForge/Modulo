import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BellOff,
  BookOpen,
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  FileText,
  FileUp,
  Inbox,
  Keyboard,
  Layers,
  Link2,
  Lock,
  Mic,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  X,
} from 'lucide-react';
import {
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  buttonVariants,
  cn,
} from '@/ui';
import type { Lens, ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import { usePhoneScreen } from '../mobile/phoneScreen';
import {
  ENCLAVE_LIST,
  enclaveMetaFor,
  formatRelativeTime,
  gateDescriptorFor,
  isAirgapEnclave,
  isOpsecAirlockGreen,
  scopeLabelFor,
  scrubOpsecPayload,
  type BoundaryItem,
  type CaptureRouteTarget,
  type InboxScope,
  type InboxSectionId,
  type TriageFilterChip,
  type TriageSortOrder,
} from './inboxHubModel';
import { InboxHubApiError } from './inboxHubApi';
import { useInboxHubStore, type RouteCaptureOptions } from './useInboxHubStore';
import { useSystemDecisions, type SystemDecisionItem } from './useSystemDecisions';
import { InboxHubSidebar } from './InboxHubSidebar';
import { CalmBoundaryZeroCard } from './CalmBoundaryZeroCard';
import { CaptureRouterView } from './CaptureRouterView';
import { CaptureRoutePanel } from './CaptureRoutePanel';
import { OutboundAirlockView, type OutboundStageDraft } from './OutboundOpsecAirlock';
import {
  ReviewerGateInspectorDeck,
  type ArtifactDriftError,
  type GateDecisionRequest,
} from './ReviewerGateInspectorDeck';
import { SystemDecisionDetail } from './SystemDecisionDetail';
import { WaitingClocksView, type AddWaitingClockPayload } from './WaitingClocksView';
import { HistoryLedgerView } from './HistoryLedgerView';

export interface InboxCommandPerspectiveProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
}

type UnifiedRow =
  | {
      rowId: string;
      kind: 'system_decision';
      category: 'decisions';
      title: string;
      summary: string;
      sourceLabel: string;
      at: string;
      priorityScore: number;
      dueMs: number;
      decision: SystemDecisionItem;
    }
  | {
      rowId: string;
      kind: 'boundary';
      category: 'decisions' | 'captures' | 'outbound';
      title: string;
      summary: string;
      sourceLabel: string;
      at: string;
      priorityScore: number;
      dueMs: number;
      item: BoundaryItem;
    };

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

function initialSectionForTab(tabId: string): InboxSectionId {
  if (tabId === 'approvals') return 'decisions';
  if (tabId === 'para-capture' || tabId === 'universal-inbox') return 'captures';
  return 'triage';
}

function sectionTitle(section: InboxSectionId): string {
  switch (section) {
    case 'triage':
      return 'Inbox';
    case 'captures':
      return 'Captures';
    case 'decisions':
      return 'Decisions';
    case 'outbound':
      return 'Outbound Airlock';
    case 'waiting':
      return 'Waiting & Snoozed';
    case 'history':
      return 'History & Ledger';
  }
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
  const [historyInitialTab, setHistoryInitialTab] = useState<'completed' | 'ledger'>('completed');
  const [mobileTab, setMobileTab] = useState<'triage' | 'captures' | 'waiting'>('triage');

  // Search, filter & sort
  const [searchQuery, setSearchQuery] = useState('');
  const [triageFilter, setTriageFilter] = useState<TriageFilterChip>('all');
  const [decisionSourceFilter, setDecisionSourceFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<TriageSortOrder>('priority');

  // Selection & contextual detail drawer (closed by default until an item is clicked)
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [checkedBoundaryIds, setCheckedBoundaryIds] = useState<Set<string>>(() => new Set());

  // Popovers & inline quick capture
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [qcTitle, setQcTitle] = useState('');
  const [qcBody, setQcBody] = useState('');
  const [qcBusy, setQcBusy] = useState(false);

  // Gate / OPSEC states
  const [driftErrorByItemId, setDriftErrorByItemId] = useState<
    Record<string, ArtifactDriftError | undefined>
  >({});
  const [decidingItemId, setDecidingItemId] = useState<string | null>(null);
  const [scrubbingItemId, setScrubbingItemId] = useState<string | null>(null);
  const [stagingOutbound, setStagingOutbound] = useState(false);
  const [steerOpenTrigger, setSteerOpenTrigger] = useState(0);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const qcInputRef = useRef<HTMLInputElement>(null);

  // Sync section when user explicitly routes to /app/approvals or /app/para-capture
  useEffect(() => {
    if (activeTab.id === 'approvals') setActiveSection('decisions');
    else if (activeTab.id === 'para-capture' || activeTab.id === 'universal-inbox') {
      setActiveSection('captures');
    }
  }, [activeTab.id]);

  const handleCreateVaultNote = useCallback(
    async (title: string, content: string, tags?: string[]): Promise<number | undefined> => {
      const created = await viewProps.data.createNote(title, content);
      if (!created) return undefined;
      if (!created.title || created.title === 'Untitled') {
        await viewProps.data.updateNote(created.id, { title, content });
      }
      if (tags && tags.length > 0 && typeof viewProps.data.addTag === 'function') {
        for (const tag of tags) {
          await viewProps.data.addTag(created.id, tag);
        }
      }
      return created.id;
    },
    [viewProps.data],
  );

  const store = useInboxHubStore({
    lens,
    initialScope: 'workspace',
    onCreateVaultNote: handleCreateVaultNote,
  });

  // Live /api/inbox/* cards, agent proposals, Praxis & workflow approvals (hidden inside airgap enclaves)
  const showSystemDecisions = !isAirgapEnclave(store.scope) && lens !== 'off-hours';
  const systemDecisions = useSystemDecisions(showSystemDecisions);

  const flashNotice = useCallback((msg: string) => {
    setActionNotice(msg);
    window.setTimeout(() => {
      setActionNotice((cur) => (cur === msg ? null : cur));
    }, 4000);
  }, []);

  // --- Derived collections ---

  const activeBoundaryTriage = useMemo(
    () => store.items.filter((i) => i.status === 'triage'),
    [store.items],
  );

  const captureItems = useMemo(
    () => activeBoundaryTriage.filter((i) => i.streamKind === 'raw_capture'),
    [activeBoundaryTriage],
  );

  const boundaryGates = useMemo(
    () => activeBoundaryTriage.filter((i) => i.streamKind === 'reviewer_gate'),
    [activeBoundaryTriage],
  );

  const outboundItems = useMemo(
    () => activeBoundaryTriage.filter((i) => i.streamKind === 'outbound_quarantine'),
    [activeBoundaryTriage],
  );

  const waitingItems = useMemo(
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

  const liveSystemDecisionItems = useMemo(
    () => (showSystemDecisions ? systemDecisions.items : []),
    [showSystemDecisions, systemDecisions.items],
  );

  // Unified rows for Triage & Decisions
  const allUnifiedRows = useMemo<UnifiedRow[]>(() => {
    const decisionRows: UnifiedRow[] = liveSystemDecisionItems.map((decision) => ({
      rowId: decision.id,
      kind: 'system_decision',
      category: 'decisions',
      title: decision.title,
      summary: decision.summary,
      sourceLabel: `${decision.sourceLabel} · ${decision.kindLabel}`,
      at: decision.at,
      priorityScore: decision.sourceKind === 'praxis' ? 10 : 20,
      dueMs: Number.MAX_SAFE_INTEGER,
      decision,
    }));

    const boundaryRows: UnifiedRow[] = activeBoundaryTriage.map((item) => {
      const category: UnifiedRow['category'] =
        item.streamKind === 'outbound_quarantine'
          ? 'outbound'
          : item.streamKind === 'reviewer_gate'
            ? 'decisions'
            : 'captures';
      const sourceLabel =
        item.streamKind === 'outbound_quarantine'
          ? 'Outbound Airlock'
          : item.streamKind === 'reviewer_gate'
            ? gateDescriptorFor(item.sourcePluginId).shortLabel
            : item.extractedEntities.captureKind === 'voice'
              ? 'Voice memo'
              : item.extractedEntities.fileName
                ? 'File capture'
                : 'Capture';
      const dueMs = item.slaDueAt ? Date.parse(item.slaDueAt) || Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      const priorityScore =
        item.praxisBlockerCount > 0
          ? 0
          : item.streamKind === 'outbound_quarantine'
            ? 15
            : item.streamKind === 'reviewer_gate'
              ? 25
              : 50 + Math.min(40, Math.round(item.clingoPriorityRank / 25));

      return {
        rowId: item.itemId,
        kind: 'boundary',
        category,
        title: item.title,
        summary: item.summaryPreview,
        sourceLabel,
        at: item.createdAt,
        priorityScore,
        dueMs,
        item,
      };
    });

    return [...decisionRows, ...boundaryRows];
  }, [activeBoundaryTriage, liveSystemDecisionItems]);

  const sortRows = useCallback(
    (rows: UnifiedRow[]) => {
      const copy = [...rows];
      if (sortOrder === 'newest') {
        copy.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
      } else if (sortOrder === 'due_soon') {
        copy.sort(
          (a, b) =>
            a.dueMs - b.dueMs || (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0),
        );
      } else {
        copy.sort(
          (a, b) =>
            a.priorityScore - b.priorityScore ||
            (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0),
        );
      }
      return copy;
    },
    [sortOrder],
  );

  const filteredTriageRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allUnifiedRows.filter((row) => {
      if (triageFilter !== 'all' && row.category !== triageFilter) return false;
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.summary.toLowerCase().includes(q) ||
        row.sourceLabel.toLowerCase().includes(q)
      );
    });
    return sortRows(filtered);
  }, [allUnifiedRows, searchQuery, sortRows, triageFilter]);

  const filteredDecisionRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allUnifiedRows.filter((row) => {
      if (row.category !== 'decisions') return false;
      if (decisionSourceFilter === 'agent') {
        if (row.kind !== 'system_decision' || row.decision.sourceKind !== 'agent_proposal') {
          return false;
        }
      } else if (decisionSourceFilter === 'system') {
        if (row.kind !== 'system_decision' || row.decision.sourceKind === 'agent_proposal') {
          return false;
        }
      } else if (decisionSourceFilter === 'gates') {
        if (row.kind !== 'boundary') return false;
      }
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.summary.toLowerCase().includes(q) ||
        row.sourceLabel.toLowerCase().includes(q)
      );
    });
    return sortRows(filtered);
  }, [allUnifiedRows, decisionSourceFilter, searchQuery, sortRows]);

  // Resolve currently selected item for the contextual detail drawer
  const selectedRow: UnifiedRow | null = useMemo(() => {
    if (!selectedRowId) return null;
    const hit = allUnifiedRows.find((r) => r.rowId === selectedRowId);
    return hit ?? null;
  }, [allUnifiedRows, selectedRowId]);

  const totalForeignPending = useMemo(
    () =>
      store.opaqueForeignCounts.reduce(
        (sum, c) => sum + c.pendingGatesCount + c.urgentSlaCount,
        0,
      ),
    [store.opaqueForeignCounts],
  );

  const sidebarCounts = useMemo(
    () => ({
      triage: allUnifiedRows.length,
      captures: captureItems.length,
      decisions: liveSystemDecisionItems.length + boundaryGates.length,
      outbound: outboundItems.length,
      waiting: waitingItems.length,
    }),
    [
      allUnifiedRows.length,
      boundaryGates.length,
      captureItems.length,
      liveSystemDecisionItems.length,
      outboundItems.length,
      waitingItems.length,
    ],
  );

  // --- Action handlers ---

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
          bloomTokens: store.bloomTokens,
          opsecPreflight: draft.opsecPreflight,
          gatePayload: {
            kind: draft.kind,
            recipient: draft.recipient,
            body: draft.body,
          },
        });
        setSelectedRowId(created.itemId);
        flashNotice(`Staged "${created.title}" in Outbound Airlock`);
        return created;
      } finally {
        setStagingOutbound(false);
      }
    },
    [flashNotice, store],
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
        setSelectedRowId((cur) => (cur === targetId ? null : cur));
        flashNotice(
          req.verdict === 'approved_signed' || req.verdict === 'waived_signed'
            ? 'Signed receipt recorded in Decision Ledger'
            : req.verdict === 'changes_requested'
              ? 'Changes requested'
              : 'Item held / aborted',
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
        flashNotice('Metadata scrubbed and OPSEC pre-flight re-checked');
      } finally {
        setScrubbingItemId(null);
      }
    },
    [flashNotice, store],
  );

  const handleRouteCapture = useCallback(
    async (item: BoundaryItem, target: CaptureRouteTarget, opts?: RouteCaptureOptions) => {
      const ref = await store.routeCaptureItem(item, target, opts);
      setSelectedRowId((cur) => (cur === item.itemId ? null : cur));
      if (ref) flashNotice(`Moved to ${ref}`);
      return ref;
    },
    [flashNotice, store],
  );

  const handleAddClock = useCallback(
    async (input: AddWaitingClockPayload) => {
      await store.createItem({
        custodyTier: store.activeEnclave,
        tlp: enclaveMetaFor(store.activeEnclave).defaultTlp,
        streamKind: 'waiting_clock',
        sourcePluginId: input.sourcePluginId,
        status: 'waiting_external',
        title: input.title,
        summaryPreview: input.summaryPreview,
        slaDueAt: input.slaDueAt,
        gatePayload: {
          ...input.gatePayload,
          startedAt: new Date().toISOString(),
        },
      });
      flashNotice(`Tracking "${input.title}"`);
    },
    [flashNotice, store],
  );

  const handleQuickCaptureSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = qcTitle.trim();
    if (!title || qcBusy) return;
    setQcBusy(true);
    try {
      const isUrl = /^https?:\/\//i.test(qcBody.trim()) || /^https?:\/\//i.test(title);
      await store.createCapture({
        title,
        body: qcBody.trim() || undefined,
        captureKind: isUrl ? 'clip' : 'text',
      });
      setQcTitle('');
      setQcBody('');
      setQuickCaptureOpen(false);
      flashNotice(`Captured "${title}"`);
    } finally {
      setQcBusy(false);
    }
  };

  const handleQuickFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setQcBusy(true);
    try {
      const { item, attachmentWarning } = await store.createFileCapture(file, qcTitle.trim() || undefined, qcBody.trim() || undefined);
      setQcTitle('');
      setQcBody('');
      setQuickCaptureOpen(false);
      setSelectedRowId(item.itemId);
      flashNotice(attachmentWarning ? `Captured "${item.title}" (${attachmentWarning})` : `Captured "${item.title}"`);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'File capture failed');
    } finally {
      setQcBusy(false);
    }
  };

  // --- Keyboard navigation (never intercepts Alt+1..6) ---

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && /^[1-6]$/.test(e.key)) return;

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setScopeMenuOpen((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        if (scopeMenuOpen) setScopeMenuOpen(false);
        else if (quickCaptureOpen) setQuickCaptureOpen(false);
        else if (selectedRowId) setSelectedRowId(null);
        return;
      }

      if (isEditableElement(e.target)) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (store.canUndo) {
          e.preventDefault();
          void store.undoLast();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      const sectionKeys: Record<string, InboxSectionId> = {
        '1': 'triage',
        '2': 'captures',
        '3': 'decisions',
        '4': 'outbound',
        '5': 'waiting',
        '6': 'history',
      };
      if (sectionKeys[e.key]) {
        e.preventDefault();
        setActiveSection(sectionKeys[e.key]);
        setSelectedRowId(null);
        setCheckedBoundaryIds(new Set());
        return;
      }

      if (e.key === 'c') {
        e.preventDefault();
        setQuickCaptureOpen(true);
        window.setTimeout(() => qcInputRef.current?.focus(), 0);
        return;
      }

      const activeList =
        activeSection === 'triage'
          ? filteredTriageRows
          : activeSection === 'decisions'
            ? filteredDecisionRows
            : [];

      if (activeList.length === 0) return;
      const curIdx = selectedRowId
        ? activeList.findIndex((r) => r.rowId === selectedRowId)
        : -1;

      if (e.key === 'j') {
        e.preventDefault();
        const next = activeList[(curIdx + 1) % activeList.length];
        if (next) setSelectedRowId(next.rowId);
        return;
      }
      if (e.key === 'k') {
        e.preventDefault();
        const prev = activeList[(curIdx - 1 + activeList.length) % activeList.length];
        if (prev) setSelectedRowId(prev.rowId);
        return;
      }

      if (!selectedRow || selectedRow.kind !== 'boundary') return;
      const item = selectedRow.item;

      if (e.key === 'e') {
        e.preventDefault();
        void store.archiveItem(item);
        setSelectedRowId(null);
        return;
      }
      if (
        e.key === 's' &&
        (item.streamKind === 'reviewer_gate' || item.streamKind === 'outbound_quarantine')
      ) {
        e.preventDefault();
        if (item.streamKind === 'outbound_quarantine' && !isOpsecAirlockGreen(item.opsecPreflight)) {
          flashNotice('Blocked by OPSEC pre-flight — resolve issues before releasing');
          return;
        }
        if (driftErrorByItemId[item.itemId]) return;
        void handleDecideGate({ item, verdict: 'approved_signed' });
        return;
      }
      if (e.key === 'R' && e.shiftKey) {
        e.preventDefault();
        setSteerOpenTrigger((n) => n + 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSection,
    driftErrorByItemId,
    filteredDecisionRows,
    filteredTriageRows,
    flashNotice,
    handleDecideGate,
    quickCaptureOpen,
    scopeMenuOpen,
    selectedRow,
    selectedRowId,
    store,
  ]);

  const checkedBoundaryItems = useMemo(
    () => activeBoundaryTriage.filter((i) => checkedBoundaryIds.has(i.itemId)),
    [activeBoundaryTriage, checkedBoundaryIds],
  );

  const openDetailDrawer = Boolean(selectedRow);

  const renderDrawerBody = () => {
    if (!selectedRow) return null;

    if (selectedRow.kind === 'system_decision') {
      return (
        <SystemDecisionDetail
          item={selectedRow.decision}
          onDecided={(text, conflict) => {
            systemDecisions.recordDecisionOutcome(text, conflict);
            flashNotice(text);
            if (!conflict) setSelectedRowId(null);
          }}
        />
      );
    }

    const item = selectedRow.item;
    if (item.streamKind === 'raw_capture') {
      return (
        <CaptureRoutePanel
          item={item}
          projects={store.para.projects}
          areas={store.para.areas}
          onRoute={handleRouteCapture}
          onUpdate={(id, patch) => store.updateItem(id, patch)}
          onSnooze={async (target, preset) => {
            await store.snoozeItem(target, preset);
            setSelectedRowId(null);
            flashNotice(`Snoozed "${target.title}"`);
          }}
          onArchive={async (target) => {
            await store.archiveItem(target);
            setSelectedRowId(null);
            flashNotice(`Archived "${target.title}"`);
          }}
          onOpenNote={viewProps.onOpenNote}
        />
      );
    }

    return (
      <ReviewerGateInspectorDeck
        item={item}
        driftError={driftErrorByItemId[item.itemId] ?? null}
        onDecide={handleDecideGate}
        onScrubMetadata={handleScrubOutboundItem}
        onRefreshItem={async () => {
          await store.refresh();
        }}
        onDismissDrift={(id) =>
          setDriftErrorByItemId((prev) => ({ ...prev, [id]: undefined }))
        }
        deciding={decidingItemId === item.itemId}
        scrubbing={scrubbingItemId === item.itemId}
        steerOpenTrigger={steerOpenTrigger}
      />
    );
  };

  // --- Mobile (< 768px) Companion ---
  if (phone) {
    return (
      <div
        data-testid="inbox-mobile-companion"
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface/40 px-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Inbox className="size-4 text-muted-foreground" />
            <span>Inbox</span>
            <span className="text-xs font-normal text-muted-foreground">
              {scopeLabelFor(store.scope)}
            </span>
          </div>
          <Button
            size="sm"
            variant={store.quietMode ? 'secondary' : 'ghost'}
            className="h-7 gap-1 px-2 text-xs"
            onClick={store.toggleQuietMode}
          >
            <BellOff className="size-3.5" />
            {store.quietMode ? 'Quiet' : 'Live'}
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {selectedRow ? (
            <div className="p-4 space-y-3">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setSelectedRowId(null)}
                className="h-7 px-2 text-xs text-muted-foreground"
              >
                ← Back
              </Button>
              {renderDrawerBody()}
            </div>
          ) : mobileTab === 'triage' ? (
            <div className="p-3">
              {filteredTriageRows.length === 0 ? (
                <CalmBoundaryZeroCard
                  scope={store.scope}
                  quietMode={store.quietMode}
                  quietBufferedCount={store.quietBufferedCount}
                  quietBufferedItems={store.quietBufferedItems}
                  expiringClocks={store.expiringClocks}
                  todaySignedReceiptsCount={store.todaySignedReceiptsCount}
                  ledgerStatus={store.ledgerStatus}
                  onBringToTriage={store.bringFromQuietDigest}
                  onOpenWorkMissions={() => viewProps.navigateView('workspaces')}
                />
              ) : (
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                  {filteredTriageRows.map((row) => (
                    <button
                      key={row.rowId}
                      type="button"
                      onClick={() => setSelectedRowId(row.rowId)}
                      className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">{row.title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{row.sourceLabel}</p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatRelativeTime(row.at)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : mobileTab === 'captures' ? (
            <CaptureRouterView
              items={captureItems}
              selectedItemId={selectedRowId}
              onSelectItem={setSelectedRowId}
              onCreateCapture={store.createCapture}
              onCreateFileCapture={store.createFileCapture}
              onRouteCapture={handleRouteCapture}
              onSnoozeItem={(item, preset) => store.snoozeItem(item, preset)}
              onArchiveItem={(item) => store.archiveItem(item)}
              onNotice={flashNotice}
            />
          ) : (
            <WaitingClocksView
              items={waitingItems}
              onAddClock={handleAddClock}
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
        </div>

        <nav
          aria-label="Mobile inbox navigation"
          className="grid shrink-0 grid-cols-3 border-t border-border bg-surface/60 text-xs"
        >
          {(
            [
              { id: 'triage', label: `Inbox (${sidebarCounts.triage})` },
              { id: 'captures', label: `Captures (${sidebarCounts.captures})` },
              { id: 'waiting', label: `Waiting (${sidebarCounts.waiting})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setMobileTab(t.id);
                setSelectedRowId(null);
              }}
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

  // --- Desktop Calm 2-Pane Shell + Contextual Detail Drawer ---

  return (
    <div
      data-testid="inbox-command-perspective"
      data-enclave={store.activeEnclave}
      data-scope={store.scope}
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      {/* Lean w-52 Sidebar */}
      <InboxHubSidebar
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setSelectedRowId(null);
          setCheckedBoundaryIds(new Set());
        }}
        counts={sidebarCounts}
      />

      {/* Main Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean h-12 Toolbar */}
        <header
          data-testid="inbox-command-toolbar"
          className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h1 className="shrink-0 text-sm font-semibold text-foreground">
              {sectionTitle(activeSection)}
            </h1>

            <div className="relative max-w-xs flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
              <Input
                ref={searchInputRef}
                aria-label="Search inbox"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search… (/)"
                className="h-7 bg-background pl-8 pr-7 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {actionNotice && (
              <span
                role="status"
                className="hidden items-center gap-1.5 text-xs text-muted-foreground xl:inline-flex"
              >
                <Check className="size-3.5 text-success" />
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
                Undo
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
              className="h-7 gap-1 px-2.5 text-xs"
              title="Quick Capture (c)"
            >
              <Plus className="size-3.5" />
              Capture
            </Button>

            {/* Scope / Enclave Switcher (strictly opaque counts for isolated airgap enclaves) */}
            <div className="relative">
              <button
                type="button"
                data-testid="inbox-enclave-pill"
                aria-expanded={scopeMenuOpen}
                onClick={() => setScopeMenuOpen((v) => !v)}
                title="Switch Scope / Enclave (Ctrl+Shift+E)"
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
                  isAirgapEnclave(store.scope)
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : 'border-border bg-background text-foreground hover:bg-muted/50',
                )}
              >
                {isAirgapEnclave(store.scope) ? (
                  <Lock className="size-3" />
                ) : (
                  <Layers className="size-3 text-muted-foreground" />
                )}
                <span>{scopeLabelFor(store.scope)}</span>
                {totalForeignPending > 0 && (
                  <span
                    data-testid="inbox-foreign-opaque-dot"
                    className="font-mono text-[11px] font-semibold text-warning"
                  >
                    •{totalForeignPending}
                  </span>
                )}
                <ChevronDown className="size-3 opacity-60" />
              </button>

              {scopeMenuOpen && (
                <div
                  data-testid="inbox-enclave-menu"
                  className="absolute right-0 z-30 mt-1.5 w-72 rounded-lg border border-border bg-background p-1.5 shadow-md"
                >
                  <button
                    type="button"
                    data-testid="enclave-option-workspace"
                    onClick={() => {
                      store.setScope('workspace');
                      setSelectedRowId(null);
                      setCheckedBoundaryIds(new Set());
                      setScopeMenuOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors',
                      store.scope === 'workspace' ? 'bg-primary/10 text-foreground' : 'hover:bg-muted',
                    )}
                  >
                    <div>
                      <div className="font-medium">Workspace (Default)</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        Personal, Engineering, and live system decisions. Airgap stays isolated.
                      </div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-border" />

                  {ENCLAVE_LIST.map((enc) => {
                    const active = store.scope === enc.id;
                    const opaque = store.opaqueForeignCounts.find(
                      (c) => c.custodyTier === enc.id,
                    );
                    return (
                      <button
                        key={enc.id}
                        type="button"
                        data-testid={`enclave-option-${enc.id}`}
                        onClick={() => {
                          store.setScope(enc.id as InboxScope);
                          setSelectedRowId(null);
                          setCheckedBoundaryIds(new Set());
                          setScopeMenuOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors',
                          active ? 'bg-primary/10 text-foreground' : 'hover:bg-muted',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium">
                            {enc.airgapped && <Lock className="size-3 text-destructive" />}
                            <span>{enc.label}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {enc.description}
                          </div>
                        </div>
                        {!active &&
                          opaque &&
                          (opaque.pendingGatesCount > 0 || opaque.urgentSlaCount > 0) && (
                            <span className="shrink-0 font-mono text-[11px] font-medium text-warning">
                              {opaque.pendingGatesCount}g · {opaque.urgentSlaCount}u
                            </span>
                          )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quiet Mode Toggle */}
            <button
              type="button"
              data-testid="inbox-quiet-toggle"
              aria-pressed={store.quietMode}
              onClick={store.toggleQuietMode}
              title="Buffer low-priority items into Quiet Digest"
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
                store.quietMode
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <BellOff className="size-3" />
              <span>Quiet</span>
              {store.quietBufferedCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums">
                  {store.quietBufferedCount}
                </span>
              )}
            </button>

            {/* Keyboard shortcuts help popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Keyboard shortcuts"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                >
                  <Keyboard className="size-3.5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-3 text-xs">
                <div className="mb-2 font-medium text-foreground">Shortcuts</div>
                <dl className="space-y-1.5 text-muted-foreground">
                  {[
                    ['1 – 6', 'Switch view'],
                    ['j / k', 'Next / previous item'],
                    ['/', 'Search'],
                    ['c', 'Quick capture'],
                    ['e', 'Archive selected'],
                    ['s', 'Sign & release gate'],
                    ['Esc', 'Close drawer'],
                    ['Ctrl+Z', 'Undo'],
                  ].map(([k, desc]) => (
                    <div key={k} className="flex items-center justify-between gap-2">
                      <span>{desc}</span>
                      <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                        {k}
                      </kbd>
                    </div>
                  ))}
                </dl>
              </PopoverContent>
            </Popover>
          </div>
        </header>

        {/* Inline Quick Capture Bar */}
        {quickCaptureOpen && (
          <form
            data-testid="inline-quick-capture-bar"
            onSubmit={(e) => void handleQuickCaptureSubmit(e)}
            className="shrink-0 border-b border-border bg-surface/60 px-4 py-2.5"
          >
            <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2">
              <Input
                ref={qcInputRef}
                aria-label="Quick capture title"
                value={qcTitle}
                onChange={(e) => setQcTitle(e.target.value)}
                placeholder="Quick capture… (supports [[wikilinks]], ~30m, 2026-12-31)"
                className="h-8 min-w-56 flex-1 bg-background text-xs"
              />
              <Input
                aria-label="Quick capture details"
                value={qcBody}
                onChange={(e) => setQcBody(e.target.value)}
                placeholder="Optional note or URL…"
                className="h-8 w-52 bg-background text-xs"
              />
              <label
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'h-8 cursor-pointer gap-1 px-2 text-xs',
                )}
              >
                <FileUp className="size-3.5" />
                File
                <input
                  type="file"
                  className="sr-only"
                  onChange={(e) => {
                    void handleQuickFileUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={!qcTitle.trim() || qcBusy}>
                Add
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
          </form>
        )}

        {/* Main Content + Contextual Right Drawer */}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            {activeSection === 'triage' && (
              <div className="mx-auto w-full max-w-4xl space-y-4 p-5">
                {/* Inline Filter & Sort Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                  <div
                    role="tablist"
                    aria-label="Filter inbox"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {(
                      [
                        { id: 'all', label: `All (${allUnifiedRows.length})` },
                        { id: 'decisions', label: `Decisions (${sidebarCounts.decisions})` },
                        { id: 'captures', label: `Captures (${sidebarCounts.captures})` },
                        { id: 'outbound', label: `Outbound (${sidebarCounts.outbound})` },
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
                          'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          triageFilter === chip.id
                            ? 'bg-primary/10 text-foreground'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Sort inbox"
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value as TriageSortOrder)}
                      className="h-7 rounded-md border border-border bg-background px-2 text-xs text-muted-foreground"
                    >
                      <option value="priority">Priority</option>
                      <option value="newest">Newest</option>
                      <option value="due_soon">Due soon</option>
                    </select>
                  </div>
                </div>

                {/* Bulk bar */}
                {checkedBoundaryItems.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-xs">
                    <span className="font-medium text-foreground">
                      {checkedBoundaryItems.length} selected
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          void store.batchSnooze(checkedBoundaryItems, 'after_focus');
                          setCheckedBoundaryIds(new Set());
                        }}
                      >
                        Snooze
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          void store.batchArchive(checkedBoundaryItems);
                          setCheckedBoundaryIds(new Set());
                        }}
                      >
                        Archive ({checkedBoundaryItems.length})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setCheckedBoundaryIds(new Set())}
                      >
                        Clear
                      </Button>
                    </div>
                  </div>
                )}

                {/* Unified Stream */}
                <div data-testid="unified-triage-stream">
                  {filteredTriageRows.length === 0 ? (
                    searchQuery || triageFilter !== 'all' ? (
                      <div className="rounded-lg border border-dashed border-border py-12 text-center">
                        <p className="text-sm font-medium text-foreground">No matching items</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Adjust your search or filter to see other items.
                        </p>
                      </div>
                    ) : (
                      <CalmBoundaryZeroCard
                        scope={store.scope}
                        quietMode={store.quietMode}
                        quietBufferedCount={store.quietBufferedCount}
                        quietBufferedItems={store.quietBufferedItems}
                        expiringClocks={store.expiringClocks}
                        todaySignedReceiptsCount={store.todaySignedReceiptsCount}
                        ledgerStatus={store.ledgerStatus}
                        onBringToTriage={store.bringFromQuietDigest}
                        onOpenWorkMissions={() => viewProps.navigateView('workspaces')}
                        onOpenWaitingClocks={() => setActiveSection('waiting')}
                        onOpenLedger={() => {
                          setHistoryInitialTab('ledger');
                          setActiveSection('history');
                        }}
                      />
                    )
                  ) : (
                    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                      {filteredTriageRows.map((row) => (
                        <InboxListRow
                          key={row.rowId}
                          row={row}
                          selected={selectedRowId === row.rowId}
                          checked={row.kind === 'boundary' && checkedBoundaryIds.has(row.item.itemId)}
                          onSelect={() => setSelectedRowId(row.rowId)}
                          onToggleCheck={
                            row.kind === 'boundary'
                              ? () =>
                                  setCheckedBoundaryIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(row.item.itemId)) next.delete(row.item.itemId);
                                    else next.add(row.item.itemId);
                                    return next;
                                  })
                              : undefined
                          }
                          onQuickTask={
                            row.kind === 'boundary' && row.item.streamKind === 'raw_capture'
                              ? () => void handleRouteCapture(row.item, 'task')
                              : undefined
                          }
                          onQuickNote={
                            row.kind === 'boundary' && row.item.streamKind === 'raw_capture'
                              ? () => void handleRouteCapture(row.item, 'note')
                              : undefined
                          }
                          onQuickSnooze={
                            row.kind === 'boundary'
                              ? () => {
                                  void store.snoozeItem(row.item, 'after_focus');
                                  if (selectedRowId === row.rowId) setSelectedRowId(null);
                                }
                              : undefined
                          }
                          onQuickArchive={
                            row.kind === 'boundary'
                              ? () => {
                                  void store.archiveItem(row.item);
                                  if (selectedRowId === row.rowId) setSelectedRowId(null);
                                }
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeSection === 'captures' && (
              <CaptureRouterView
                items={captureItems}
                selectedItemId={selectedRowId}
                searchQuery={searchQuery}
                onSelectItem={setSelectedRowId}
                onCreateCapture={store.createCapture}
                onCreateFileCapture={store.createFileCapture}
                onRouteCapture={handleRouteCapture}
                onSnoozeItem={(item, preset) => store.snoozeItem(item, preset)}
                onArchiveItem={(item) => store.archiveItem(item)}
                onBatchRoute={store.batchRoute}
                onBatchSnooze={store.batchSnooze}
                onBatchArchive={store.batchArchive}
                onNotice={flashNotice}
              />
            )}

            {activeSection === 'decisions' && (
              <div data-testid="decisions-view" className="mx-auto w-full max-w-4xl space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                  <div role="tablist" aria-label="Filter decisions" className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'all', label: `All (${sidebarCounts.decisions})` },
                        { id: 'system', label: 'System cards' },
                        { id: 'agent', label: 'Agent proposals' },
                        { id: 'gates', label: 'Boundary gates' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={decisionSourceFilter === tab.id}
                        onClick={() => setDecisionSourceFilter(tab.id)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          decisionSourceFilter === tab.id
                            ? 'bg-primary/10 text-foreground'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      systemDecisions.refresh();
                      void store.refresh();
                    }}
                    className="h-7 gap-1.5 text-xs text-muted-foreground"
                  >
                    <RefreshCw className={cn('size-3.5', (systemDecisions.loading || store.loading) && 'animate-spin')} />
                    Refresh
                  </Button>
                </div>

                {systemDecisions.notices.map((notice) => (
                  <p key={notice} role="status" className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-muted-foreground">
                    {notice}
                  </p>
                ))}

                {filteredDecisionRows.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border py-12 text-center">
                    <ShieldCheck className="mx-auto size-5 text-muted-foreground" />
                    <p className="mt-2 text-sm font-medium text-foreground">No pending decisions</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Reviewer cards, agent proposals, Praxis approvals, and governance gates appear here.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                    {filteredDecisionRows.map((row) => (
                      <InboxListRow
                        key={row.rowId}
                        row={row}
                        selected={selectedRowId === row.rowId}
                        checked={false}
                        onSelect={() => setSelectedRowId(row.rowId)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSection === 'outbound' && (
              <OutboundAirlockView
                activeEnclave={store.activeEnclave}
                items={outboundItems}
                selectedItemId={selectedRowId}
                searchQuery={searchQuery}
                onSelectItem={setSelectedRowId}
                bloomTokens={store.bloomTokens}
                onAddBloomToken={store.addBloomToken}
                onRemoveBloomToken={store.removeBloomToken}
                onStageOutbound={handleStageOutboundDraft}
                stagingOutbound={stagingOutbound}
              />
            )}

            {activeSection === 'waiting' && (
              <WaitingClocksView
                items={waitingItems}
                searchQuery={searchQuery}
                onAddClock={handleAddClock}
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

            {activeSection === 'history' && (
              <HistoryLedgerView
                activeEnclave={store.activeEnclave}
                completedItems={store.completedItems}
                recentDecisions={systemDecisions.recentDecisions}
                verification={store.ledgerVerifyResult}
                searchQuery={searchQuery}
                initialTab={historyInitialTab}
                onRestoreItem={async (item) => {
                  await store.restoreItem(item);
                  flashNotice(`Restored "${item.title}" to Inbox`);
                }}
                onReverifyLedger={async () => {
                  await store.refreshLedger();
                }}
              />
            )}
          </div>

          {/* Contextual Detail Drawer (opens only when an item is selected) */}
          {openDetailDrawer && selectedRow && (
            <aside
              data-testid="inbox-detail-drawer"
              aria-label="Item details"
              className="flex w-[28rem] shrink-0 flex-col border-l border-border bg-background xl:w-[32rem]"
            >
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
                <span className="truncate text-xs font-medium text-muted-foreground">
                  {selectedRow.sourceLabel}
                </span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  data-testid="close-detail-drawer-btn"
                  aria-label="Close detail panel"
                  onClick={() => setSelectedRowId(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">{renderDrawerBody()}</div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

function InboxListRow({
  row,
  selected,
  checked,
  onSelect,
  onToggleCheck,
  onQuickTask,
  onQuickNote,
  onQuickSnooze,
  onQuickArchive,
}: {
  row: UnifiedRow;
  selected: boolean;
  checked: boolean;
  onSelect: () => void;
  onToggleCheck?: () => void;
  onQuickTask?: () => void;
  onQuickNote?: () => void;
  onQuickSnooze?: () => void;
  onQuickArchive?: () => void;
}) {
  const isBoundary = row.kind === 'boundary';
  const opsecBlocked =
    isBoundary &&
    row.item.streamKind === 'outbound_quarantine' &&
    !isOpsecAirlockGreen(row.item.opsecPreflight);

  const showTlp = isBoundary && row.item.tlp !== 'TLP:CLEAR';

  const Icon =
    row.kind === 'system_decision'
      ? row.decision.sourceKind === 'agent_proposal'
        ? Bot
        : ShieldCheck
      : row.item.streamKind === 'outbound_quarantine'
        ? opsecBlocked
          ? ShieldAlert
          : Send
        : row.item.streamKind === 'reviewer_gate'
          ? ShieldCheck
          : row.item.extractedEntities.captureKind === 'voice'
            ? Mic
            : row.item.extractedEntities.captureKind === 'clip'
              ? Link2
              : row.item.extractedEntities.fileName
                ? Paperclip
                : FileText;

  const hasQuickActions = Boolean(onQuickTask || onQuickNote || onQuickSnooze || onQuickArchive);

  return (
    <div
      data-testid={`triage-row-${row.rowId}`}
      onClick={onSelect}
      className={cn(
        'group flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm transition-colors',
        selected ? 'bg-primary/10' : 'hover:bg-muted/40',
      )}
    >
      {onToggleCheck ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'flex items-center transition-opacity',
            checked ? 'opacity-100' : 'opacity-35 group-hover:opacity-100',
          )}
        >
          <Checkbox checked={checked} aria-label={`Select ${row.title}`} onCheckedChange={onToggleCheck} />
        </div>
      ) : (
        <div className="w-4 shrink-0" />
      )}

      <Icon
        className={cn(
          'size-4 shrink-0',
          opsecBlocked
            ? 'text-destructive'
            : row.category === 'decisions'
              ? 'text-primary'
              : 'text-muted-foreground',
        )}
        aria-hidden="true"
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">{row.title}</span>
          {isBoundary && row.item.praxisBlockerCount > 0 && (
            <span className="shrink-0 text-[11px] font-medium text-warning">
              Unblocks {row.item.praxisBlockerCount}
            </span>
          )}
          {opsecBlocked && (
            <span className="shrink-0 text-[11px] font-medium text-destructive">
              OPSEC blocked
            </span>
          )}
        </div>
        {row.summary && (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{row.summary}</p>
        )}
      </div>

      {/* Hover quick actions */}
      {hasQuickActions && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="hidden shrink-0 items-center gap-1 group-hover:flex"
        >
          {onQuickTask && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              title="Move to Task"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onQuickTask}
            >
              <CheckSquare className="size-3.5" />
              Task
            </Button>
          )}
          {onQuickNote && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              title="Save as Note"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onQuickNote}
            >
              <BookOpen className="size-3.5" />
              Note
            </Button>
          )}
          {onQuickSnooze && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              title="Snooze"
              aria-label={`Snooze ${row.title}`}
              onClick={onQuickSnooze}
            >
              <Clock className="size-3.5 text-muted-foreground" />
            </Button>
          )}
          {onQuickArchive && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              title="Archive"
              aria-label={`Archive ${row.title}`}
              onClick={onQuickArchive}
            >
              <Archive className="size-3.5 text-muted-foreground" />
            </Button>
          )}
        </div>
      )}

      {/* Right metadata (hides on hover if quick actions exist so row stays uncluttered) */}
      <div
        className={cn(
          'flex shrink-0 items-center gap-2.5 text-xs',
          hasQuickActions && 'group-hover:hidden',
        )}
      >
        <span className="hidden text-muted-foreground md:inline">{row.sourceLabel}</span>
        {showTlp && isBoundary && (
          <span
            className={cn(
              'font-mono text-[11px]',
              row.item.tlp === 'TLP:RED' ? 'text-destructive' : 'text-warning',
            )}
          >
            {row.item.tlp}
          </span>
        )}
        <span className="w-14 text-right tabular-nums text-muted-foreground">
          {formatRelativeTime(row.at)}
        </span>
      </div>
    </div>
  );
}
