import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  KeyRound,
  Layers,
  Lock,
  Play,
  Plus,
  Sparkles,
  Terminal,
  Timer,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Progress,
  cn,
} from '@/ui';
import type { PlannerEvent } from '../plannerCalendarEvents';
import {
  ENCLAVE_PROFILES,
  hhmmToMinutes,
  type ActivePaneId,
  type BoardLaneId,
  type CanvasLensId,
  type ClingoCycleVerdict,
  type CustodyEnclave,
  type EnclaveProjectedView,
  type ErgonomicBreakBlock,
  type HumanTaskItem,
  type LineSteeringComment,
  type MissionEntityV1,
  type MissionResourceBindings,
  type OikosSliceState,
  type OpaqueCapacityEnvelope,
  type ProjectedWipSlot,
  type ReviewerGateCard,
  type SystemGateNode,
  type WorkflowRunState,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';
import { QuickAddTaskBar } from './QuickAddTaskBar';
import { InteractiveDagView } from './InteractiveDagView';
import { MissionToolDock } from './MissionToolDock';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { WorkflowDispatchDrawer } from './WorkflowDispatchDrawer';
import { SteerableGateDiff } from './SteerableGateDiff';
import { DailyRitualBanner } from './DailyRitualBanner';
import type { ParsedQuickAddTask } from './workMissionsV2Helpers';

export type FocusedSelection =
  | { kind: 'mission'; id: string }
  | { kind: 'reviewer_gate'; id: string }
  | { kind: 'human_task'; id: string }
  | { kind: 'system_gate'; id: string }
  | { kind: 'opaque_slot'; id: string; enclave: CustodyEnclave };

export interface GateSignErrorBanner {
  gateId: string;
  code: string;
  message: string;
  observedSha256?: string;
}

export interface FlightDeckAltitudeProps {
  projected: EnclaveProjectedView;
  selectedMissionId: string | null;
  lensTab: CanvasLensId;
  activePane: ActivePaneId;
  focusedItem: FocusedSelection | null;
  clingoVerdict: ClingoCycleVerdict;
  oikosSlice: OikosSliceState;
  workflowRuns: WorkflowRunState[];
  workflowDrawerOpen: boolean;
  workflowDrawerExpanded: boolean;
  calendarEvents: PlannerEvent[];
  loggedFocusMinutesToday: number;
  selectedGateIds: string[];
  suggestedFreeSlot: string;
  manualTickNotice: string | null;
  gateSignError: GateSignErrorBanner | null;
  gateSignSuccess: string | null;
  signingBusy: boolean;
  swapPromptMissionId: string | null;
  creatingTask: boolean;
  onSetCreatingTask: (open: boolean) => void;
  onOpenNewMissionWizard: () => void;
  onSelectMission: (missionId: string) => void;
  onFocusItem: (item: FocusedSelection, pane?: ActivePaneId) => void;
  onToggleHumanTask: (taskId: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onNudgeTaskTime: (taskId: string, deltaStartMin: number, deltaDurationMin: number) => void;
  onAutoSlotUnscheduled: () => void;
  onMoveBoardItem: (itemId: string, targetLane: BoardLaneId) => void;
  onConnectDependency: (fromId: string, toId: string) => void;
  onAttemptTickSystemGate: (gateId: string) => void;
  onSignReviewerGate: (gateId: string, rationale?: string) => void;
  onToggleSelectGate: (gateId: string) => void;
  onBatchApproveSelectedGates: () => void;
  onRequestGateRevision: (
    gateId: string,
    feedback: string,
    lineComments?: LineSteeringComment[],
  ) => void;
  onOpenCockpit: (viewId: string) => void;
  onOpenToolWithContext: (pluginId: string, mission: MissionEntityV1) => void;
  onUpdateMissionBindings: (missionId: string, bindings: MissionResourceBindings) => void;
  onTogglePinTool: (missionId: string, pluginId: string) => void;
  onOpenWorkflowDrawer: (open: boolean) => void;
  onToggleWorkflowExpanded: () => void;
  onDispatchWorkflow: (payload: {
    workflow: string;
    tier: '1' | '2' | '3';
    prompt: string;
    taskId?: string;
  }) => void;
  onControlWorkflowRun: (
    runId: string,
    action: 'pause' | 'resume' | 'retry_failed_node' | 'abort_and_bundle',
  ) => void;
  onOpenMissionDossier: (missionId: string) => void;
  onStartDeepWorkFocus: (taskId: string) => void;
  onRequestSwitchEnclave: (target: CustodyEnclave) => void;
  onPromoteStagedMission: (missionId: string, swapSlot?: number) => void;
  onCancelSwapPrompt: () => void;
  onResolveClingoConflict: (choice: 1 | 2 | 3) => void;
  onQuickAddTask: (parsed: ParsedQuickAddTask) => void;
  onRollUnfinishedToTomorrow: () => void;
  onDistillSession: () => void;
  onOpenWikilink: (wikilink: string) => void;
  ritualHourOverride?: number;
}

export function FlightDeckAltitude({
  projected,
  selectedMissionId,
  lensTab,
  focusedItem,
  clingoVerdict,
  oikosSlice,
  workflowRuns,
  workflowDrawerOpen,
  workflowDrawerExpanded,
  calendarEvents,
  loggedFocusMinutesToday,
  selectedGateIds,
  suggestedFreeSlot,
  manualTickNotice,
  gateSignError,
  gateSignSuccess,
  signingBusy,
  swapPromptMissionId,
  creatingTask,
  onSetCreatingTask,
  onOpenNewMissionWizard,
  onSelectMission,
  onFocusItem,
  onToggleHumanTask,
  onToggleSubtask,
  onNudgeTaskTime,
  onAutoSlotUnscheduled,
  onMoveBoardItem,
  onConnectDependency,
  onAttemptTickSystemGate,
  onSignReviewerGate,
  onToggleSelectGate,
  onBatchApproveSelectedGates,
  onRequestGateRevision,
  onOpenCockpit,
  onOpenToolWithContext,
  onUpdateMissionBindings,
  onTogglePinTool,
  onOpenWorkflowDrawer,
  onToggleWorkflowExpanded,
  onDispatchWorkflow,
  onControlWorkflowRun,
  onOpenMissionDossier,
  onStartDeepWorkFocus,
  onRequestSwitchEnclave,
  onPromoteStagedMission,
  onCancelSwapPrompt,
  onResolveClingoConflict,
  onQuickAddTask,
  onRollUnfinishedToTomorrow,
  onDistillSession,
  onOpenWikilink,
  ritualHourOverride,
}: FlightDeckAltitudeProps) {
  const [stagedOpen, setStagedOpen] = useState(false);
  const [unscheduledOpen, setUnscheduledOpen] = useState(true);
  const [groupBoardByMission, setGroupBoardByMission] = useState(false);
  const [revisionOpenFor, setRevisionOpenFor] = useState<string | null>(null);

  const unsatSet = useMemo(() => new Set(clingoVerdict.unsatCoreIds), [clingoVerdict.unsatCoreIds]);
  const selectedGateSet = useMemo(() => new Set(selectedGateIds), [selectedGateIds]);

  const activeMission = useMemo(
    () =>
      projected.visibleActiveMissions.find((m) => m.mission_id === selectedMissionId) ??
      projected.visibleActiveMissions[0] ??
      null,
    [projected.visibleActiveMissions, selectedMissionId],
  );

  const missionHumanTasks = useMemo(
    () =>
      activeMission
        ? projected.humanTasks.filter((t) => t.mission_id === activeMission.mission_id)
        : projected.humanTasks,
    [projected.humanTasks, activeMission],
  );

  const scheduledHumanTasks = useMemo(
    () => missionHumanTasks.filter((t) => !t.unscheduled),
    [missionHumanTasks],
  );
  const unscheduledHumanTasks = useMemo(
    () => missionHumanTasks.filter((t) => t.unscheduled && !t.completed),
    [missionHumanTasks],
  );

  const missionSystemGates = useMemo(
    () =>
      activeMission
        ? projected.systemGates.filter((g) => g.mission_id === activeMission.mission_id)
        : projected.systemGates,
    [projected.systemGates, activeMission],
  );

  const doneHumanCount = missionHumanTasks.filter((t) => t.completed).length;

  const resolvedInspectorTarget = useMemo(() => {
    if (focusedItem?.kind === 'reviewer_gate') {
      const g = projected.rankedReviewerGates.find((x) => x.id === focusedItem.id);
      if (g) return { kind: 'reviewer_gate' as const, gate: g };
    }
    if (focusedItem?.kind === 'human_task') {
      const t = projected.humanTasks.find((x) => x.id === focusedItem.id);
      if (t) return { kind: 'human_task' as const, task: t };
    }
    if (focusedItem?.kind === 'system_gate') {
      const sg = projected.systemGates.find((x) => x.id === focusedItem.id);
      if (sg) return { kind: 'system_gate' as const, gate: sg };
    }
    if (focusedItem?.kind === 'opaque_slot') {
      const op = projected.opaqueCapacityBlocks.find((x) => x.slot_hmac === focusedItem.id);
      if (op) return { kind: 'opaque_slot' as const, block: op };
    }
    if (focusedItem?.kind === 'mission') {
      const m = [...projected.visibleActiveMissions, ...projected.stagedMissions].find(
        (x) => x.mission_id === focusedItem.id,
      );
      if (m) return { kind: 'mission' as const, mission: m };
    }
    if (projected.rankedReviewerGates[0]) {
      return { kind: 'reviewer_gate' as const, gate: projected.rankedReviewerGates[0] };
    }
    if (missionHumanTasks[0]) {
      return { kind: 'human_task' as const, task: missionHumanTasks[0] };
    }
    if (activeMission) {
      return { kind: 'mission' as const, mission: activeMission };
    }
    return null;
  }, [focusedItem, projected, missionHumanTasks, activeMission]);

  return (
    <div
      data-testid="altitude-flight-deck"
      className="min-h-0 flex-1 overflow-y-auto bg-background"
    >
      <div
        className={cn(
          'mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6',
          workflowDrawerOpen && workflowDrawerExpanded
            ? 'xl:grid-cols-[minmax(0,1fr)_36rem]'
            : 'xl:grid-cols-[minmax(0,1fr)_22rem]',
        )}
      >
        {/* MAIN COLUMN (1fr) */}
        <main
          aria-label="Work overview"
          data-testid="flight-deck-center-canvas"
          className="flex min-w-0 flex-col gap-4"
        >
          {/* Time-Aware Morning Kickoff / 60s Evening Shutdown Banner (`PR #167`) */}
          <DailyRitualBanner
            projected={projected}
            loggedFocusMinutesToday={loggedFocusMinutesToday}
            unscheduledCount={unscheduledHumanTasks.length}
            onAutoSlotTopTasks={onAutoSlotUnscheduled}
            onRollUnfinishedToTomorrow={onRollUnfinishedToTomorrow}
            onDistillSession={onDistillSession}
            currentHourOverride={ritualHourOverride}
          />

          {/* Calm Hero Header */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  {friendlyEnclaveName(projected.activeEnclave)}
                </span>
                <span className="rounded-full bg-surface-2 px-2 py-px text-xxs font-medium text-muted-foreground">
                  {projected.activeWipCount}/{projected.maxConcurrentEpics} active
                </span>
              </div>
              <h2 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-foreground">
                {activeMission ? activeMission.title : 'Work Overview'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {missionHumanTasks.length > 0 && (
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
                    doneHumanCount === missionHumanTasks.length
                      ? 'bg-success/15 text-success'
                      : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {doneHumanCount}/{missionHumanTasks.length} tasks done
                </span>
              )}
              <Button
                size="sm"
                variant="outline"
                data-testid="open-workflow-launcher-btn"
                title="Launch Praxis slash workflow (r)"
                onClick={() => onOpenWorkflowDrawer(!workflowDrawerOpen)}
                className="h-7 gap-1 rounded-full px-2.5 text-xs shadow-none"
              >
                <Terminal className="size-3 text-primary" aria-hidden="true" />
                <span>Run workflow</span>
              </Button>
              {activeMission && (
                <button
                  type="button"
                  onClick={() => onOpenMissionDossier(activeMission.mission_id)}
                  className="inline-flex items-center gap-1 rounded-full bg-surface-2/80 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
                >
                  <span>Target {activeMission.chora_forecast.p80_date}</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Contextual 36px Pinned Tool Dock + 72-Plugin Catalog Drawer (`PR #166`, §3.2) */}
          {activeMission && (
            <MissionToolDock
              mission={activeMission}
              onUpdateBindings={onUpdateMissionBindings}
              onTogglePinTool={onTogglePinTool}
              onOpenToolWithContext={onOpenToolWithContext}
            />
          )}

          {/* Schedule Overload Resolution Banner (`SAB-LIFE-05` — Shift+1 / Shift+2 / Shift+3) */}
          {clingoVerdict.status === 'UNSAT' && (
            <div
              role="alert"
              data-testid="clingo-conflict-banner"
              className="space-y-2.5 rounded-xl border border-warning/40 bg-warning/5 p-4 text-xs"
            >
              <div className="flex items-center justify-between gap-2 font-medium text-warning">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span>Your schedule exceeds today&apos;s capacity. Pick a quick adjustment:</span>
                </span>
                <span className="font-mono text-xxs text-muted-foreground">Shift+1..3</span>
              </div>
              <div className="space-y-1.5">
                {clingoVerdict.options.map((opt) => (
                  <button
                    key={opt.choice}
                    type="button"
                    data-testid={`clingo-resolve-${opt.choice}`}
                    onClick={() => onResolveClingoConflict(opt.choice)}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2 text-left text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-surface"
                  >
                    <span className="flex h-5 shrink-0 items-center justify-center rounded bg-surface-2 px-1.5 font-mono text-xxs text-muted-foreground">
                      ⇧{opt.choice}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Automated milestone manual-tick / drag refusal notice (`SAB-UI-03`) */}
          {manualTickNotice && (
            <Alert variant="destructive" data-testid="system-gate-tick-refused-banner">
              <AlertTitle className="text-xs">Automated milestone</AlertTitle>
              <AlertDescription className="text-xs">{manualTickNotice}</AlertDescription>
            </Alert>
          )}

          {/* Confirmation status */}
          {gateSignSuccess && (
            <div
              role="status"
              data-testid="gate-sign-success-banner"
              className="rounded-xl border border-border bg-surface/60 px-4 py-2.5 text-xs text-foreground"
            >
              {gateSignSuccess}
            </div>
          )}

          {/* Token-Parsed Inline Quick-Add Bar (`n`, PR #165 §4.1) */}
          {creatingTask && (
            <QuickAddTaskBar
              missions={projected.visibleActiveMissions}
              defaultMissionId={activeMission?.mission_id ?? 'M-14'}
              suggestedFreeSlot={suggestedFreeSlot}
              onSubmit={onQuickAddTask}
              onClose={() => onSetCreatingTask(false)}
            />
          )}

          {/* LENS 1: TODAY (`cycle`) */}
          {lensTab === 'cycle' && (
            <div className="space-y-5">
              {/* Needs Review (`#043` Unblock-First + Space multi-select batch triage) */}
              {projected.rankedReviewerGates.length > 0 && (
                <section
                  aria-label="Pending reviews"
                  data-testid="unblock-agents-strip"
                  data-plugin-id="inbox.unified_triage_queue"
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between px-0.5">
                    <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      Needs review ({projected.rankedReviewerGates.length})
                    </h3>
                    <div className="flex items-center gap-2">
                      {selectedGateIds.length > 0 ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          data-testid="batch-approve-gates-btn"
                          onClick={onBatchApproveSelectedGates}
                          className="h-6 gap-1 px-2 text-xxs"
                        >
                          <KeyRound className="size-3" />
                          <span>Approve selected ({selectedGateIds.length})</span>
                        </Button>
                      ) : (
                        <span className="text-xxs text-muted-foreground">
                          Space to multi-select · Sorted by Clingo priority
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                    {projected.rankedReviewerGates.map((gate) => {
                      const selected =
                        focusedItem?.kind === 'reviewer_gate' && focusedItem.id === gate.id;
                      const checked = selectedGateSet.has(gate.id);
                      return (
                        <div
                          key={gate.id}
                          data-testid={`unblock-gate-card-${gate.id}`}
                          onClick={() =>
                            onFocusItem({ kind: 'reviewer_gate', id: gate.id }, 'center_canvas')
                          }
                          className={cn(
                            'flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors',
                            selected ? 'bg-primary/10' : 'hover:bg-surface',
                          )}
                        >
                          <div onClick={(e) => e.stopPropagation()} className="flex items-center">
                            <Checkbox
                              checked={checked}
                              aria-label={`Select ${gate.title} for batch review`}
                              onCheckedChange={() => onToggleSelectGate(gate.id)}
                            />
                          </div>
                          <span
                            className="size-2 shrink-0 rounded-full bg-warning"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-foreground">
                              {gate.title}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              Unblocks {gate.downstream_praxis_blocked_count} automated{' '}
                              {gate.downstream_praxis_blocked_count === 1 ? 'run' : 'runs'} · ~
                              {gate.estimated_review_min} min review
                            </div>
                          </div>
                          <span className="shrink-0 text-xs font-medium text-primary">Review</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Collapsible Unscheduled Today Tray + Auto-Slot (`PR #165`, §4.2) */}
              {unscheduledHumanTasks.length > 0 && (
                <section
                  aria-label="Unscheduled today"
                  data-testid="unscheduled-today-tray"
                  className="space-y-2 rounded-xl border border-border bg-surface/40 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setUnscheduledOpen((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
                    >
                      {unscheduledOpen ? (
                        <ChevronDown className="size-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="size-3.5 text-muted-foreground" />
                      )}
                      <span>Unscheduled Today ({unscheduledHumanTasks.length})</span>
                    </button>
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="auto-slot-unscheduled-btn"
                      onClick={onAutoSlotUnscheduled}
                      className="h-7 gap-1 px-2 text-xxs"
                    >
                      <Sparkles className="size-3 text-primary" />
                      <span>Auto-slot into free gaps</span>
                    </Button>
                  </div>
                  {unscheduledOpen && (
                    <div className="space-y-1.5 pt-1">
                      {unscheduledHumanTasks.map((t) => (
                        <div
                          key={t.id}
                          onClick={() => onFocusItem({ kind: 'human_task', id: t.id })}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs hover:border-primary/40"
                        >
                          <span className="truncate font-medium text-foreground">{t.title}</span>
                          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-xxs tabular-nums text-muted-foreground">
                            ~{t.duration_min}m
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Today's Interactive Schedule (Drag/Resize + Subtasks + CalDAV + Opaque Blocks) */}
              <ScheduleList
                humanTasks={scheduledHumanTasks}
                systemGates={missionSystemGates}
                breaks={projected.breaks}
                opaqueBlocks={projected.opaqueCapacityBlocks}
                calendarEvents={calendarEvents}
                focusedItem={focusedItem}
                unsatSet={unsatSet}
                onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
                onToggleHumanTask={onToggleHumanTask}
                onToggleSubtask={onToggleSubtask}
                onNudgeTaskTime={onNudgeTaskTime}
                onAttemptTickSystemGate={onAttemptTickSystemGate}
                onStartDeepWorkFocus={onStartDeepWorkFocus}
                onLaunchWorkflowForTask={() => onOpenWorkflowDrawer(true)}
                onRequestSwitchEnclave={onRequestSwitchEnclave}
              />
            </div>
          )}

          {/* LENS 2: INTERACTIVE SVG DEPENDENCIES GRAPH (`dag`, PR #165 §4.2) */}
          {lensTab === 'dag' && (
            <div data-testid="dag-lens-surface">
              <InteractiveDagView
                projected={projected}
                focusedItem={focusedItem}
                onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
                onConnectDependency={onConnectDependency}
              />
            </div>
          )}

          {/* LENS 3: INTERACTIVE 5-LANE BOARD (`board`, PR #165 §4.2) */}
          {lensTab === 'board' && (
            <BoardView
              gates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              missions={projected.visibleActiveMissions}
              groupByMission={groupBoardByMission}
              onToggleGroupByMission={() => setGroupBoardByMission((v) => !v)}
              focusedItem={focusedItem}
              onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
              onMoveBoardItem={onMoveBoardItem}
            />
          )}
        </main>

        {/* RIGHT CONTEXTUAL RAIL (`22rem`, expandable to `36rem` for Workflow Launcher / Diffs) */}
        <aside
          aria-label="Details and missions"
          data-testid="flight-deck-right-inspector"
          className="flex min-w-0 flex-col gap-5"
        >
          {/* Inline Workflow Dispatch Drawer (`r`, PR #166 §4.3) */}
          {workflowDrawerOpen && (
            <WorkflowDispatchDrawer
              mission={activeMission}
              defaultWorkflow={
                focusedItem?.kind === 'human_task'
                  ? projected.humanTasks.find((t) => t.id === focusedItem.id)?.workflow_hint ??
                    '/implement'
                  : '/implement'
              }
              taskId={focusedItem?.kind === 'human_task' ? focusedItem.id : undefined}
              oikosSlice={oikosSlice}
              activeRuns={workflowRuns}
              expanded={workflowDrawerExpanded}
              onToggleExpanded={onToggleWorkflowExpanded}
              onDispatch={onDispatchWorkflow}
              onControlRun={onControlWorkflowRun}
              onClose={() => onOpenWorkflowDrawer(false)}
            />
          )}

          {/* Contextual Detail Card (`UI-INV-05` selection != mutation) */}
          <div className="rounded-xl border border-border bg-surface/50 p-4">
            {!resolvedInspectorTarget ? (
              <p className="text-xs text-muted-foreground">
                Select a task, review, or milestone to see details.
              </p>
            ) : resolvedInspectorTarget.kind === 'reviewer_gate' ? (
              <ReviewDetailCard
                gate={resolvedInspectorTarget.gate}
                signingBusy={signingBusy}
                gateSignError={
                  gateSignError?.gateId === resolvedInspectorTarget.gate.id ? gateSignError : null
                }
                revisionOpen={revisionOpenFor === resolvedInspectorTarget.gate.id}
                onToggleRevision={() =>
                  setRevisionOpenFor((cur) =>
                    cur === resolvedInspectorTarget.gate.id ? null : resolvedInspectorTarget.gate.id,
                  )
                }
                onSign={() => onSignReviewerGate(resolvedInspectorTarget.gate.id)}
                onSubmitLineSteering={(gateId, comments, summary) => {
                  onRequestGateRevision(gateId, summary, comments);
                  setRevisionOpenFor(null);
                }}
                onOpenCockpit={() => onOpenCockpit(resolvedInspectorTarget.gate.cockpit_view_id)}
              />
            ) : resolvedInspectorTarget.kind === 'human_task' ? (
              <TaskDetailCard
                task={resolvedInspectorTarget.task}
                onToggleComplete={() => onToggleHumanTask(resolvedInspectorTarget.task.id)}
                onStartFocus={() => onStartDeepWorkFocus(resolvedInspectorTarget.task.id)}
                onLaunchWorkflow={() => onOpenWorkflowDrawer(true)}
                onOpenWikilink={onOpenWikilink}
              />
            ) : resolvedInspectorTarget.kind === 'system_gate' ? (
              <MilestoneDetailCard
                gate={resolvedInspectorTarget.gate}
                onAttemptManualTick={() => onAttemptTickSystemGate(resolvedInspectorTarget.gate.id)}
                onOpenCockpit={() => onOpenCockpit(resolvedInspectorTarget.gate.cockpit_view_id)}
              />
            ) : resolvedInspectorTarget.kind === 'opaque_slot' ? (
              <OpaqueBusyDetailCard
                block={resolvedInspectorTarget.block}
                onSwitchEnclave={() =>
                  onRequestSwitchEnclave(resolvedInspectorTarget.block.custody_tier)
                }
              />
            ) : (
              <MissionDetailCard
                mission={resolvedInspectorTarget.mission}
                onOpenDossier={() => onOpenMissionDossier(resolvedInspectorTarget.mission.mission_id)}
                onOpenWikilink={onOpenWikilink}
              />
            )}
          </div>

          {/* Active Missions & Backlog Card (`UI-INV-01` WIP cap) */}
          <div
            data-testid="flight-deck-left-rail"
            className="space-y-3 rounded-xl border border-border bg-surface/50 p-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Active Missions ({projected.activeWipCount}/{projected.maxConcurrentEpics})
              </h3>
              <button
                type="button"
                data-testid="new-mission-btn"
                title="New Mission Blueprint Wizard (Shift+N)"
                onClick={onOpenNewMissionWizard}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>New</span>
              </button>
            </div>

            <div className="space-y-2" data-testid="active-wip-slots">
              {projected.wipSlots.map((slot) => (
                <MissionSlotCard
                  key={slot.wip_slot}
                  slot={slot}
                  humanTasks={projected.humanTasks}
                  selected={
                    slot.kind === 'visible_mission' &&
                    slot.mission.mission_id === activeMission?.mission_id
                  }
                  onSelectMission={(id) => {
                    onSelectMission(id);
                    onFocusItem({ kind: 'mission', id }, 'left_rail');
                  }}
                  onOpenDossier={onOpenMissionDossier}
                  onRequestSwitchEnclave={onRequestSwitchEnclave}
                />
              ))}
            </div>

            {/* Collapsible Backlog */}
            {projected.stagedMissions.length > 0 && (
              <div className="border-t border-border/70 pt-2.5">
                <button
                  type="button"
                  aria-expanded={stagedOpen}
                  onClick={() => setStagedOpen((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>Backlog ({projected.stagedMissions.length})</span>
                  {stagedOpen ? (
                    <ChevronDown className="size-3.5" />
                  ) : (
                    <ChevronRight className="size-3.5" />
                  )}
                </button>
                {stagedOpen && (
                  <div className="mt-2 space-y-1.5" data-testid="staged-missions-list">
                    {projected.stagedMissions.map((m) => (
                      <div
                        key={m.mission_id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">{m.title}</div>
                          <div className="text-xxs text-muted-foreground">
                            {m.weekly_hours_target.toFixed(0)}h/wk · Est. {m.chora_forecast.p50_date}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid={`activate-staged-${m.mission_id}`}
                          onClick={() => onPromoteStagedMission(m.mission_id)}
                          className="h-7 shrink-0 px-2 text-xs"
                        >
                          Activate
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Clean WIP-Cap Swap Modal (`UI-INV-01`) */}
      {swapPromptMissionId && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="wip-swap-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-background p-5 shadow-xl">
            <h2 className="text-sm font-semibold">Replace an active mission?</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              You have {projected.activeWipCount} of {projected.maxConcurrentEpics} active mission
              slots in use. Choose which slot to move to backlog:
            </p>
            <div className="space-y-1.5">
              {projected.wipSlots.map((slot) => (
                <button
                  key={slot.wip_slot}
                  type="button"
                  data-testid={`swap-into-slot-${slot.wip_slot}`}
                  onClick={() => onPromoteStagedMission(swapPromptMissionId, slot.wip_slot)}
                  className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2.5 text-left text-xs transition-colors hover:bg-surface"
                >
                  <span className="truncate font-medium">
                    {slot.kind === 'visible_mission'
                      ? slot.mission.title
                      : slot.kind === 'opaque_mission_slot'
                        ? `Locked slot (${friendlyEnclaveName(slot.custody_tier)})`
                        : `Open slot ${slot.wip_slot}`}
                  </span>
                  <span className="shrink-0 text-primary">Swap</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end pt-1">
              <Button size="sm" variant="outline" onClick={onCancelSwapPrompt}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Interactive Today Schedule (15m nudge/resize, inline subtasks, CalDAV, opaque blocks)
// ---------------------------------------------------------------------------

function ScheduleList({
  humanTasks,
  systemGates,
  breaks,
  opaqueBlocks,
  calendarEvents,
  focusedItem,
  unsatSet,
  onFocusItem,
  onToggleHumanTask,
  onToggleSubtask,
  onNudgeTaskTime,
  onAttemptTickSystemGate,
  onStartDeepWorkFocus,
  onLaunchWorkflowForTask,
  onRequestSwitchEnclave,
}: {
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  breaks: ErgonomicBreakBlock[];
  opaqueBlocks: OpaqueCapacityEnvelope[];
  calendarEvents: PlannerEvent[];
  focusedItem: FocusedSelection | null;
  unsatSet: ReadonlySet<string>;
  onFocusItem: (item: FocusedSelection) => void;
  onToggleHumanTask: (taskId: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onNudgeTaskTime: (taskId: string, deltaStartMin: number, deltaDurationMin: number) => void;
  onAttemptTickSystemGate: (gateId: string) => void;
  onStartDeepWorkFocus: (taskId: string) => void;
  onLaunchWorkflowForTask: (taskId: string) => void;
  onRequestSwitchEnclave: (target: CustodyEnclave) => void;
}) {
  const [expandedSubtasks, setExpandedSubtasks] = useState<Record<string, boolean>>({});
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  type Row =
    | { sortMin: number; kind: 'human_task'; item: HumanTaskItem }
    | { sortMin: number; kind: 'system_gate'; item: SystemGateNode }
    | { sortMin: number; kind: 'break'; item: ErgonomicBreakBlock }
    | { sortMin: number; kind: 'calendar'; item: PlannerEvent }
    | { sortMin: number; kind: 'opaque'; item: OpaqueCapacityEnvelope };

  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [
      ...humanTasks.map((item) => ({
        sortMin: hhmmToMinutes(item.start_hhmm),
        kind: 'human_task' as const,
        item,
      })),
      ...systemGates.map((item) => ({
        sortMin: hhmmToMinutes(item.start_hhmm) + 1,
        kind: 'system_gate' as const,
        item,
      })),
      ...breaks.map((item) => ({
        sortMin: hhmmToMinutes(item.start_hhmm),
        kind: 'break' as const,
        item,
      })),
      ...calendarEvents
        .filter((e) => !e.allDay && e.start)
        .map((item) => ({
          sortMin: hhmmToMinutes(item.start!),
          kind: 'calendar' as const,
          item,
        })),
      ...opaqueBlocks.map((item) => ({
        sortMin: hhmmToMinutes(item.start_hhmm),
        kind: 'opaque' as const,
        item,
      })),
    ];
    return all.sort((a, b) => a.sortMin - b.sortMin);
  }, [humanTasks, systemGates, breaks, calendarEvents, opaqueBlocks]);

  return (
    <section aria-label="Today's schedule" data-testid="dual-track-timeline" className="space-y-2">
      <div className="flex items-center justify-between px-0.5">
        <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Today&apos;s schedule
        </h3>
        <span className="text-xxs text-muted-foreground">
          Drag or [ / ] to nudge 15m · Tasks &amp; automated milestones
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface/40 p-6 text-center text-xs text-muted-foreground">
          Nothing scheduled yet. Press <kbd className="rounded bg-surface-2 px-1">n</kbd> to quick-add a task.
        </div>
      ) : (
        <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
          {rows.map((row) => {
            if (row.kind === 'human_task') {
              const task = row.item;
              const selected = focusedItem?.kind === 'human_task' && focusedItem.id === task.id;
              const inUnsat = unsatSet.has(task.id);
              const subs = task.subtasks ?? [];
              const subDone = subs.filter((s) => s.done).length;
              const isExpanded = Boolean(expandedSubtasks[task.id]);

              return (
                <div
                  key={task.id}
                  draggable
                  onDragStart={() => setDragTaskId(task.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragTaskId && dragTaskId !== task.id) {
                      const dragged = humanTasks.find((t) => t.id === dragTaskId);
                      if (dragged) {
                        const delta = hhmmToMinutes(task.start_hhmm) - hhmmToMinutes(dragged.start_hhmm);
                        onNudgeTaskTime(dragTaskId, delta, 0);
                      }
                    }
                    setDragTaskId(null);
                  }}
                  data-testid={`human-task-node-${task.id}`}
                  data-unsat-core={inUnsat ? 'true' : undefined}
                  onClick={() => onFocusItem({ kind: 'human_task', id: task.id })}
                  className={cn(
                    'group transition-colors',
                    selected ? 'bg-primary/10' : 'hover:bg-surface',
                    inUnsat && 'border-l-2 border-l-warning bg-warning/5',
                  )}
                >
                  <div className="flex cursor-pointer items-center gap-2.5 px-4 py-3">
                    <GripVertical
                      className="size-3.5 shrink-0 cursor-grab text-muted-foreground/40 group-hover:text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="w-12 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                      {task.start_hhmm}
                    </span>
                    <div onClick={(e) => e.stopPropagation()} className="flex items-center">
                      <Checkbox
                        checked={task.completed}
                        data-testid={`toggle-human-task-${task.id}`}
                        aria-label={`Complete ${task.title}`}
                        onCheckedChange={() => onToggleHumanTask(task.id)}
                      />
                    </div>
                    {subs.length > 0 && (
                      <button
                        type="button"
                        aria-label={`Toggle subtasks for ${task.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedSubtasks((p) => ({ ...p, [task.id]: !p[task.id] }));
                        }}
                        className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xxs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      >
                        {isExpanded ? (
                          <ChevronDown className="size-3" />
                        ) : (
                          <ChevronRight className="size-3" />
                        )}
                        <span className="tabular-nums">
                          {subDone}/{subs.length}
                        </span>
                      </button>
                    )}
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-sm text-foreground',
                        task.completed && 'line-through text-muted-foreground',
                      )}
                    >
                      {task.title}
                    </span>
                    {task.workflow_hint && (
                      <button
                        type="button"
                        title={`Launch ${task.workflow_hint}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onFocusItem({ kind: 'human_task', id: task.id });
                          onLaunchWorkflowForTask(task.id);
                        }}
                        className="hidden items-center gap-0.5 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-xxs text-primary hover:bg-primary/20 sm:inline-flex"
                      >
                        <Play className="size-2.5" />
                        <span>{task.workflow_hint}</span>
                      </button>
                    )}
                    {/* 15m resize & nudge hover controls */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="hidden items-center gap-0.5 opacity-0 transition-opacity group-hover:flex group-hover:opacity-100"
                    >
                      <button
                        type="button"
                        title="Resize -15m"
                        onClick={() => onNudgeTaskTime(task.id, 0, -15)}
                        className="rounded px-1 text-xxs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      >
                        -15m
                      </button>
                      <button
                        type="button"
                        title="Resize +15m"
                        onClick={() => onNudgeTaskTime(task.id, 0, 15)}
                        className="rounded px-1 text-xxs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      >
                        +15m
                      </button>
                    </div>
                    <span className="shrink-0 rounded-full bg-surface-2/80 px-2 py-0.5 text-xxs tabular-nums text-muted-foreground">
                      {task.duration_min}m
                    </span>
                    <TaskAgentButton source="work" id={task.id} title={task.title} details={task.spec_markdown}
                      enclave={task.custody_tier} done={task.completed} />
                    <button
                      type="button"
                      title="Focus on this task (f)"
                      aria-label={`Focus on ${task.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartDeepWorkFocus(task.id);
                      }}
                      className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-surface-2 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Timer className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Inline Subtasks Expansion (`PR #165`, §4.2) */}
                  {isExpanded && subs.length > 0 && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="space-y-1 border-t border-border/50 bg-background/60 py-2 pl-20 pr-4"
                    >
                      {subs.map((sub) => (
                        <label
                          key={sub.id}
                          className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                        >
                          <Checkbox
                            checked={sub.done}
                            onCheckedChange={() => onToggleSubtask(task.id, sub.id)}
                          />
                          <span className={cn(sub.done && 'line-through text-muted-foreground')}>
                            {sub.title}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            if (row.kind === 'system_gate') {
              const sg = row.item;
              const selected = focusedItem?.kind === 'system_gate' && focusedItem.id === sg.id;
              return (
                <div
                  key={sg.id}
                  data-testid={`system-gate-node-${sg.id}`}
                  data-gate-state={sg.state}
                  onClick={() => onFocusItem({ kind: 'system_gate', id: sg.id })}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors',
                    selected ? 'bg-primary/10' : 'hover:bg-surface',
                  )}
                >
                  <span className="w-12 shrink-0 pl-5 font-mono text-xs tabular-nums text-muted-foreground">
                    {sg.start_hhmm}
                  </span>
                  <button
                    type="button"
                    data-testid={`system-gate-badge-${sg.id}`}
                    aria-label={`Automated milestone ${sg.title}`}
                    title="Completed automatically upon verification"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAttemptTickSystemGate(sg.id);
                    }}
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center text-sm leading-none',
                      sg.state === 'VERIFIED_RECEIPT'
                        ? 'text-success'
                        : sg.state === 'PAUSED_HUMAN_GATE'
                          ? 'text-warning'
                          : 'text-primary',
                    )}
                  >
                    ◈
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-foreground">{sg.title}</div>
                  </div>
                  <MilestoneStatusPill state={sg.state} />
                </div>
              );
            }

            if (row.kind === 'calendar') {
              const ev = row.item;
              return (
                <div
                  key={`cal-${ev.id}`}
                  className="flex items-center gap-3 bg-primary/5 px-4 py-2.5 text-xs text-foreground"
                >
                  <span className="w-12 shrink-0 pl-5 font-mono tabular-nums text-muted-foreground">
                    {ev.start}
                  </span>
                  <Calendar className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{ev.title}</span>
                  <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-xxs text-muted-foreground">
                    CalDAV · Hard
                  </span>
                </div>
              );
            }

            if (row.kind === 'break') {
              const brk = row.item;
              return (
                <div
                  key={brk.id}
                  className="flex items-center gap-3 bg-surface/30 px-4 py-2 text-xs text-muted-foreground"
                >
                  <span className="w-12 shrink-0 pl-5 font-mono tabular-nums">{brk.start_hhmm}</span>
                  <Clock className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
                  <span className="flex-1 truncate">Break</span>
                  <span className="tabular-nums">{brk.duration_min}m</span>
                </div>
              );
            }

            const op = row.item;
            const selected =
              focusedItem?.kind === 'opaque_slot' && focusedItem.id === op.slot_hmac;
            return (
              <button
                key={op.slot_hmac}
                type="button"
                data-testid={`opaque-capacity-slot-${op.custody_tier}`}
                data-slot-hmac={op.slot_hmac}
                onClick={() =>
                  onFocusItem({
                    kind: 'opaque_slot',
                    id: op.slot_hmac,
                    enclave: op.custody_tier,
                  })
                }
                onDoubleClick={() => onRequestSwitchEnclave(op.custody_tier)}
                className={cn(
                  'flex w-full items-center gap-3 bg-surface-2/40 px-4 py-2.5 text-left text-xs text-muted-foreground transition-colors',
                  selected ? 'bg-primary/10 text-foreground' : 'hover:bg-surface-2/70',
                )}
              >
                <span className="w-12 shrink-0 pl-5 font-mono tabular-nums">{op.start_hhmm}</span>
                <Lock className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  [{ENCLAVE_PROFILES[op.custody_tier].shortTag} • {(op.duration_min / 60).toFixed(1)}
                  h Busy]
                </span>
                <span className="shrink-0 font-mono text-xxs">
                  {op.start_hhmm}–{op.end_hhmm}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function MilestoneStatusPill({ state }: { state: SystemGateNode['state'] }) {
  const map: Record<SystemGateNode['state'], { label: string; cls: string }> = {
    PAUSED_HUMAN_GATE: { label: 'Waiting on review', cls: 'bg-warning/15 text-warning' },
    RUNNING_CELL: { label: 'Running', cls: 'bg-primary/15 text-primary' },
    VERIFIED_RECEIPT: { label: 'Verified', cls: 'bg-success/15 text-success' },
    QUEUED_CELL: { label: 'Queued', cls: 'bg-surface-2 text-muted-foreground' },
  };
  const info = map[state];
  return (
    <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium', info.cls)}>
      {info.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Interactive 5-Lane Board (Drag-and-Drop + Mission Swimlanes + Aging + UI-INV-03 Guard)
// ---------------------------------------------------------------------------

const BOARD_LANES: ReadonlyArray<{ id: BoardLaneId; label: string; wipWarn?: number }> = [
  { id: 'ready', label: 'Ready' },
  { id: 'in_flight_human', label: 'In Progress', wipWarn: 3 },
  { id: 'in_flight_agent', label: 'Running', wipWarn: 4 },
  { id: 'awaiting_sign_off', label: 'Needs Review', wipWarn: 4 },
  { id: 'verified', label: 'Done' },
];

function BoardView({
  gates,
  humanTasks,
  systemGates,
  missions,
  groupByMission,
  onToggleGroupByMission,
  focusedItem,
  onFocusItem,
  onMoveBoardItem,
}: {
  gates: ReviewerGateCard[];
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  missions: MissionEntityV1[];
  groupByMission: boolean;
  onToggleGroupByMission: () => void;
  focusedItem: FocusedSelection | null;
  onFocusItem: (item: FocusedSelection) => void;
  onMoveBoardItem: (itemId: string, targetLane: BoardLaneId) => void;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverLane, setDragOverLane] = useState<BoardLaneId | null>(null);

  const byLane = useMemo(() => {
    const map: Record<
      BoardLaneId,
      Array<{
        id: string;
        missionId: string;
        title: string;
        subtitle: string;
        agedDays?: number;
        isSystemGate?: boolean;
        selection: FocusedSelection;
      }>
    > = {
      ready: [],
      in_flight_human: [],
      in_flight_agent: [],
      awaiting_sign_off: [],
      verified: [],
    };
    for (const g of gates) {
      map.awaiting_sign_off.push({
        id: g.id,
        missionId: g.mission_id,
        title: g.title,
        subtitle: `Unblocks ${g.downstream_praxis_blocked_count} runs`,
        selection: { kind: 'reviewer_gate', id: g.id },
      });
    }
    for (const sg of systemGates) {
      const lane: BoardLaneId =
        sg.state === 'VERIFIED_RECEIPT'
          ? 'verified'
          : sg.state === 'PAUSED_HUMAN_GATE'
            ? 'awaiting_sign_off'
            : sg.state === 'RUNNING_CELL'
              ? 'in_flight_agent'
              : 'ready';
      map[lane].push({
        id: sg.id,
        missionId: sg.mission_id,
        title: `◈ ${sg.title}`,
        subtitle: `Automated · ${sg.engine}`,
        isSystemGate: true,
        selection: { kind: 'system_gate', id: sg.id },
      });
    }
    for (const t of humanTasks) {
      const lane: BoardLaneId = t.completed
        ? 'verified'
        : t.board_lane ?? (t.blocked_by.length > 0 ? 'ready' : 'in_flight_human');
      map[lane].push({
        id: t.id,
        missionId: t.mission_id,
        title: t.title,
        subtitle: `${t.duration_min}m · ${t.energy}`,
        agedDays: t.aged_days,
        selection: { kind: 'human_task', id: t.id },
      });
    }
    return map;
  }, [gates, humanTasks, systemGates]);

  return (
    <section aria-label="Board" data-testid="board-lens-surface" className="space-y-3">
      <div className="flex items-center justify-between px-0.5 text-xs">
        <span className="text-xxs text-muted-foreground">
          Drag cards or press Shift+H / Shift+L · ◈ gates verify via backend receipts only
        </span>
        <Button
          size="sm"
          variant={groupByMission ? 'secondary' : 'outline'}
          onClick={onToggleGroupByMission}
          className="h-7 gap-1 px-2 text-xxs"
        >
          <Layers className="size-3" />
          <span>Group by Mission</span>
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {BOARD_LANES.map((lane) => {
          const items = byLane[lane.id];
          const wipWarn = lane.wipWarn && items.length > lane.wipWarn;
          return (
            <div
              key={lane.id}
              data-testid={`board-lane-${lane.id}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverLane(lane.id);
              }}
              onDragLeave={() => setDragOverLane((cur) => (cur === lane.id ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                const droppedId = e.dataTransfer.getData('text/plain') || draggingId;
                setDragOverLane(null);
                setDraggingId(null);
                if (droppedId) onMoveBoardItem(droppedId, lane.id);
              }}
              className={cn(
                'flex flex-col gap-2 rounded-xl border bg-surface/40 p-3 transition-colors',
                dragOverLane === lane.id ? 'border-primary bg-primary/5' : 'border-border',
              )}
            >
              <div className="flex items-center justify-between px-0.5">
                <span className="text-xs font-semibold text-foreground">{lane.label}</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-px text-xxs tabular-nums',
                    wipWarn
                      ? 'bg-warning/20 font-medium text-warning'
                      : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {items.length}
                  {wipWarn ? ' WIP!' : ''}
                </span>
              </div>
              {items.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground/70">Drop here</p>
              ) : (
                items.map((card) => (
                  <div
                    key={card.id}
                    draggable
                    data-testid={`board-card-${card.id}`}
                    onDragStart={(e) => {
                      setDraggingId(card.id);
                      e.dataTransfer.setData('text/plain', card.id);
                    }}
                    onClick={() => onFocusItem(card.selection)}
                    className={cn(
                      'cursor-grab rounded-lg border p-2.5 text-left transition-colors active:cursor-grabbing',
                      focusedItem?.id === card.id
                        ? 'border-primary/50 bg-primary/10'
                        : 'border-border bg-background hover:bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium leading-snug text-foreground">
                        {card.title}
                      </span>
                      {card.agedDays && card.agedDays >= 2 && (
                        <span className="shrink-0 rounded bg-warning/15 px-1 py-px text-[10px] text-warning">
                          {card.agedDays}d
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xxs text-muted-foreground">
                      <span>{card.subtitle}</span>
                      {groupByMission && (
                        <span className="font-mono text-[10px]">
                          {missions.find((m) => m.mission_id === card.missionId)?.mission_id ??
                            card.missionId}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Right Rail Cards
// ---------------------------------------------------------------------------

function MissionSlotCard({
  slot,
  humanTasks,
  selected,
  onSelectMission,
  onOpenDossier,
  onRequestSwitchEnclave,
}: {
  slot: ProjectedWipSlot;
  humanTasks: HumanTaskItem[];
  selected: boolean;
  onSelectMission: (id: string) => void;
  onOpenDossier: (id: string) => void;
  onRequestSwitchEnclave: (enclave: CustodyEnclave) => void;
}) {
  if (slot.kind === 'empty_slot') {
    return (
      <div className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
        Slot {slot.wip_slot} open
      </div>
    );
  }
  if (slot.kind === 'opaque_mission_slot') {
    return (
      <button
        type="button"
        data-testid={`opaque-wip-slot-${slot.wip_slot}`}
        data-slot-hmac={slot.slot_hmac}
        onClick={() => onRequestSwitchEnclave(slot.custody_tier)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/40 p-3 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-2/70"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-medium text-foreground/85">
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            <span>[LOCKED ENCLAVE SLOT]</span>
          </div>
          <div className="mt-0.5 text-xxs">
            {friendlyEnclaveName(slot.custody_tier)} · {slot.weekly_hours_reserved.toFixed(0)}h/wk
          </div>
        </div>
        <span className="shrink-0 text-xxs text-primary">Switch</span>
      </button>
    );
  }

  const { mission } = slot;
  const tasks = humanTasks.filter((t) => t.mission_id === mission.mission_id);
  const done = tasks.filter((t) => t.completed).length;
  const pct = tasks.length > 0 ? Math.round((done / tasks.length) * 100) : 0;

  return (
    <div
      data-testid={`active-mission-card-${mission.mission_id}`}
      onClick={() => onSelectMission(mission.mission_id)}
      onDoubleClick={() => onOpenDossier(mission.mission_id)}
      className={cn(
        'cursor-pointer space-y-2 rounded-lg border p-3 transition-colors',
        selected ? 'border-primary/40 bg-primary/8' : 'border-border bg-background hover:bg-surface',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-foreground">{mission.title}</div>
          <div className="mt-0.5 text-xxs text-muted-foreground">
            Est. {mission.chora_forecast.p50_date} – {mission.chora_forecast.p80_date}
          </div>
        </div>
        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">
          {done}/{tasks.length}
        </span>
      </div>
      <Progress value={pct} className="h-1.5" />
    </div>
  );
}

function ReviewDetailCard({
  gate,
  signingBusy,
  gateSignError,
  revisionOpen,
  onToggleRevision,
  onSign,
  onSubmitLineSteering,
  onOpenCockpit,
}: {
  gate: ReviewerGateCard;
  signingBusy: boolean;
  gateSignError: GateSignErrorBanner | null;
  revisionOpen: boolean;
  onToggleRevision: () => void;
  onSign: () => void;
  onSubmitLineSteering: (
    gateId: string,
    comments: LineSteeringComment[],
    summary: string,
  ) => void;
  onOpenCockpit: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-reviewer-gate">
      <div>
        <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-warning">
          Pending review
        </span>
        <h3 className="mt-1 text-sm font-semibold text-foreground">{gate.title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Approving unblocks {gate.downstream_praxis_blocked_count} automated{' '}
          {gate.downstream_praxis_blocked_count === 1 ? 'run' : 'runs'} · {gate.verification_tier}
        </p>
      </div>

      {gateSignError && (
        <Alert variant="destructive" data-testid="inspector-artifact-drift-alert">
          <AlertTitle className="text-xs">{gateSignError.code}</AlertTitle>
          <AlertDescription className="text-xs">{gateSignError.message}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          disabled={signingBusy}
          data-testid="sign-ed25519-gate-btn"
          title="Approve & sign with Ed25519 (s)"
          onClick={onSign}
          className="w-full gap-1.5 text-xs"
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
          <span>Approve &amp; sign</span>
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant="outline"
            data-testid="request-revision-btn"
            title="Line-anchored steering feedback (Shift+R)"
            onClick={onToggleRevision}
            className="text-xs"
          >
            Request changes
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="open-full-diff-btn"
            onClick={onOpenCockpit}
            className="gap-1 text-xs"
          >
            <span>Open tool</span>
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Steerable Line-Anchored Diff & Visual 409 ArtifactDrift Comparison (`PR #166`, `SAB-UI-04`) */}
      <details
        open={Boolean(gateSignError || revisionOpen)}
        className="border-t border-border/70 pt-2.5 text-xs"
      >
        <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
          Verification details &amp; diff
        </summary>
        <div className="mt-2 space-y-2" data-testid="inspector-gate-diff">
          <div className="truncate font-mono text-xxs text-muted-foreground">
            {gate.artifact_ref} · {gate.artifact_sha256.slice(0, 12)}…
          </div>
          {gate.ears_requirements.length > 0 && (
            <ul className="space-y-1 text-xxs text-muted-foreground">
              {gate.ears_requirements.map((req) => (
                <li key={req}>• {req}</li>
              ))}
            </ul>
          )}
          <SteerableGateDiff
            gate={gate}
            driftObservedSha256={gateSignError?.observedSha256}
            onSubmitSteeringComments={onSubmitLineSteering}
          />
        </div>
      </details>
    </div>
  );
}

function TaskDetailCard({
  task,
  onToggleComplete,
  onStartFocus,
  onLaunchWorkflow,
  onOpenWikilink,
}: {
  task: HumanTaskItem;
  onToggleComplete: () => void;
  onStartFocus: () => void;
  onLaunchWorkflow: () => void;
  onOpenWikilink: (wl: string) => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-human-task">
      <div>
        <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Task · {task.unscheduled ? 'Unscheduled' : task.start_hhmm} ({task.duration_min}m)
        </span>
        <h3 className="mt-1 text-sm font-semibold text-foreground">{task.title}</h3>
      </div>

      <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
        {task.spec_markdown}
      </p>

      {task.wikilinks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {task.wikilinks.map((wl) => (
            <button
              key={wl}
              type="button"
              onClick={() => onOpenWikilink(wl)}
              className="rounded-md border border-border bg-background px-2 py-0.5 text-xxs text-primary hover:bg-surface"
            >
              {wl.replace(/^\[\[|\]\]$/g, '')}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 pt-1">
        <Button size="sm" variant="outline" onClick={onToggleComplete} className="text-xs">
          {task.completed ? 'Mark open' : 'Mark done'}
        </Button>
        <Button size="sm" onClick={onStartFocus} className="gap-1.5 text-xs">
          <Timer className="size-3.5" aria-hidden="true" />
          <span>Focus</span>
        </Button>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={onLaunchWorkflow}
        className="h-7 w-full gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <Terminal className="size-3" />
        <span>Run {task.workflow_hint ?? '/implement'} on this task (r)</span>
      </Button>
    </div>
  );
}

function MilestoneDetailCard({
  gate,
  onAttemptManualTick,
  onOpenCockpit,
}: {
  gate: SystemGateNode;
  onAttemptManualTick: () => void;
  onOpenCockpit: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-system-gate">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Automated · {gate.engine}
        </span>
        <MilestoneStatusPill state={gate.state} />
      </div>
      <h3 className="text-sm font-semibold text-foreground">{gate.title}</h3>
      <p className="text-xs text-muted-foreground">
        Completes automatically once verified by{' '}
        <span className="font-medium text-foreground">{gate.required_receipt_kind}</span>.
      </p>
      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          onClick={onOpenCockpit}
          data-testid="drill-in-system-cockpit-btn"
          className="w-full gap-1 text-xs"
        >
          <span>Open {gate.engine}</span>
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="attempt-manual-tick-btn"
          onClick={onAttemptManualTick}
          className="text-xs text-muted-foreground"
        >
          Why can&apos;t I check this off?
        </Button>
      </div>
    </div>
  );
}

function OpaqueBusyDetailCard({
  block,
  onSwitchEnclave,
}: {
  block: OpaqueCapacityEnvelope;
  onSwitchEnclave: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-opaque-slot">
      <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Private workspace block
      </span>
      <h3 className="text-sm font-semibold text-foreground">
        Busy in {friendlyEnclaveName(block.custody_tier)} ({(block.duration_min / 60).toFixed(1)}h)
      </h3>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Details from other workspace enclaves are hidden here to protect privacy while keeping your
        schedule accurate ({block.start_hhmm}–{block.end_hhmm}).
      </p>
      <Button size="sm" variant="outline" onClick={onSwitchEnclave} className="w-full text-xs">
        Switch to {friendlyEnclaveName(block.custody_tier)}
      </Button>
    </div>
  );
}

function MissionDetailCard({
  mission,
  onOpenDossier,
  onOpenWikilink,
}: {
  mission: MissionEntityV1;
  onOpenDossier: () => void;
  onOpenWikilink: (wl: string) => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-mission">
      <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Mission · {mission.weekly_hours_target.toFixed(0)}h / week
      </span>
      <h3 className="text-sm font-semibold text-foreground">{mission.title}</h3>
      <p className="line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
        {mission.charter_markdown}
      </p>
      {mission.wikilinks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {mission.wikilinks.map((wl) => (
            <button
              key={wl}
              type="button"
              onClick={() => onOpenWikilink(wl)}
              className="rounded-md border border-border bg-background px-2 py-0.5 text-xxs text-primary hover:bg-surface"
            >
              {wl.replace(/^\[\[|\]\]$/g, '')}
            </button>
          ))}
        </div>
      )}
      <Button size="sm" variant="outline" onClick={onOpenDossier} className="w-full text-xs">
        Open mission dossier
      </Button>
    </div>
  );
}
