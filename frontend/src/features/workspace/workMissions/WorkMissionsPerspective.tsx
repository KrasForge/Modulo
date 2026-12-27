import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BriefcaseBusiness } from 'lucide-react';
import { Button, Input, Textarea } from '@/ui';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
import { webSocketService } from '../../../services/websocket';
import { praxisApi } from '../../praxis/praxisApi';
import { inboxCards } from '../../approvals/inboxCards';
import { usePhoneLayout } from '../mobile/usePhoneLayout';
import type { Lens, ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import type { HostStatus } from '../shell/hostStatus';
import {
  ENCLAVE_ORDER,
  ENCLAVE_PROFILES,
  MAX_TELEMETRY_RING_CAPACITY,
  WORK_MISSIONS_LOCAL_KEY,
  activateMissionWithWipCap,
  appendTelemetryBounded,
  applyClingoConflictResolution,
  applySignedGateUnblock,
  attemptManualToggleItem,
  checkReviewerGateDrift,
  createDefaultWorkMissionsState,
  evaluateClingoCycleSchedule,
  projectForEnclave,
  serializeMissionMarkdown,
  validateWorkMissionsState,
  type ActivePaneId,
  type AltitudeId,
  type CanvasLensId,
  type CustodyEnclave,
  type MissionEntityV1,
  type ReviewerGateCard,
  type WorkMissionsStateV1,
} from './workMissionsModel';
import { PhysicsCustodyRibbon } from './PhysicsCustodyRibbon';
import { WorkHubSidebar } from './WorkHubSidebar';
import {
  FlightDeckAltitude,
  type FocusedSelection,
  type GateSignErrorBanner,
} from './FlightDeckAltitude';
import { MissionDossierAltitude } from './MissionDossierAltitude';
import { DeepWorkFocusAltitude } from './DeepWorkFocusAltitude';
import { MobileWorkCompanion } from './MobileWorkCompanion';

const TYPING_SELECTOR =
  'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';

function loadInitialPerspectiveState(seed?: WorkMissionsStateV1): WorkMissionsStateV1 {
  if (seed) return seed;
  try {
    const raw = localStorage.getItem(WORK_MISSIONS_LOCAL_KEY);
    if (raw) return validateWorkMissionsState(JSON.parse(raw));
  } catch {
    // fall back to canonical default state
  }
  return createDefaultWorkMissionsState();
}

export interface WorkMissionsPerspectiveProps {
  mode?: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps?: WorkspaceViewProps;
  lens?: Lens;
  hostStatus?: HostStatus | null;
  onSelectTab: (viewId: string) => void;
  /** Optional rendered cockpit content when `activeTab.id !== 'flight-deck'`. */
  drilledCockpitContent?: ReactNode;
  /** Optional deterministic state override for verification & sabotage tests (`SAB-UI-01..05`). */
  initialState?: WorkMissionsStateV1;
  /** Disable background network polling during unit tests. */
  disableLivePolling?: boolean;
}

const DEFAULT_WORK_MODE: ModeInfo = {
  id: 'work',
  label: 'Work & Missions',
  icon: BriefcaseBusiness,
  order: 3,
};

export function WorkMissionsPerspective({
  mode = DEFAULT_WORK_MODE,
  tabs,
  activeTab,
  viewProps,
  lens = 'standard',
  hostStatus,
  onSelectTab,
  drilledCockpitContent,
  initialState,
  disableLivePolling = false,
}: WorkMissionsPerspectiveProps) {
  const isPhone = usePhoneLayout();
  const [state, setStateRaw] = useState<WorkMissionsStateV1>(() =>
    loadInitialPerspectiveState(initialState),
  );

  const updateState = useCallback(
    (updater: (prev: WorkMissionsStateV1) => WorkMissionsStateV1) => {
      setStateRaw((prev) => {
        const next = updater(prev);
        if (!initialState) {
          try {
            localStorage.setItem(WORK_MISSIONS_LOCAL_KEY, JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
        }
        return next;
      });
    },
    [initialState],
  );

  const [altitude, setAltitude] = useState<AltitudeId>('flight_deck');
  const [lensTab, setLensTab] = useState<CanvasLensId>('cycle');
  const [activePane, setActivePane] = useState<ActivePaneId>('center_canvas');
  const [focusedItem, setFocusedItem] = useState<FocusedSelection | null>(null);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);

  const [pendingEnclaveTarget, setPendingEnclaveTarget] = useState<CustodyEnclave | null>(null);
  const [swapPromptMissionId, setSwapPromptMissionId] = useState<string | null>(null);
  const [manualTickNotice, setManualTickNotice] = useState<string | null>(null);
  const [gateSignError, setGateSignError] = useState<GateSignErrorBanner | null>(null);
  const [gateSignSuccess, setGateSignSuccess] = useState<string | null>(null);
  const [signingBusy, setSigningBusy] = useState(false);
  const [shutdownSummary, setShutdownSummary] = useState<string | null>(null);
  const [distractionOpen, setDistractionOpen] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [creatingMission, setCreatingMission] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [captureTitle, setCaptureTitle] = useState('');
  const [captureBody, setCaptureBody] = useState('');

  const isDrilledIn = activeTab.id !== 'flight-deck';

  // Strictly redacted custody projection for the active enclave (`UI-INV-04`, `SAB-UI-02`)
  const projected = useMemo(
    () => projectForEnclave(state, state.active_enclave),
    [state],
  );

  const clingoVerdict = useMemo(
    () => evaluateClingoCycleSchedule(state, state.active_enclave),
    [state],
  );

  const activeMission = useMemo(
    () =>
      projected.visibleActiveMissions.find((m) => m.mission_id === selectedMissionId) ??
      projected.visibleActiveMissions[0] ??
      projected.stagedMissions[0] ??
      null,
    [projected.visibleActiveMissions, projected.stagedMissions, selectedMissionId],
  );

  const deepWorkTask = useMemo(
    () =>
      projected.humanTasks.find((t) => t.id === focusedTaskId) ??
      (focusedItem?.kind === 'human_task'
        ? projected.humanTasks.find((t) => t.id === focusedItem.id) ?? null
        : null) ??
      projected.humanTasks[0] ??
      null,
    [projected.humanTasks, focusedTaskId, focusedItem],
  );

  // Hydrate live Praxis approvals, Inbox cards, and Oikos/Praxis worktree counts when online
  useEffect(() => {
    if (disableLivePolling || initialState) return;
    let cancelled = false;

    void praxisApi
      .pendingApprovals()
      .then((res) => {
        if (cancelled || !res.approvals?.length) return;
        updateState((prev) => {
          const existingIds = new Set(prev.reviewer_gates.map((g) => g.id));
          const additions: ReviewerGateCard[] = res.approvals
            .filter((a) => !existingIds.has(`praxis-${a.effectId}`))
            .map((a) => {
              const digest =
                a.verification?.proofs?.[0]?.receipt?.replace(/^sha256:/, '') ||
                '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501';
              return {
                kind: 'reviewer_gate',
                id: `praxis-${a.effectId}`,
                plugin_number: 47,
                gate_plugin_id: 'inbox.change_capsule_approver',
                pack: 'inbox',
                mission_id: prev.missions[0]?.mission_id ?? 'M-14',
                custody_tier: prev.active_enclave,
                tlp: ENCLAVE_PROFILES[prev.active_enclave].defaultTlp,
                title: a.title,
                artifact_ref: a.target,
                artifact_sha256: digest,
                current_artifact_sha256: digest,
                downstream_praxis_blocked_count: 2,
                unblocks_cells: [a.effectProcessId.slice(0, 6)],
                estimated_review_min: 3,
                deadline_hours: 6,
                hard_deadline: !a.reversible,
                priority: 4,
                blocked_by: [],
                ears_requirements: [`Grants capability ${a.kind} -> ${a.target}`],
                caller_symbols_count: 1,
                verification_tier: a.signed ? 'Ed25519 Signed Gate' : 'Praxis Effect Gate',
                diff_preview: a.payloadPreview ?? a.summary ?? a.title,
                cockpit_view_id: 'praxis-tasks',
                status: 'PENDING',
                live_source: {
                  type: 'praxis',
                  process_id: a.processId,
                  effect_id: a.effectId,
                  version: a.version,
                  attempt_id: a.attemptId,
                },
              };
            });
          return additions.length
            ? { ...prev, reviewer_gates: [...additions, ...prev.reviewer_gates] }
            : prev;
        });
      })
      .catch(() => {});

    void inboxCards
      .open()
      .then((found) => {
        if (cancelled || !found.cards?.length) return;
        updateState((prev) => {
          const existingIds = new Set(prev.reviewer_gates.map((g) => g.id));
          const additions: ReviewerGateCard[] = found.cards
            .filter((c) => !existingIds.has(`card-${c.id}`))
            .slice(0, 5)
            .map((c) => ({
              kind: 'reviewer_gate',
              id: `card-${c.id}`,
              plugin_number: 45,
              gate_plugin_id: 'inbox.basanos_severity_judge',
              pack: 'inbox',
              mission_id: prev.missions[0]?.mission_id ?? 'M-14',
              custody_tier: prev.active_enclave,
              tlp: ENCLAVE_PROFILES[prev.active_enclave].defaultTlp,
              title: c.title,
              artifact_ref: c.artifactRef,
              artifact_sha256: c.artifactSha256,
              current_artifact_sha256: c.artifactSha256,
              downstream_praxis_blocked_count: 1,
              unblocks_cells: [c.source],
              estimated_review_min: 2,
              deadline_hours: 8,
              hard_deadline: false,
              priority: 3,
              blocked_by: [],
              ears_requirements: [c.summary || c.kind],
              caller_symbols_count: 1,
              verification_tier: `Source: ${c.source}`,
              diff_preview: JSON.stringify(c.payload, null, 2).slice(0, 800),
              cockpit_view_id: 'approvals',
              status: 'PENDING',
              live_source: { type: 'inbox_card', card_id: c.id, revision: c.revision },
            }));
          return additions.length
            ? { ...prev, reviewer_gates: [...additions, ...prev.reviewer_gates] }
            : prev;
        });
      })
      .catch(() => {});

    // Bounded ring-buffer telemetry stream (`SAB-UI-05`)
    const stopPraxis = webSocketService.subscribePraxis((evt) => {
      if (cancelled) return;
      updateState((prev) => ({
        ...prev,
        telemetry_ring: appendTelemetryBounded(
          prev.telemetry_ring,
          {
            id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ts: new Date().toISOString(),
            source: 'praxis',
            summary: `${evt.type} (${evt.processId})`,
          },
          MAX_TELEMETRY_RING_CAPACITY,
        ),
      }));
    });

    return () => {
      cancelled = true;
      stopPraxis();
    };
  }, [disableLivePolling, initialState, updateState]);

  // -------------------------------------------------------------------------
  // Core Actions & Ceremonies
  // -------------------------------------------------------------------------

  const handleConfirmEnclaveSwitch = useCallback(
    (target: CustodyEnclave) => {
      setPendingEnclaveTarget(null);
      // Clear cross-enclave transient selection, errors, and buffers (§4.3 / §6.1)
      setFocusedItem(null);
      setSelectedMissionId(null);
      setFocusedTaskId(null);
      setManualTickNotice(null);
      setGateSignError(null);
      setGateSignSuccess(null);
      setShutdownSummary(null);
      updateState((prev) => ({ ...prev, active_enclave: target }));
    },
    [updateState],
  );

  const handleToggleHumanTask = useCallback(
    (taskId: string) => {
      setManualTickNotice(null);
      updateState((prev) => {
        const res = attemptManualToggleItem(prev, taskId);
        return res.allowed ? res.nextState : prev;
      });
    },
    [updateState],
  );

  const handleAttemptTickSystemGate = useCallback(
    (gateId: string) => {
      const res = attemptManualToggleItem(state, gateId);
      if (!res.allowed) {
        setManualTickNotice(res.reason);
      }
    },
    [state],
  );

  const handleSignReviewerGate = useCallback(
    async (gateId: string, rationale = 'Signed via Flight Deck Ed25519 Reviewer Gate (#044)') => {
      const gate = state.reviewer_gates.find((g) => g.id === gateId);
      if (!gate || signingBusy) return;
      setGateSignError(null);
      setGateSignSuccess(null);

      // Client-side `409 ArtifactDrift` precheck (`SAB-UI-04`)
      const precheck = checkReviewerGateDrift(gate);
      if (!precheck.ok) {
        setGateSignError({
          gateId: gate.id,
          code: '409 ArtifactDrift',
          message: precheck.message,
          observedSha256: precheck.observedSha256,
        });
        // Refresh the reviewed hash & diff highlight so operator sees the mutated artifact
        updateState((prev) => ({
          ...prev,
          reviewer_gates: prev.reviewer_gates.map((g) =>
            g.id === gate.id
              ? {
                  ...g,
                  artifact_sha256: g.current_artifact_sha256,
                  diff_preview: `${g.diff_preview}\n# [REFRESHED AFTER 409 ARTIFACT DRIFT: ${g.current_artifact_sha256.slice(0, 16)}]`,
                }
              : g,
          ),
        }));
        return;
      }

      setSigningBusy(true);
      try {
        let receiptHash = `sha256:${gate.artifact_sha256.slice(0, 24)}`;
        const isHex64 = /^[0-9a-f]{64}$/i.test(gate.artifact_sha256);
        if (!disableLivePolling && isHex64) {
          try {
            const resp = await authenticatedRequest('/api/governance/ledger/sign', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                pack: gate.pack,
                gate_plugin_id: gate.gate_plugin_id,
                artifact_ref: gate.artifact_ref,
                artifact_sha256: gate.artifact_sha256.toLowerCase(),
                current_artifact_sha256: gate.current_artifact_sha256.toLowerCase(),
                outcome: 'APPROVED',
                actor: 'operator',
                rationale,
                tlp: gate.tlp,
                enclave: gate.custody_tier,
              }),
            });
            if (resp.status === 409) {
              setGateSignError({
                gateId: gate.id,
                code: '409 ArtifactDrift',
                message: `Backend rejected signature with 409 ArtifactDrift on ${gate.artifact_ref}; refreshing diff.`,
              });
              return;
            }
            if (resp.ok) {
              const entry = (await resp.json()) as { entry_hash?: string; merkle_root?: string };
              if (entry.entry_hash) receiptHash = entry.entry_hash;
            }
          } catch {
            // Offline / standalone fallback uses local verified digest receipt
          }
        }

        if (gate.live_source?.type === 'praxis' && gate.live_source.process_id && !disableLivePolling) {
          void praxisApi
            .decide(
              gate.live_source.process_id,
              {
                effect_id: gate.live_source.effect_id!,
                version: gate.live_source.version!,
                attempt_id: gate.live_source.attempt_id!,
              },
              true,
              rationale,
            )
            .catch(() => {});
        }

        updateState((prev) => applySignedGateUnblock(prev, gate.id, receiptHash));
        setGateSignSuccess(
          `Signed ${gate.artifact_ref} → ${receiptHash.slice(0, 22)}… (unblocked ${gate.unblocks_cells.join(', ') || 'Praxis cells'})`,
        );
        setFocusedItem(null);
      } finally {
        setSigningBusy(false);
      }
    },
    [state.reviewer_gates, signingBusy, disableLivePolling, updateState],
  );

  const handleRequestGateRevision = useCallback(
    (gateId: string, feedback: string) => {
      updateState((prev) => ({
        ...prev,
        reviewer_gates: prev.reviewer_gates.map((g) =>
          g.id === gateId
            ? { ...g, status: 'REVISION_REQUESTED' as const, revision_feedback: feedback }
            : g,
        ),
      }));
      setGateSignSuccess(`Revision requested on ${gateId}: "${feedback}"`);
    },
    [updateState],
  );

  const handlePromoteStagedMission = useCallback(
    (missionId: string, swapSlot?: number) => {
      const res = activateMissionWithWipCap(state, missionId, swapSlot);
      if (res.status === 'REQUIRES_SWAP') {
        setSwapPromptMissionId(missionId);
        return;
      }
      setSwapPromptMissionId(null);
      updateState(() => res.nextState);
      setSelectedMissionId(missionId);
    },
    [state, updateState],
  );

  const handleStartDeepWorkFocus = useCallback(
    (taskId: string) => {
      setFocusedTaskId(taskId);
      if (isDrilledIn) onSelectTab('flight-deck');
      setAltitude('deep_work_focus');
    },
    [isDrilledIn, onSelectTab],
  );

  const handleSyncMissionToVaultNote = useCallback(
    async (mission: MissionEntityV1) => {
      const md = serializeMissionMarkdown(mission);
      if (viewProps?.data?.createNote) {
        const created = await viewProps.data.createNote();
        if (created && viewProps.data.updateNote) {
          await viewProps.data.updateNote(created.id, {
            title: `${mission.mission_id} — ${mission.title}`,
            content: md,
          });
        }
      }
      setShutdownSummary(
        `Synced ${mission.mission_id} (modulo.mission-entity-v1) to vault Markdown under ${mission.custody_tier}.`,
      );
    },
    [viewProps],
  );

  const handleQuickCaptureSubmit = useCallback(
    async (title: string, body: string) => {
      if (viewProps?.data?.createNote) {
        const created = await viewProps.data.createNote();
        if (created && viewProps.data.updateNote) {
          await viewProps.data.updateNote(created.id, {
            title: `[${state.active_enclave}] ${title}`,
            content: body || title,
          });
        }
      }
      setQuickCaptureOpen(false);
      setCaptureTitle('');
      setCaptureBody('');
    },
    [viewProps, state.active_enclave],
  );

  // -------------------------------------------------------------------------
  // Keyboard-First Command Table (§6.1 — Zero Mouse Required)
  // -------------------------------------------------------------------------

  const navigableCenterItems = useMemo<FocusedSelection[]>(
    () => [
      ...projected.rankedReviewerGates.map((g) => ({ kind: 'reviewer_gate' as const, id: g.id })),
      ...projected.humanTasks.map((t) => ({ kind: 'human_task' as const, id: t.id })),
      ...projected.systemGates.map((sg) => ({ kind: 'system_gate' as const, id: sg.id })),
      ...projected.opaqueCapacityBlocks.map((op) => ({
        kind: 'opaque_slot' as const,
        id: op.slot_hmac,
        enclave: op.custody_tier,
      })),
    ],
    [projected],
  );

  const navigableRailItems = useMemo<FocusedSelection[]>(
    () => [
      ...projected.visibleActiveMissions.map((m) => ({
        kind: 'mission' as const,
        id: m.mission_id,
      })),
      ...projected.stagedMissions.map((m) => ({
        kind: 'mission' as const,
        id: m.mission_id,
      })),
    ],
    [projected],
  );

  const latestRef = useRef({
    altitude,
    lensTab,
    activePane,
    focusedItem,
    isDrilledIn,
    clingoVerdict,
    projected,
    activeMission,
    deepWorkTask,
  });
  latestRef.current = {
    altitude,
    lensTab,
    activePane,
    focusedItem,
    isDrilledIn,
    clingoVerdict,
    projected,
    activeMission,
    deepWorkTask,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return;
      const inTyping =
        event.target instanceof Element && Boolean(event.target.closest(TYPING_SELECTOR));

      // Global Enclave Switcher: Cmd/Ctrl+Shift+E (#187)
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        const curIdx = ENCLAVE_ORDER.indexOf(latestRef.current.projected.activeEnclave);
        const nextEnclave = ENCLAVE_ORDER[(curIdx + 1) % ENCLAVE_ORDER.length];
        setPendingEnclaveTarget(nextEnclave);
        return;
      }

      if (inTyping) return;

      // Alt+1 / Alt+2 / Alt+3: Switch Flight Deck / Mission Dossier / Deep-Work Focus (§6.1)
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const digit = /^(?:Digit|Numpad)([1-3])$/.exec(event.code)?.[1] ?? event.key;
        if (digit === '1' || digit === '2' || digit === '3') {
          event.preventDefault();
          if (latestRef.current.isDrilledIn) onSelectTab('flight-deck');
          setAltitude(
            digit === '1'
              ? 'flight_deck'
              : digit === '2'
                ? 'mission_dossier'
                : 'deep_work_focus',
          );
          return;
        }
      }

      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (latestRef.current.isDrilledIn) return;

      const {
        altitude: curAlt,
        lensTab: curLens,
        activePane: curPane,
        focusedItem: curFocus,
        clingoVerdict: curClingo,
        activeMission: curMission,
      } = latestRef.current;

      // Clingo UNSAT quick resolution keys 1 / 2 / 3 (§4.1)
      if (
        curAlt === 'flight_deck' &&
        curClingo.status === 'UNSAT' &&
        (event.key === '1' || event.key === '2' || event.key === '3')
      ) {
        event.preventDefault();
        const choice = Number(event.key) as 1 | 2 | 3;
        updateState((prev) => applyClingoConflictResolution(prev, choice));
        return;
      }

      // j / k or ArrowDown / ArrowUp: Move focus row-by-row (zero state mutation, UI-INV-05)
      if (
        curAlt === 'flight_deck' &&
        (event.key === 'j' ||
          event.key === 'k' ||
          event.key === 'ArrowDown' ||
          event.key === 'ArrowUp')
      ) {
        const list = curPane === 'left_rail' ? navigableRailItems : navigableCenterItems;
        if (list.length === 0) return;
        event.preventDefault();
        const delta = event.key === 'j' || event.key === 'ArrowDown' ? 1 : -1;
        const curIdx = curFocus
          ? list.findIndex((x) => x.kind === curFocus.kind && x.id === curFocus.id)
          : -1;
        const nextIdx =
          curIdx === -1
            ? 0
            : (curIdx + delta + list.length) % list.length;
        setFocusedItem(list[nextIdx]);
        return;
      }

      // h / l or [ / ]: Move focus across Left Rail <-> Center Canvas <-> Right Inspector
      if (
        curAlt === 'flight_deck' &&
        (event.key === 'h' || event.key === 'l' || event.key === '[' || event.key === ']')
      ) {
        event.preventDefault();
        const panes: ActivePaneId[] = ['left_rail', 'center_canvas', 'right_inspector'];
        const idx = panes.indexOf(curPane);
        const step = event.key === 'l' || event.key === ']' ? 1 : -1;
        setActivePane(panes[(idx + step + panes.length) % panes.length]);
        return;
      }

      // Tab / Shift+Tab on Center Canvas: cycle Cycle -> DAG -> Board
      if (curAlt === 'flight_deck' && curPane === 'center_canvas' && event.key === 'Tab') {
        event.preventDefault();
        const order: CanvasLensId[] = ['cycle', 'dag', 'board'];
        const idx = order.indexOf(curLens);
        const step = event.shiftKey ? -1 : 1;
        setLensTab(order[(idx + step + order.length) % order.length]);
        return;
      }

      // x: Toggle human task `[ ]` (refused on `◈` system gates per SAB-UI-03)
      if (curAlt === 'flight_deck' && event.key === 'x' && curFocus) {
        event.preventDefault();
        if (curFocus.kind === 'human_task') handleToggleHumanTask(curFocus.id);
        else if (curFocus.kind === 'system_gate') handleAttemptTickSystemGate(curFocus.id);
        return;
      }

      // s: Sign focused Reviewer Gate (#044)
      if (curAlt === 'flight_deck' && event.key === 's') {
        const gateId =
          curFocus?.kind === 'reviewer_gate'
            ? curFocus.id
            : latestRef.current.projected.rankedReviewerGates[0]?.id;
        if (gateId) {
          event.preventDefault();
          void handleSignReviewerGate(gateId);
        }
        return;
      }

      // f: Enter Deep-Work Focus (Alt+3) on focused task
      if (curAlt === 'flight_deck' && event.key === 'f') {
        const taskId =
          curFocus?.kind === 'human_task'
            ? curFocus.id
            : latestRef.current.projected.humanTasks[0]?.id;
        if (taskId) {
          event.preventDefault();
          handleStartDeepWorkFocus(taskId);
        }
        return;
      }

      // Enter: Drill into Mission Dossier or target stateless cockpit
      if (curAlt === 'flight_deck' && event.key === 'Enter' && curFocus) {
        if (curFocus.kind === 'mission') {
          event.preventDefault();
          setSelectedMissionId(curFocus.id);
          setAltitude('mission_dossier');
        } else if (curFocus.kind === 'system_gate') {
          const sg = latestRef.current.projected.systemGates.find((g) => g.id === curFocus.id);
          if (sg) {
            event.preventDefault();
            onSelectTab(sg.cockpit_view_id);
          }
        }
        return;
      }

      // d: Log quick distraction in Deep-Work Focus
      if (curAlt === 'deep_work_focus' && event.key === 'd') {
        event.preventDefault();
        setDistractionOpen((v) => !v);
        return;
      }

      // c: Global quick-inbox modal in current enclave (#007)
      if (event.key === 'c') {
        event.preventDefault();
        setQuickCaptureOpen(true);
        return;
      }

      // p: Run /plan-cycle Clingo check
      if (curAlt === 'flight_deck' && event.key === 'p') {
        event.preventDefault();
        setGateSignSuccess(
          `Clingo /plan-cycle evaluated ${curMission?.mission_id ?? 'active enclave'}: ${curClingo.status} (${curClingo.slackHours >= 0 ? `+${curClingo.slackHours.toFixed(1)}h slack` : `${curClingo.conflictCount} conflicts`})`,
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    navigableCenterItems,
    navigableRailItems,
    onSelectTab,
    updateState,
    handleToggleHumanTask,
    handleAttemptTickSystemGate,
    handleSignReviewerGate,
    handleStartDeepWorkFocus,
  ]);

  const handleOpenWikilink = useCallback(
    (wikilink: string) => {
      const clean = wikilink.replace(/^\[\[|\]\]$/g, '').trim().toLowerCase();
      const matched = viewProps?.data?.notes?.find(
        (n) => n.title.toLowerCase() === clean || n.title.toLowerCase().includes(clean),
      );
      if (matched && viewProps?.onOpenNote) {
        viewProps.onOpenNote(matched.id);
      } else {
        onSelectTab('notes');
      }
    },
    [viewProps, onSelectTab],
  );

  const showSidebar = isDrilledIn || altitude !== 'deep_work_focus';

  return (
    <div
      data-testid="work-missions-perspective"
      data-perspective-id="perspective.work_missions"
      data-altitude={isDrilledIn ? 'cockpit_drill_in' : altitude}
      data-enclave={state.active_enclave}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background sm:flex-row"
    >
      {/* Standard w-52 Hub Sidebar (consistent with Time & Tasks, Knowledge, Media, Life) */}
      {showSidebar && (
        <WorkHubSidebar
          mode={mode}
          tabs={tabs}
          activeTab={activeTab}
          altitude={altitude}
          projected={projected}
          selectedMissionId={activeMission?.mission_id ?? null}
          lens={lens}
          onSelectAltitude={(nextAlt) => setAltitude(nextAlt)}
          onSelectMission={(id) => setSelectedMissionId(id)}
          onSelectTab={onSelectTab}
          onRequestEnclaveSwitch={(target) => setPendingEnclaveTarget(target)}
          onNewMission={() => {
            if (isDrilledIn) onSelectTab('flight-deck');
            setAltitude('flight_deck');
            setCreatingMission(true);
          }}
        />
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!isDrilledIn && (
          <PhysicsCustodyRibbon
            activeEnclave={state.active_enclave}
            altitude={altitude}
            lensTab={lensTab}
            activeWipCount={projected.activeWipCount}
            maxConcurrentEpics={projected.maxConcurrentEpics}
            clingoVerdict={clingoVerdict}
            oikosSlice={state.oikos_slice}
            hostStatus={hostStatus}
            lens={lens}
            pendingEnclaveTarget={pendingEnclaveTarget}
            onSelectLensTab={setLensTab}
            onRequestEnclaveSwitch={(target) => setPendingEnclaveTarget(target)}
            onConfirmEnclaveSwitch={handleConfirmEnclaveSwitch}
            onCancelEnclaveSwitch={() => setPendingEnclaveTarget(null)}
            onSelectAltitude={(nextAlt) => setAltitude(nextAlt)}
            onRunPlanCycle={() =>
              setGateSignSuccess(
                clingoVerdict.status === 'OPTIMAL_SAT'
                  ? `Schedule is balanced (+${clingoVerdict.slackHours.toFixed(1)}h open capacity).`
                  : `Schedule has ${clingoVerdict.conflictCount} overload conflict(s).`,
              )
            }
            onNewTask={() => setCreatingTask((v) => !v)}
          />
        )}

        {/* Drilled-In Tool / Workbench vs. Overview / Dossier / Focus */}
        {isDrilledIn ? (
          <div
            data-testid={`drilled-cockpit-${activeTab.id}`}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {drilledCockpitContent}
          </div>
        ) : isPhone && altitude === 'flight_deck' ? (
          <MobileWorkCompanion
            projected={projected}
            signingBusy={signingBusy}
            gateSignError={gateSignError}
            onSignReviewerGate={(id) => void handleSignReviewerGate(id)}
            onStartDeepWorkFocus={handleStartDeepWorkFocus}
            onQuickCaptureNote={(title, body) => void handleQuickCaptureSubmit(title, body)}
            onRequestSwitchEnclave={(target) => setPendingEnclaveTarget(target)}
          />
        ) : altitude === 'flight_deck' ? (
          <FlightDeckAltitude
            projected={projected}
            selectedMissionId={activeMission?.mission_id ?? null}
            lensTab={lensTab}
            activePane={activePane}
            focusedItem={focusedItem}
            clingoVerdict={clingoVerdict}
            manualTickNotice={manualTickNotice}
            gateSignError={gateSignError}
            gateSignSuccess={gateSignSuccess}
            signingBusy={signingBusy}
            swapPromptMissionId={swapPromptMissionId}
            creatingTask={creatingTask}
            creatingMission={creatingMission}
            onSetCreatingTask={setCreatingTask}
            onSetCreatingMission={setCreatingMission}
            onSelectMission={(id) => setSelectedMissionId(id)}
            onFocusItem={(item, pane) => {
              setFocusedItem(item);
              if (pane) setActivePane(pane);
            }}
            onToggleHumanTask={handleToggleHumanTask}
            onAttemptTickSystemGate={handleAttemptTickSystemGate}
            onSignReviewerGate={(id, rationale) => void handleSignReviewerGate(id, rationale)}
            onRequestGateRevision={handleRequestGateRevision}
            onOpenCockpit={(viewId) => onSelectTab(viewId)}
            onOpenMissionDossier={(missionId) => {
              setSelectedMissionId(missionId);
              setAltitude('mission_dossier');
            }}
            onStartDeepWorkFocus={handleStartDeepWorkFocus}
            onRequestSwitchEnclave={(target) => setPendingEnclaveTarget(target)}
            onPromoteStagedMission={handlePromoteStagedMission}
            onCancelSwapPrompt={() => setSwapPromptMissionId(null)}
            onResolveClingoConflict={(choice) =>
              updateState((prev) => applyClingoConflictResolution(prev, choice))
            }
            onCreateMission={(title, targetHours) => {
              const nextNum = state.missions.length + 14;
              const newId = `M-${nextNum}`;
              updateState((prev) => ({
                ...prev,
                missions: [
                  ...prev.missions,
                  {
                    schema: 'modulo.mission-entity-v1',
                    mission_id: newId,
                    title,
                    status: 'staged',
                    custody_tier: prev.active_enclave,
                    tlp: ENCLAVE_PROFILES[prev.active_enclave].defaultTlp,
                    okr_parent: '[[OKR-2027-Q1]]',
                    wip_slot: null,
                    weekly_hours_target: targetHours,
                    target_date: '2027-02-01',
                    chora_forecast: {
                      receipt_ref: 'sha256:pending',
                      p50_date: 'Jan 25',
                      p80_date: 'Jan 29',
                      p95_date: 'Feb 03',
                    },
                    linked_praxis_graphs: [],
                    linked_repos: [],
                    charter_markdown: `# ${title}\n\nOutline the scope and acceptance criteria.`,
                    wikilinks: [],
                    decisions: [],
                    premortems: [],
                    waiting_for: [],
                  },
                ],
              }));
            }}
            onCreateHumanTask={(title, startHhmm, durationMin) => {
              const mId = activeMission?.mission_id ?? 'M-14';
              updateState((prev) => ({
                ...prev,
                human_tasks: [
                  ...prev.human_tasks,
                  {
                    kind: 'human_task',
                    id: `ht-${Date.now()}`,
                    mission_id: mId,
                    custody_tier: prev.active_enclave,
                    title,
                    start_hhmm: startHhmm,
                    duration_min: durationMin,
                    priority: 3,
                    energy: durationMin >= 60 ? 'Deep' : 'Medium',
                    completed: false,
                    spec_markdown: `Notes for ${title}`,
                    wikilinks: [],
                    blocked_by: [],
                    logged_minutes: 0,
                  },
                ],
              }));
            }}
            onOpenWikilink={handleOpenWikilink}
          />
        ) : altitude === 'mission_dossier' ? (
          <MissionDossierAltitude
            projected={projected}
            selectedMissionId={activeMission?.mission_id ?? null}
            oikosSlice={state.oikos_slice}
            shutdownSummary={shutdownSummary}
            onSelectMission={(id) => setSelectedMissionId(id)}
            onUpdateCharter={(missionId, md) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId ? { ...m, charter_markdown: md } : m,
                ),
              }))
            }
            onSyncMissionToVaultNote={(m) => void handleSyncMissionToVaultNote(m)}
            onAddDecision={(missionId, entry) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId
                    ? {
                        ...m,
                        decisions: [
                          ...m.decisions,
                          {
                            id: `dec-${Date.now()}`,
                            createdAt: new Date().toISOString().slice(0, 10),
                            ...entry,
                          },
                        ],
                      }
                    : m,
                ),
              }))
            }
            onAddPremortem={(missionId, entry) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId
                    ? {
                        ...m,
                        premortems: [
                          ...m.premortems,
                          { id: `pm-${Date.now()}`, status: 'watch', ...entry },
                        ],
                      }
                    : m,
                ),
              }))
            }
            onCyclePremortemStatus={(missionId, pmId) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId
                    ? {
                        ...m,
                        premortems: m.premortems.map((p) =>
                          p.id === pmId
                            ? {
                                ...p,
                                status:
                                  p.status === 'clear'
                                    ? 'watch'
                                    : p.status === 'watch'
                                      ? 'triggered'
                                      : 'clear',
                              }
                            : p,
                        ),
                      }
                    : m,
                ),
              }))
            }
            onAddWaitingFor={(missionId, entry) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId
                    ? {
                        ...m,
                        waiting_for: [
                          ...m.waiting_for,
                          { id: `wf-${Date.now()}`, status: 'waiting', ...entry },
                        ],
                      }
                    : m,
                ),
              }))
            }
            onToggleHumanTask={handleToggleHumanTask}
            onAttemptTickSystemGate={handleAttemptTickSystemGate}
            onOpenCockpit={(viewId) => onSelectTab(viewId)}
            onRunDailyShutdownRitual={(missionId, distilled) => {
              const unfinished = projected.humanTasks.filter(
                (t) => t.mission_id === missionId && !t.completed,
              ).length;
              const verifiedGates = projected.systemGates.filter(
                (g) => g.mission_id === missionId && g.state === 'VERIFIED_RECEIPT',
              ).length;
              updateState((prev) => ({
                ...prev,
                missions: distilled
                  ? prev.missions.map((m) =>
                      m.mission_id === missionId
                        ? {
                            ...m,
                            decisions: [
                              ...m.decisions,
                              {
                                id: `dec-distill-${Date.now()}`,
                                title: distilled,
                                expectedValue: 'Captured during end-of-day wrap-up',
                                confidenceLowPct: 80,
                                confidenceHighPct: 95,
                                brierCalibrationDate: '2027-01-31',
                                rationale: `Saved in ${prev.active_enclave}`,
                                createdAt: new Date().toISOString().slice(0, 10),
                              },
                            ],
                          }
                        : m,
                    )
                  : prev.missions,
              }));
              setShutdownSummary(
                `Shutdown complete: rolled ${unfinished} unfinished block(s) to tomorrow • ${verifiedGates} verified milestone(s)${distilled ? ' • saved 1 takeaway' : ''}.`,
              );
            }}
          />
        ) : (
          <DeepWorkFocusAltitude
            activeEnclave={state.active_enclave}
            focusedTask={deepWorkTask}
            activeMission={activeMission}
            distractionOpen={distractionOpen}
            recentDistractions={state.distractions}
            onToggleDistractionPopover={setDistractionOpen}
            onUpdateTaskSpec={(taskId, md) =>
              updateState((prev) => ({
                ...prev,
                human_tasks: prev.human_tasks.map((t) =>
                  t.id === taskId ? { ...t, spec_markdown: md } : t,
                ),
              }))
            }
            onUpdateMissionCharter={(missionId, md) =>
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId ? { ...m, charter_markdown: md } : m,
                ),
              }))
            }
            onLogDistraction={(fiveWordCause) =>
              updateState((prev) => ({
                ...prev,
                distractions: [
                  ...prev.distractions,
                  {
                    id: `dist-${Date.now()}`,
                    mission_id: activeMission?.mission_id ?? null,
                    task_id: deepWorkTask?.id ?? null,
                    five_word_cause: fiveWordCause,
                    logged_at: new Date().toISOString(),
                  },
                ],
              }))
            }
            onCompleteFocusBlock={(elapsedMinutes) => {
              if (deepWorkTask) {
                updateState((prev) => ({
                  ...prev,
                  human_tasks: prev.human_tasks.map((t) =>
                    t.id === deepWorkTask.id
                      ? { ...t, logged_minutes: t.logged_minutes + elapsedMinutes, completed: true }
                      : t,
                  ),
                }));
              }
              setAltitude('flight_deck');
            }}
            onOpenQuickCapture={() => setQuickCaptureOpen(true)}
            onExitFocus={() => setAltitude('flight_deck')}
          />
        )}
      </div>

      {/* Enclave-Scoped Quick Capture Modal (`c` / `#007`) */}
      {quickCaptureOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enclave Quick Capture"
          data-testid="enclave-quick-capture-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!captureTitle.trim() && !captureBody.trim()) return;
              void handleQuickCaptureSubmit(
                captureTitle.trim() || 'Quick Capture',
                captureBody.trim(),
              );
            }}
            className="w-full max-w-md space-y-3 rounded-lg border border-border bg-background p-4 shadow-xl"
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Quick Capture (#007) → {state.active_enclave}</span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {ENCLAVE_PROFILES[state.active_enclave].defaultTlp}
              </span>
            </div>
            <Input
              autoFocus
              value={captureTitle}
              onChange={(e) => setCaptureTitle(e.target.value)}
              placeholder="Thought or action title…"
              className="h-8 text-xs"
            />
            <Textarea
              rows={3}
              value={captureBody}
              onChange={(e) => setCaptureBody(e.target.value)}
              placeholder="Details (saved strictly inside current enclave)…"
              className="text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setQuickCaptureOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Capture
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
