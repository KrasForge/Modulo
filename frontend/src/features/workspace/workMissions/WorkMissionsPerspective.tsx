import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BriefcaseBusiness, RotateCcw, X } from 'lucide-react';
import { Button, Input, Textarea } from '@/ui';
import { webSocketService } from '../../../services/websocket';
import { praxisApi } from '../../praxis/praxisApi';
import { inboxCards } from '../../approvals/inboxCards';
import { usePhoneLayout } from '../mobile/usePhoneLayout';
import type { PlannerEvent } from '../plannerCalendarEvents';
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
  type BoardLaneId,
  type CanvasLensId,
  type CustodyEnclave,
  type HumanTaskItem,
  type LineSteeringComment,
  type MissionBlueprintId,
  type MissionEntityV1,
  type MissionResourceBindings,
  type ReviewerGateCard,
  type WorkMissionsStateV1,
  type WorkflowRunState,
} from './workMissionsModel';
import {
  autoSlotUnscheduledTasks,
  buildMissionFromBlueprint,
  findNextFreeSlot,
  moveItemToBoardLane,
  nudgeTaskTimeblock,
  type ParsedQuickAddTask,
} from './workMissionsV2Helpers';
import { workMissionsApi } from './workMissionsStore';
import { useUndoStack } from './useUndoStack';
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
import { MissionBlueprintModal } from './MissionBlueprintModal';
import { MissionContextBar, resolvePluginViewRoute } from './MissionToolDock';
import { WorkMissionsLiveBridge, type LiveWorkspaceActions } from './WorkMissionsLiveBridge';
import type { ExtractedReferenceSpan } from './FocusReferencePane';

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
  drilledCockpitContent?: ReactNode;
  initialState?: WorkMissionsStateV1;
  disableLivePolling?: boolean;
  ritualHourOverride?: number;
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
  ritualHourOverride,
}: WorkMissionsPerspectiveProps) {
  const isPhone = usePhoneLayout();
  const [state, setStateRaw] = useState<WorkMissionsStateV1>(() =>
    loadInitialPerspectiveState(initialState),
  );

  const persistState = useCallback(
    (next: WorkMissionsStateV1) => {
      if (!initialState) {
        try {
          localStorage.setItem(WORK_MISSIONS_LOCAL_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
    },
    [initialState],
  );

  const updateState = useCallback(
    (updater: (prev: WorkMissionsStateV1) => WorkMissionsStateV1) => {
      setStateRaw((prev) => {
        const next = updater(prev);
        persistState(next);
        return next;
      });
    },
    [persistState],
  );

  // Universal 10-second Ctrl/Cmd+Z Undo stack (`UI-INV-05`, PR #165)
  const undoStack = useUndoStack<WorkMissionsStateV1>((snapshot) => {
    setStateRaw(snapshot);
    persistState(snapshot);
  });

  const commitReversible = useCallback(
    (label: string, updater: (prev: WorkMissionsStateV1) => WorkMissionsStateV1) => {
      setStateRaw((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          undoStack.pushUndo(label, prev);
          persistState(next);
        }
        return next;
      });
    },
    [undoStack, persistState],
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
  const [blueprintWizardOpen, setBlueprintWizardOpen] = useState(false);
  const [workflowDrawerOpen, setWorkflowDrawerOpen] = useState(false);
  const [workflowDrawerExpanded, setWorkflowDrawerExpanded] = useState(false);
  const [selectedGateIds, setSelectedGateIds] = useState<string[]>([]);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [captureTitle, setCaptureTitle] = useState('');
  const [captureBody, setCaptureBody] = useState('');

  // Live workspace integrations (PARA, FocusSessions, CalDAV)
  const [calendarEvents, setCalendarEvents] = useState<PlannerEvent[]>([]);
  const [loggedFocusMinutesToday, setLoggedFocusMinutesToday] = useState(45);
  const liveActionsRef = useRef<LiveWorkspaceActions | null>(null);
  const handleRegisterLiveActions = useCallback((actions: LiveWorkspaceActions) => {
    liveActionsRef.current = actions;
  }, []);

  const isDrilledIn = activeTab.id !== 'flight-deck';

  // Strictly redacted custody projection for the active enclave (`UI-INV-04`, `SAB-UI-02`)
  const projected = useMemo(() => projectForEnclave(state, state.active_enclave), [state]);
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

  const suggestedFreeSlot = useMemo(
    () => findNextFreeSlot(state, state.active_enclave, 45),
    [state],
  );

  // Hydrate server RLS bootstrap + Praxis + Inbox + telemetry stream
  useEffect(() => {
    if (disableLivePolling || initialState) return;
    let cancelled = false;

    void workMissionsApi.bootstrap(state.active_enclave).then((boot) => {
      if (cancelled || !boot) return;
      if (boot.workflow_runs?.length) {
        updateState((prev) => ({ ...prev, workflow_runs: boot.workflow_runs }));
      }
    });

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
  }, [disableLivePolling, initialState, state.active_enclave, updateState]);

  // Debounced (800 ms) Server & Vault Markdown Sync when active mission charter changes (`PR #164`)
  const charterSyncTimer = useRef<number | null>(null);
  const scheduleMissionServerSync = useCallback(
    (mission: MissionEntityV1) => {
      if (disableLivePolling || initialState) return;
      if (charterSyncTimer.current) window.clearTimeout(charterSyncTimer.current);
      charterSyncTimer.current = window.setTimeout(() => {
        void workMissionsApi.upsertMission(mission);
      }, 800);
    },
    [disableLivePolling, initialState],
  );

  // -------------------------------------------------------------------------
  // Core Actions & Ceremonies
  // -------------------------------------------------------------------------

  const handleConfirmEnclaveSwitch = useCallback(
    (target: CustodyEnclave) => {
      setPendingEnclaveTarget(null);
      setFocusedItem(null);
      setSelectedMissionId(null);
      setFocusedTaskId(null);
      setSelectedGateIds([]);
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
      let updatedTask: HumanTaskItem | undefined;
      commitReversible('Toggle task completion', (prev) => {
        const res = attemptManualToggleItem(prev, taskId);
        if (!res.allowed) return prev;
        updatedTask = res.nextState.human_tasks.find((t) => t.id === taskId);
        return res.nextState;
      });
      if (updatedTask && !disableLivePolling) {
        liveActionsRef.current?.syncTaskToPara(updatedTask);
        void workMissionsApi.upsertTask(updatedTask);
      }
    },
    [commitReversible, disableLivePolling],
  );

  const handleToggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      commitReversible('Toggle subtask', (prev) => ({
        ...prev,
        human_tasks: prev.human_tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: (t.subtasks ?? []).map((s) =>
                  s.id === subtaskId ? { ...s, done: !s.done } : s,
                ),
              }
            : t,
        ),
      }));
    },
    [commitReversible],
  );

  const handleAddSubtask = useCallback(
    (taskId: string, title: string, citationRef?: string) => {
      commitReversible('Add subtask', (prev) => ({
        ...prev,
        human_tasks: prev.human_tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: [
                  ...(t.subtasks ?? []),
                  {
                    id: `sub-${Date.now()}`,
                    title: citationRef ? `${title} [${citationRef.slice(0, 28)}]` : title,
                    done: false,
                  },
                ],
              }
            : t,
        ),
      }));
    },
    [commitReversible],
  );

  const handleNudgeTaskTime = useCallback(
    (taskId: string, deltaStartMin: number, deltaDurationMin: number) => {
      commitReversible('Adjust schedule block', (prev) =>
        nudgeTaskTimeblock(prev, taskId, deltaStartMin, deltaDurationMin),
      );
      if (!disableLivePolling) {
        const nextTask = state.human_tasks.find((t) => t.id === taskId);
        if (nextTask) void workMissionsApi.upsertTask(nextTask);
      }
    },
    [commitReversible, disableLivePolling, state.human_tasks],
  );

  const handleAutoSlotUnscheduled = useCallback(() => {
    commitReversible('Auto-slot unscheduled tasks', (prev) =>
      autoSlotUnscheduledTasks(prev, prev.active_enclave),
    );
    setGateSignSuccess('Auto-slotted unscheduled tasks into open gaps via Clingo schedule solver.');
  }, [commitReversible]);

  const handleMoveBoardItem = useCallback(
    (itemId: string, targetLane: BoardLaneId) => {
      setManualTickNotice(null);
      const outcome = moveItemToBoardLane(state, itemId, targetLane);
      if (!outcome.allowed) {
        setManualTickNotice(outcome.reason);
        return;
      }
      commitReversible(`Move card to ${targetLane}`, () => outcome.nextState);
      const movedTask = outcome.nextState.human_tasks.find((t) => t.id === itemId);
      if (movedTask && !disableLivePolling) {
        liveActionsRef.current?.syncTaskToPara(movedTask);
        void workMissionsApi.upsertTask(movedTask);
      }
    },
    [state, commitReversible, disableLivePolling],
  );

  const handleConnectDependency = useCallback(
    (fromId: string, toId: string) => {
      commitReversible('Connect dependency', (prev) => ({
        ...prev,
        human_tasks: prev.human_tasks.map((t) =>
          t.id === toId && !t.blocked_by.includes(fromId)
            ? { ...t, blocked_by: [...t.blocked_by, fromId] }
            : t,
        ),
        system_gates: prev.system_gates.map((g) =>
          g.id === toId && !g.blocked_by.includes(fromId)
            ? { ...g, blocked_by: [...g.blocked_by, fromId] }
            : g,
        ),
      }));
      setGateSignSuccess(`Linked dependency: ${fromId} → ${toId}`);
    },
    [commitReversible],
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
        updateState((prev) => ({
          ...prev,
          reviewer_gates: prev.reviewer_gates.map((g) =>
            g.id === gate.id
              ? {
                  ...g,
                  previous_diff_preview: g.previous_diff_preview ?? g.diff_preview,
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
          const steered = await workMissionsApi.steerGate(gate.id, {
            action: 'sign',
            pack: gate.pack,
            gate_plugin_id: gate.gate_plugin_id,
            artifact_ref: gate.artifact_ref,
            artifact_sha256: gate.artifact_sha256.toLowerCase(),
            current_artifact_sha256: gate.current_artifact_sha256.toLowerCase(),
            rationale,
            tlp: gate.tlp,
            enclave: gate.custody_tier,
          });
          if (steered.status === 409) {
            setGateSignError({
              gateId: gate.id,
              code: '409 ArtifactDrift',
              message: `Backend rejected signature with 409 ArtifactDrift on ${gate.artifact_ref}; refreshing diff.`,
            });
            return;
          }
          if (steered.ok && steered.data?.receipt_hash) {
            receiptHash = steered.data.receipt_hash;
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
        setSelectedGateIds((ids) => ids.filter((x) => x !== gate.id));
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
    (gateId: string, feedback: string, lineComments?: LineSteeringComment[]) => {
      const activeRunId = state.workflow_runs?.[0]?.run_id;
      if (!disableLivePolling) {
        void workMissionsApi.steerGate(gateId, {
          action: 'request_changes',
          rationale: feedback,
          run_id: activeRunId,
          line_comments: lineComments,
        });
      }
      updateState((prev) => ({
        ...prev,
        reviewer_gates: prev.reviewer_gates.map((g) =>
          g.id === gateId
            ? {
                ...g,
                status: 'REVISION_REQUESTED' as const,
                revision_feedback: feedback,
                line_comments: lineComments ?? g.line_comments,
              }
            : g,
        ),
      }));
      setGateSignSuccess(
        `Steering feedback sent on ${gateId} (${lineComments?.length ?? 1} note(s)): "${feedback}"`,
      );
    },
    [state.workflow_runs, disableLivePolling, updateState],
  );

  const handlePromoteStagedMission = useCallback(
    (missionId: string, swapSlot?: number) => {
      const res = activateMissionWithWipCap(state, missionId, swapSlot);
      if (res.status === 'REQUIRES_SWAP') {
        setSwapPromptMissionId(missionId);
        return;
      }
      setSwapPromptMissionId(null);
      commitReversible('Activate mission WIP slot', () => res.nextState);
      setSelectedMissionId(missionId);
      const promoted = res.nextState.missions.find((m) => m.mission_id === missionId);
      if (promoted && !disableLivePolling) {
        void workMissionsApi.upsertMission(promoted, {
          swapOutSlot: swapSlot,
          maxConcurrentEpics: state.max_concurrent_epics,
        });
      }
    },
    [state, commitReversible, disableLivePolling],
  );

  const handleCreateMissionFromBlueprint = useCallback(
    (opts: {
      blueprintId: MissionBlueprintId;
      title: string;
      weeklyHoursTarget: number;
      bindings: MissionResourceBindings;
    }) => {
      const built = buildMissionFromBlueprint(state, opts);
      commitReversible(`Create mission ${built.mission.mission_id}`, (prev) => ({
        ...prev,
        missions: [...prev.missions, built.mission],
        human_tasks: [...prev.human_tasks, ...built.tasks],
        system_gates: [...prev.system_gates, ...built.gates],
      }));
      setBlueprintWizardOpen(false);
      setSelectedMissionId(built.mission.mission_id);
      setGateSignSuccess(
        `Created ${built.mission.mission_id} (${opts.blueprintId}) with ${built.gates.length} automated ◈ gates and ${built.tasks.length} tasks.`,
      );
      if (!disableLivePolling) {
        void workMissionsApi.upsertMission(built.mission);
        built.tasks.forEach((t) => {
          liveActionsRef.current?.syncTaskToPara(t);
          void workMissionsApi.upsertTask(t);
        });
      }
    },
    [state, commitReversible, disableLivePolling],
  );

  const handleQuickAddTask = useCallback(
    (parsed: ParsedQuickAddTask) => {
      const newTask: HumanTaskItem = {
        kind: 'human_task',
        id: `ht-${Date.now()}`,
        mission_id: parsed.missionId,
        custody_tier: state.active_enclave,
        title: parsed.title,
        start_hhmm: parsed.startHhmm,
        duration_min: parsed.durationMin,
        priority: parsed.priority,
        energy: parsed.energy,
        completed: false,
        unscheduled: parsed.unscheduled,
        spec_markdown: `Notes for ${parsed.title}`,
        wikilinks: [],
        blocked_by: parsed.blockedBy,
        logged_minutes: 0,
        workflow_hint: parsed.workflowHint,
        subtasks: parsed.subtasks,
        board_lane: 'ready',
      };
      commitReversible(`Add task "${parsed.title}"`, (prev) => ({
        ...prev,
        human_tasks: [...prev.human_tasks, newTask],
      }));
      if (!disableLivePolling) {
        liveActionsRef.current?.syncTaskToPara(newTask);
        void workMissionsApi.upsertTask(newTask);
      }
    },
    [state.active_enclave, commitReversible, disableLivePolling],
  );

  const handleDispatchWorkflow = useCallback(
    async (payload: {
      workflow: string;
      tier: '1' | '2' | '3';
      prompt: string;
      taskId?: string;
    }) => {
      const mId = activeMission?.mission_id ?? 'M-14';
      const bindings = activeMission?.resource_bindings ?? {};
      let run: WorkflowRunState | null = null;
      if (!disableLivePolling) {
        run = await workMissionsApi.dispatchWorkflow({
          mission_id: mId,
          task_id: payload.taskId,
          custody_tier: state.active_enclave,
          workflow: payload.workflow,
          tier: payload.tier,
          prompt: payload.prompt,
          resource_bindings: bindings,
        });
      }
      if (!run) {
        const runId = `run-${Math.random().toString(36).slice(2, 8)}`;
        run = {
          run_id: runId,
          mission_id: mId,
          task_id: payload.taskId,
          custody_tier: state.active_enclave,
          workflow: payload.workflow,
          tier: payload.tier,
          prompt: payload.prompt,
          status: 'RUNNING',
          worktree_branch: bindings.git_branch || `praxis/${mId.toLowerCase()}/${runId}`,
          resource_bindings: bindings,
          steps: [
            { id: 'orient', label: 'Orient', status: 'completed', output_summary: 'Bound context indexed' },
            { id: 'edit', label: 'Synthesize', status: 'running', output_summary: `Running ${payload.workflow}` },
            { id: 'antislop_verify', label: 'Anti-Slop', status: 'queued', output_summary: 'Pending edit' },
          ],
          updated_at: new Date().toISOString(),
        };
      }
      updateState((prev) => ({
        ...prev,
        workflow_runs: [run!, ...(prev.workflow_runs ?? [])].slice(0, 8),
      }));
      setGateSignSuccess(`Dispatched ${run.workflow} on ${run.worktree_branch} (${run.run_id})`);
    },
    [activeMission, state.active_enclave, disableLivePolling, updateState],
  );

  const handleControlWorkflowRun = useCallback(
    async (
      runId: string,
      action: 'pause' | 'resume' | 'retry_failed_node' | 'abort_and_bundle',
    ) => {
      const serverUpdated = !disableLivePolling
        ? await workMissionsApi.controlWorkflow(runId, action)
        : null;
      updateState((prev) => ({
        ...prev,
        workflow_runs: (prev.workflow_runs ?? []).map((r) => {
          if (r.run_id !== runId) return r;
          if (serverUpdated) return serverUpdated;
          if (action === 'pause') return { ...r, status: 'PAUSED' as const };
          if (action === 'resume') return { ...r, status: 'RUNNING' as const };
          if (action === 'abort_and_bundle') {
            return {
              ...r,
              status: 'ABORTED_BUNDLED' as const,
              bundle_path: `.praxis/bundles/${runId}.bundle`,
            };
          }
          return { ...r, status: 'RUNNING' as const };
        }),
      }));
    },
    [disableLivePolling, updateState],
  );

  const handleStartDeepWorkFocus = useCallback(
    (taskId: string) => {
      setFocusedTaskId(taskId);
      if (isDrilledIn) onSelectTab('flight-deck');
      setAltitude('deep_work_focus');
    },
    [isDrilledIn, onSelectTab],
  );

  const handleExtractDecisionFinding = useCallback(
    (missionId: string, span: ExtractedReferenceSpan) => {
      commitReversible('Extract citation-anchored decision', (prev) => ({
        ...prev,
        missions: prev.missions.map((m) =>
          m.mission_id === missionId
            ? {
                ...m,
                decisions: [
                  ...m.decisions,
                  {
                    id: `dec-ref-${Date.now()}`,
                    title: span.quote.slice(0, 96),
                    expectedValue: `Anchored to ${span.sourceLabel} (${span.citationSha256})`,
                    confidenceLowPct: 80,
                    confidenceHighPct: 95,
                    brierCalibrationDate: '2027-01-31',
                    rationale: `Extracted in ${span.custodyTier} (${span.tlp}) · ${span.citationSha256}`,
                    createdAt: new Date().toISOString().slice(0, 10),
                  },
                ],
              }
            : m,
        ),
      }));
    },
    [commitReversible],
  );

  const handleRunLiveClingoSolve = useCallback(async () => {
    const solved = !disableLivePolling
      ? await workMissionsApi.solveSchedule(state, calendarEvents)
      : null;
    if (solved) {
      setGateSignSuccess(
        `Clingo + Chora (${solved.solver_engine}): ${solved.status} (${solved.slack_hours >= 0 ? `+${solved.slack_hours.toFixed(1)}h slack` : `${solved.conflict_count} conflict(s)`} · p80 ${solved.chora_forecast.p80_date})`,
      );
      return;
    }
    setGateSignSuccess(
      clingoVerdict.status === 'OPTIMAL_SAT'
        ? `Schedule is balanced (+${clingoVerdict.slackHours.toFixed(1)}h open capacity).`
        : `Schedule has ${clingoVerdict.conflictCount} overload conflict(s).`,
    );
  }, [disableLivePolling, state, calendarEvents, clingoVerdict]);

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
      if (!disableLivePolling) {
        void workMissionsApi.upsertMission(mission);
      }
      setShutdownSummary(
        `Synced ${mission.mission_id} (modulo.mission-entity-v1) to vault Markdown under ${mission.custody_tier}.`,
      );
    },
    [viewProps, disableLivePolling],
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
  // Reconciled Keyboard Architecture (`UI-INV-06` / `SAB-UI-06`, §3.1)
  // NEVER intercepts Alt+1..Alt+6 so global hub navigation ALWAYS works!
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
      ...projected.visibleActiveMissions.map((m) => ({ kind: 'mission' as const, id: m.mission_id })),
      ...projected.stagedMissions.map((m) => ({ kind: 'mission' as const, id: m.mission_id })),
    ],
    [projected],
  );

  const gChordRef = useRef(false);
  const gChordTimer = useRef<number | null>(null);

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

      // Universal 10-second Ctrl/Cmd+Z Undo (`UI-INV-05`)
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'z' &&
        !inTyping
      ) {
        const restored = undoStack.undoLast();
        if (restored) {
          event.preventDefault();
          setGateSignSuccess(`Undid: ${restored}`);
        }
        return;
      }

      if (inTyping) return;

      // UI-INV-06 / SAB-UI-06: NEVER capture Alt+1..Alt+6 here; let useHubNavigation handle global hubs!
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      const {
        altitude: curAlt,
        lensTab: curLens,
        activePane: curPane,
        focusedItem: curFocus,
        clingoVerdict: curClingo,
        isDrilledIn: drilled,
      } = latestRef.current;

      // Two-key chord `g o` / `g d` / `g f` for altitudes
      if (gChordRef.current) {
        gChordRef.current = false;
        if (gChordTimer.current) window.clearTimeout(gChordTimer.current);
        const k = event.key.toLowerCase();
        if (k === 'o' || k === 'd' || k === 'f') {
          event.preventDefault();
          if (drilled) onSelectTab('flight-deck');
          setAltitude(k === 'o' ? 'flight_deck' : k === 'd' ? 'mission_dossier' : 'deep_work_focus');
          return;
        }
      }
      if (event.key === 'g' && !event.shiftKey) {
        gChordRef.current = true;
        if (gChordTimer.current) window.clearTimeout(gChordTimer.current);
        gChordTimer.current = window.setTimeout(() => {
          gChordRef.current = false;
        }, 700);
        return;
      }

      // Shift+1 / Shift+2 / Shift+3: Clingo UNSAT conflict resolution (§3.1)
      if (curAlt === 'flight_deck' && curClingo.status === 'UNSAT' && event.shiftKey) {
        const digit =
          /^(?:Digit|Numpad)([1-3])$/.exec(event.code)?.[1] ??
          (event.key === '!' ? '1' : event.key === '@' ? '2' : event.key === '#' ? '3' : null);
        if (digit === '1' || digit === '2' || digit === '3') {
          event.preventDefault();
          const choice = Number(digit) as 1 | 2 | 3;
          commitReversible(`Apply schedule adjustment ${choice}`, (prev) =>
            applyClingoConflictResolution(prev, choice),
          );
          return;
        }
      }

      // Plain keys 1 / 2 / 3 switch local Work & Missions altitudes (`UI-INV-06`)
      if (!event.shiftKey && (event.key === '1' || event.key === '2' || event.key === '3')) {
        event.preventDefault();
        if (drilled) onSelectTab('flight-deck');
        setAltitude(
          event.key === '1'
            ? 'flight_deck'
            : event.key === '2'
              ? 'mission_dossier'
              : 'deep_work_focus',
        );
        return;
      }

      if (drilled) return;

      // n: Inline Token-Parsed Quick-Add (`PR #165`)
      if (event.key === 'n' && !event.shiftKey) {
        event.preventDefault();
        setAltitude('flight_deck');
        setCreatingTask(true);
        return;
      }

      // Shift+N: New Mission Blueprint Wizard (`PR #166`)
      if (event.key === 'N' && event.shiftKey) {
        event.preventDefault();
        setBlueprintWizardOpen(true);
        return;
      }

      // r: Open Inline Workflow Launcher (`PR #166`)
      if (event.key === 'r' && !event.shiftKey && curAlt === 'flight_deck') {
        event.preventDefault();
        setWorkflowDrawerOpen((v) => !v);
        return;
      }

      // Shift+R: Open Line-Anchored Request Changes on focused Review Gate (`PR #166`)
      if (event.key === 'R' && event.shiftKey && curAlt === 'flight_deck') {
        const gateId =
          curFocus?.kind === 'reviewer_gate'
            ? curFocus.id
            : latestRef.current.projected.rankedReviewerGates[0]?.id;
        if (gateId) {
          event.preventDefault();
          setFocusedItem({ kind: 'reviewer_gate', id: gateId });
        }
        return;
      }

      // Space: Toggle multi-select on focused Review Gate (`PR #165`)
      if (event.key === ' ' && curAlt === 'flight_deck' && curFocus?.kind === 'reviewer_gate') {
        event.preventDefault();
        setSelectedGateIds((prev) =>
          prev.includes(curFocus.id)
            ? prev.filter((id) => id !== curFocus.id)
            : [...prev, curFocus.id],
        );
        return;
      }

      // [ / ] and Shift+[ / Shift+]: Nudge or resize focused human task timeblock by ±15m (`PR #165`)
      if (
        curAlt === 'flight_deck' &&
        curFocus?.kind === 'human_task' &&
        (event.key === '[' || event.key === ']' || event.key === '{' || event.key === '}')
      ) {
        event.preventDefault();
        if (event.shiftKey || event.key === '{' || event.key === '}') {
          handleNudgeTaskTime(curFocus.id, 0, event.key === '{' || event.key === '[' ? -15 : 15);
        } else {
          handleNudgeTaskTime(curFocus.id, event.key === '[' ? -15 : 15, 0);
        }
        return;
      }

      // Shift+H / Shift+L on Board: Move focused card across lanes (`PR #165`)
      if (
        curAlt === 'flight_deck' &&
        curLens === 'board' &&
        curFocus &&
        event.shiftKey &&
        (event.key === 'H' || event.key === 'L')
      ) {
        event.preventDefault();
        const lanes: BoardLaneId[] = [
          'ready',
          'in_flight_human',
          'in_flight_agent',
          'awaiting_sign_off',
          'verified',
        ];
        const task = latestRef.current.projected.humanTasks.find((t) => t.id === curFocus.id);
        const curLane: BoardLaneId = task
          ? task.completed
            ? 'verified'
            : task.board_lane ?? 'in_flight_human'
          : 'awaiting_sign_off';
        const idx = lanes.indexOf(curLane);
        const nextIdx = Math.max(0, Math.min(lanes.length - 1, idx + (event.key === 'L' ? 1 : -1)));
        handleMoveBoardItem(curFocus.id, lanes[nextIdx]);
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
        const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + list.length) % list.length;
        setFocusedItem(list[nextIdx]);
        return;
      }

      // h / l: Move focus across Left Rail <-> Center Canvas <-> Right Inspector
      if (curAlt === 'flight_deck' && !event.shiftKey && (event.key === 'h' || event.key === 'l')) {
        event.preventDefault();
        const panes: ActivePaneId[] = ['left_rail', 'center_canvas', 'right_inspector'];
        const idx = panes.indexOf(curPane);
        setActivePane(panes[(idx + (event.key === 'l' ? 1 : -1) + panes.length) % panes.length]);
        return;
      }

      // Tab / Shift+Tab on Center Canvas: cycle Today -> Dependencies -> Board
      if (curAlt === 'flight_deck' && curPane === 'center_canvas' && event.key === 'Tab') {
        event.preventDefault();
        const order: CanvasLensId[] = ['cycle', 'dag', 'board'];
        const idx = order.indexOf(curLens);
        setLensTab(order[(idx + (event.shiftKey ? -1 : 1) + order.length) % order.length]);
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

      // f: Enter Split-Pane Deep-Work Focus (`3`) on focused task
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

      // p: Run live Clingo + Chora schedule solve
      if (curAlt === 'flight_deck' && event.key === 'p') {
        event.preventDefault();
        void handleRunLiveClingoSolve();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    navigableCenterItems,
    navigableRailItems,
    onSelectTab,
    commitReversible,
    undoStack,
    handleToggleHumanTask,
    handleAttemptTickSystemGate,
    handleSignReviewerGate,
    handleStartDeepWorkFocus,
    handleNudgeTaskTime,
    handleMoveBoardItem,
    handleRunLiveClingoSolve,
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
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background sm:flex-row"
    >
      {/* Live Workspace Store Bridge (PARA + FocusSessions + CalDAV) */}
      {!disableLivePolling && !initialState && (
        <WorkMissionsLiveBridge
          onCalendarEvents={setCalendarEvents}
          onFocusMinutesToday={setLoggedFocusMinutesToday}
          onRegisterActions={handleRegisterLiveActions}
        />
      )}

      {/* Standard w-52 Hub Sidebar */}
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
          onNewMission={() => setBlueprintWizardOpen(true)}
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
            onRunPlanCycle={() => void handleRunLiveClingoSolve()}
            onNewTask={() => setCreatingTask((v) => !v)}
          />
        )}

        {/* Drilled-In Tool / Workbench with Sticky MissionContextBar (`UI-INV-07`) */}
        {isDrilledIn ? (
          <div
            data-testid={`drilled-cockpit-${activeTab.id}`}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {activeMission && (
              <MissionContextBar
                mission={activeMission}
                onBackToOverview={() => {
                  onSelectTab('flight-deck');
                  setAltitude('flight_deck');
                }}
              />
            )}
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
              {drilledCockpitContent}
            </div>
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
            oikosSlice={state.oikos_slice}
            workflowRuns={(state.workflow_runs ?? []).filter(
              (r) => r.custody_tier === state.active_enclave,
            )}
            workflowDrawerOpen={workflowDrawerOpen}
            workflowDrawerExpanded={workflowDrawerExpanded}
            calendarEvents={calendarEvents}
            loggedFocusMinutesToday={loggedFocusMinutesToday}
            selectedGateIds={selectedGateIds}
            suggestedFreeSlot={suggestedFreeSlot}
            manualTickNotice={manualTickNotice}
            gateSignError={gateSignError}
            gateSignSuccess={gateSignSuccess}
            signingBusy={signingBusy}
            swapPromptMissionId={swapPromptMissionId}
            creatingTask={creatingTask}
            onSetCreatingTask={setCreatingTask}
            onOpenNewMissionWizard={() => setBlueprintWizardOpen(true)}
            onSelectMission={(id) => setSelectedMissionId(id)}
            onFocusItem={(item, pane) => {
              setFocusedItem(item);
              if (pane) setActivePane(pane);
            }}
            onToggleHumanTask={handleToggleHumanTask}
            onToggleSubtask={handleToggleSubtask}
            onNudgeTaskTime={handleNudgeTaskTime}
            onAutoSlotUnscheduled={handleAutoSlotUnscheduled}
            onMoveBoardItem={handleMoveBoardItem}
            onConnectDependency={handleConnectDependency}
            onAttemptTickSystemGate={handleAttemptTickSystemGate}
            onSignReviewerGate={(id, rationale) => void handleSignReviewerGate(id, rationale)}
            onToggleSelectGate={(id) =>
              setSelectedGateIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
            onBatchApproveSelectedGates={() => {
              const ids = [...selectedGateIds];
              ids.forEach((id) => void handleSignReviewerGate(id));
            }}
            onRequestGateRevision={handleRequestGateRevision}
            onOpenCockpit={(viewId) => onSelectTab(viewId)}
            onOpenToolWithContext={(pluginId, mission) => {
              setSelectedMissionId(mission.mission_id);
              onSelectTab(resolvePluginViewRoute(pluginId));
            }}
            onUpdateMissionBindings={(missionId, bindings) => {
              commitReversible('Update mission bindings', (prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId ? { ...m, resource_bindings: bindings } : m,
                ),
              }));
              const updated = state.missions.find((m) => m.mission_id === missionId);
              if (updated) scheduleMissionServerSync({ ...updated, resource_bindings: bindings });
            }}
            onTogglePinTool={(missionId, pluginId) => {
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) => {
                  if (m.mission_id !== missionId) return m;
                  const cur = m.pinned_tool_ids ?? [];
                  const next = cur.includes(pluginId)
                    ? cur.filter((id) => id !== pluginId)
                    : [...cur, pluginId].slice(0, 6);
                  return { ...m, pinned_tool_ids: next };
                }),
              }));
            }}
            onOpenWorkflowDrawer={setWorkflowDrawerOpen}
            onToggleWorkflowExpanded={() => setWorkflowDrawerExpanded((v) => !v)}
            onDispatchWorkflow={(p) => void handleDispatchWorkflow(p)}
            onControlWorkflowRun={(runId, action) => void handleControlWorkflowRun(runId, action)}
            onOpenMissionDossier={(missionId) => {
              setSelectedMissionId(missionId);
              setAltitude('mission_dossier');
            }}
            onStartDeepWorkFocus={handleStartDeepWorkFocus}
            onRequestSwitchEnclave={(target) => setPendingEnclaveTarget(target)}
            onPromoteStagedMission={handlePromoteStagedMission}
            onCancelSwapPrompt={() => setSwapPromptMissionId(null)}
            onResolveClingoConflict={(choice) =>
              commitReversible(`Apply schedule adjustment ${choice}`, (prev) =>
                applyClingoConflictResolution(prev, choice),
              )
            }
            onQuickAddTask={handleQuickAddTask}
            onRollUnfinishedToTomorrow={() => {
              commitReversible('Roll unfinished tasks to tomorrow', (prev) => ({
                ...prev,
                human_tasks: prev.human_tasks.map((t) =>
                  t.custody_tier === prev.active_enclave && !t.completed
                    ? { ...t, deferred_next_cycle: true }
                    : t,
                ),
              }));
              setGateSignSuccess('Rolled unfinished tasks to tomorrow.');
            }}
            onDistillSession={() => {
              if (activeMission) {
                setSelectedMissionId(activeMission.mission_id);
                setAltitude('mission_dossier');
              }
            }}
            onOpenWikilink={handleOpenWikilink}
            ritualHourOverride={ritualHourOverride}
          />
        ) : altitude === 'mission_dossier' ? (
          <MissionDossierAltitude
            projected={projected}
            selectedMissionId={activeMission?.mission_id ?? null}
            oikosSlice={state.oikos_slice}
            shutdownSummary={shutdownSummary}
            onSelectMission={(id) => setSelectedMissionId(id)}
            onUpdateCharter={(missionId, md) => {
              updateState((prev) => ({
                ...prev,
                missions: prev.missions.map((m) =>
                  m.mission_id === missionId ? { ...m, charter_markdown: md } : m,
                ),
              }));
              const m = state.missions.find((x) => x.mission_id === missionId);
              if (m) scheduleMissionServerSync({ ...m, charter_markdown: md });
            }}
            onSyncMissionToVaultNote={(m) => void handleSyncMissionToVaultNote(m)}
            onAddDecision={(missionId, entry) =>
              commitReversible('Add decision', (prev) => ({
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
              commitReversible('Add risk premortem', (prev) => ({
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
              commitReversible('Cycle risk status', (prev) => ({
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
              commitReversible('Add waiting-for item', (prev) => ({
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
            onToggleSubtask={handleToggleSubtask}
            onAddSubtask={handleAddSubtask}
            onExtractDecisionFinding={handleExtractDecisionFinding}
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
            onCompleteFocusBlock={(elapsedMinutes, commitRef) => {
              setLoggedFocusMinutesToday((m) => m + elapsedMinutes);
              if (deepWorkTask) {
                commitReversible('Complete focus session', (prev) => ({
                  ...prev,
                  human_tasks: prev.human_tasks.map((t) =>
                    t.id === deepWorkTask.id
                      ? {
                          ...t,
                          logged_minutes: t.logged_minutes + elapsedMinutes,
                          completed: true,
                          linked_commits: commitRef
                            ? [...(t.linked_commits ?? []), commitRef]
                            : t.linked_commits,
                        }
                      : t,
                  ),
                  missions: prev.missions.map((m) =>
                    m.mission_id === deepWorkTask.mission_id
                      ? {
                          ...m,
                          logged_focus_minutes: (m.logged_focus_minutes ?? 0) + elapsedMinutes,
                        }
                      : m,
                  ),
                }));
                if (!disableLivePolling) {
                  liveActionsRef.current?.recordFocusMinutes({
                    taskId: deepWorkTask.para_task_id ?? deepWorkTask.id,
                    taskTitle: deepWorkTask.title,
                    projectId: deepWorkTask.mission_id,
                    minutes: elapsedMinutes,
                  });
                }
              }
              setGateSignSuccess(
                `Logged ${elapsedMinutes}m focus session${commitRef ? ` · linked ${commitRef}` : ''}.`,
              );
              setAltitude('flight_deck');
            }}
            onOpenQuickCapture={() => setQuickCaptureOpen(true)}
            onExitFocus={() => setAltitude('flight_deck')}
          />
        )}
      </div>

      {/* New Mission Blueprint Wizard (`Shift+N`, PR #166) */}
      {blueprintWizardOpen && (
        <MissionBlueprintModal
          onCreate={handleCreateMissionFromBlueprint}
          onCancel={() => setBlueprintWizardOpen(false)}
        />
      )}

      {/* Universal 10-Second Undo Toast (`Ctrl/Cmd+Z`, UI-INV-05, PR #165) */}
      {undoStack.topEntry && (
        <div
          role="status"
          data-testid="undo-stack-toast"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-border bg-background/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur"
        >
          <span className="text-foreground">{undoStack.topEntry.label}</span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="undo-stack-btn"
            onClick={() => {
              const label = undoStack.undoLast();
              if (label) setGateSignSuccess(`Undid: ${label}`);
            }}
            className="h-6 gap-1 px-2 text-xxs"
          >
            <RotateCcw className="size-3" />
            <span>Undo (⌘Z)</span>
          </Button>
          <button
            type="button"
            aria-label="Dismiss undo"
            onClick={undoStack.dismissTop}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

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
