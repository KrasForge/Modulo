import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Clock,
  KeyRound,
  Lock,
  Plus,
  Timer,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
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
  type MissionEntityV1,
  type OpaqueCapacityEnvelope,
  type ProjectedWipSlot,
  type ReviewerGateCard,
  type SystemGateNode,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';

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
  manualTickNotice: string | null;
  gateSignError: GateSignErrorBanner | null;
  gateSignSuccess: string | null;
  signingBusy: boolean;
  swapPromptMissionId: string | null;
  creatingTask: boolean;
  creatingMission: boolean;
  onSetCreatingTask: (open: boolean) => void;
  onSetCreatingMission: (open: boolean) => void;
  onSelectMission: (missionId: string) => void;
  onFocusItem: (item: FocusedSelection, pane?: ActivePaneId) => void;
  onToggleHumanTask: (taskId: string) => void;
  onAttemptTickSystemGate: (gateId: string) => void;
  onSignReviewerGate: (gateId: string, rationale?: string) => void;
  onRequestGateRevision: (gateId: string, feedback: string) => void;
  onOpenCockpit: (viewId: string) => void;
  onOpenMissionDossier: (missionId: string) => void;
  onStartDeepWorkFocus: (taskId: string) => void;
  onRequestSwitchEnclave: (target: CustodyEnclave) => void;
  onPromoteStagedMission: (missionId: string, swapSlot?: number) => void;
  onCancelSwapPrompt: () => void;
  onResolveClingoConflict: (choice: 1 | 2 | 3) => void;
  onCreateMission: (title: string, targetHours: number) => void;
  onCreateHumanTask: (title: string, startHhmm: string, durationMin: number) => void;
  onOpenWikilink: (wikilink: string) => void;
}

export function FlightDeckAltitude({
  projected,
  selectedMissionId,
  lensTab,
  focusedItem,
  clingoVerdict,
  manualTickNotice,
  gateSignError,
  gateSignSuccess,
  signingBusy,
  swapPromptMissionId,
  creatingTask,
  creatingMission,
  onSetCreatingTask,
  onSetCreatingMission,
  onSelectMission,
  onFocusItem,
  onToggleHumanTask,
  onAttemptTickSystemGate,
  onSignReviewerGate,
  onRequestGateRevision,
  onOpenCockpit,
  onOpenMissionDossier,
  onStartDeepWorkFocus,
  onRequestSwitchEnclave,
  onPromoteStagedMission,
  onCancelSwapPrompt,
  onResolveClingoConflict,
  onCreateMission,
  onCreateHumanTask,
  onOpenWikilink,
}: FlightDeckAltitudeProps) {
  const [stagedOpen, setStagedOpen] = useState(false);
  const [newMissionTitle, setNewMissionTitle] = useState('');
  const [newMissionHours, setNewMissionHours] = useState('10');

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskStart, setNewTaskStart] = useState('15:00');
  const [newTaskDuration, setNewTaskDuration] = useState('60');

  const [revisionOpenFor, setRevisionOpenFor] = useState<string | null>(null);
  const [revisionText, setRevisionText] = useState('');

  const unsatSet = useMemo(() => new Set(clingoVerdict.unsatCoreIds), [clingoVerdict.unsatCoreIds]);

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
      <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        {/* MAIN COLUMN (1fr) — mirrors PlannerView's spacious day canvas */}
        <main
          aria-label="Work overview"
          data-testid="flight-deck-center-canvas"
          className="flex min-w-0 flex-col gap-5"
        >
          {/* Calm Hero Header (matches PlannerView Day hero) */}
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

          {/* Schedule Overload Resolution Banner (`SAB-LIFE-05`) — calm Modulo warning surface */}
          {clingoVerdict.status === 'UNSAT' && (
            <div
              role="alert"
              data-testid="clingo-conflict-banner"
              className="space-y-2.5 rounded-xl border border-warning/40 bg-warning/5 p-4 text-xs"
            >
              <div className="flex items-center gap-2 font-medium text-warning">
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                <span>Your schedule exceeds today&apos;s capacity. Pick a quick adjustment:</span>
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
                    <span className="flex size-5 shrink-0 items-center justify-center rounded bg-surface-2 font-mono text-xxs text-muted-foreground">
                      {opt.choice}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Automated milestone manual-tick refusal notice (`SAB-UI-03`) */}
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

          {/* Inline New Task Form */}
          {creatingTask && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTaskTitle.trim()) return;
                onCreateHumanTask(
                  newTaskTitle.trim(),
                  newTaskStart,
                  Math.max(15, Number(newTaskDuration) || 60),
                );
                setNewTaskTitle('');
                onSetCreatingTask(false);
              }}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface/50 p-3 text-xs"
            >
              <Input
                autoFocus
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Task title…"
                aria-label="New human task title"
                className="h-8 min-w-48 flex-1 text-xs"
              />
              <Input
                value={newTaskStart}
                onChange={(e) => setNewTaskStart(e.target.value)}
                aria-label="Start time"
                className="h-8 w-20 tabular-nums text-xs"
              />
              <Input
                value={newTaskDuration}
                onChange={(e) => setNewTaskDuration(e.target.value)}
                aria-label="Duration minutes"
                className="h-8 w-20 tabular-nums text-xs"
              />
              <span className="text-muted-foreground">min</span>
              <Button type="submit" size="sm" className="h-8 text-xs">
                Add
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={() => onSetCreatingTask(false)}
              >
                Cancel
              </Button>
            </form>
          )}

          {/* LENS 1: TODAY (`cycle`) — Pending Reviews + Unified Clean Schedule */}
          {lensTab === 'cycle' && (
            <div className="space-y-6">
              {/* Needs Review (`#043` Unblock-First — calm Modulo list card) */}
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
                    <span className="text-xxs text-muted-foreground">Sorted by priority</span>
                  </div>
                  <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                    {projected.rankedReviewerGates.map((gate) => {
                      const selected =
                        focusedItem?.kind === 'reviewer_gate' && focusedItem.id === gate.id;
                      return (
                        <button
                          key={gate.id}
                          type="button"
                          data-testid={`unblock-gate-card-${gate.id}`}
                          onClick={() =>
                            onFocusItem({ kind: 'reviewer_gate', id: gate.id }, 'center_canvas')
                          }
                          className={cn(
                            'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors',
                            selected ? 'bg-primary/10' : 'hover:bg-surface',
                          )}
                        >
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
                          <span className="shrink-0 text-xs font-medium text-primary">
                            Review
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Today's Schedule (Human Tasks + Automated Milestones + Opaque Cross-Enclave Blocks) */}
              <ScheduleList
                humanTasks={missionHumanTasks}
                systemGates={missionSystemGates}
                breaks={projected.breaks}
                opaqueBlocks={projected.opaqueCapacityBlocks}
                focusedItem={focusedItem}
                unsatSet={unsatSet}
                onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
                onToggleHumanTask={onToggleHumanTask}
                onAttemptTickSystemGate={onAttemptTickSystemGate}
                onStartDeepWorkFocus={onStartDeepWorkFocus}
                onRequestSwitchEnclave={onRequestSwitchEnclave}
              />
            </div>
          )}

          {/* LENS 2: DEPENDENCIES (`dag`) */}
          {lensTab === 'dag' && (
            <DependenciesView
              gates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              focusedItem={focusedItem}
              onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
            />
          )}

          {/* LENS 3: BOARD (`board`) */}
          {lensTab === 'board' && (
            <BoardView
              gates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              focusedItem={focusedItem}
              onFocusItem={(item) => onFocusItem(item, 'center_canvas')}
            />
          )}
        </main>

        {/* RIGHT CONTEXTUAL RAIL (`22rem`) — mirrors PlannerView's quiet right column */}
        <aside
          aria-label="Details and missions"
          data-testid="flight-deck-right-inspector"
          className="flex min-w-0 flex-col gap-5"
        >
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
                revisionText={revisionText}
                onToggleRevision={() =>
                  setRevisionOpenFor((cur) =>
                    cur === resolvedInspectorTarget.gate.id ? null : resolvedInspectorTarget.gate.id,
                  )
                }
                onChangeRevisionText={setRevisionText}
                onSign={() => onSignReviewerGate(resolvedInspectorTarget.gate.id)}
                onSubmitRevision={() => {
                  if (!revisionText.trim()) return;
                  onRequestGateRevision(resolvedInspectorTarget.gate.id, revisionText.trim());
                  setRevisionText('');
                  setRevisionOpenFor(null);
                }}
                onOpenCockpit={() => onOpenCockpit(resolvedInspectorTarget.gate.cockpit_view_id)}
              />
            ) : resolvedInspectorTarget.kind === 'human_task' ? (
              <TaskDetailCard
                task={resolvedInspectorTarget.task}
                onToggleComplete={() => onToggleHumanTask(resolvedInspectorTarget.task.id)}
                onStartFocus={() => onStartDeepWorkFocus(resolvedInspectorTarget.task.id)}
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
                onClick={() => onSetCreatingMission(!creatingMission)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>New</span>
              </button>
            </div>

            {creatingMission && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newMissionTitle.trim()) return;
                  onCreateMission(newMissionTitle.trim(), Math.max(1, Number(newMissionHours) || 8));
                  setNewMissionTitle('');
                  onSetCreatingMission(false);
                }}
                className="space-y-2 rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <Input
                  autoFocus
                  value={newMissionTitle}
                  onChange={(e) => setNewMissionTitle(e.target.value)}
                  placeholder="Mission title…"
                  aria-label="New mission title"
                  className="h-8 text-xs"
                />
                <div className="flex items-center gap-2">
                  <Input
                    value={newMissionHours}
                    onChange={(e) => setNewMissionHours(e.target.value)}
                    aria-label="Weekly target hours"
                    className="h-7 w-16 tabular-nums text-xs"
                  />
                  <span className="text-muted-foreground">h / week</span>
                  <Button type="submit" size="sm" className="ml-auto h-7 text-xs">
                    Add
                  </Button>
                </div>
              </form>
            )}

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
// Clean Unified Schedule List (matches PlannerDay.tsx)
// ---------------------------------------------------------------------------

function ScheduleList({
  humanTasks,
  systemGates,
  breaks,
  opaqueBlocks,
  focusedItem,
  unsatSet,
  onFocusItem,
  onToggleHumanTask,
  onAttemptTickSystemGate,
  onStartDeepWorkFocus,
  onRequestSwitchEnclave,
}: {
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  breaks: ErgonomicBreakBlock[];
  opaqueBlocks: OpaqueCapacityEnvelope[];
  focusedItem: FocusedSelection | null;
  unsatSet: ReadonlySet<string>;
  onFocusItem: (item: FocusedSelection) => void;
  onToggleHumanTask: (taskId: string) => void;
  onAttemptTickSystemGate: (gateId: string) => void;
  onStartDeepWorkFocus: (taskId: string) => void;
  onRequestSwitchEnclave: (target: CustodyEnclave) => void;
}) {
  type Row =
    | { sortMin: number; kind: 'human_task'; item: HumanTaskItem }
    | { sortMin: number; kind: 'system_gate'; item: SystemGateNode }
    | { sortMin: number; kind: 'break'; item: ErgonomicBreakBlock }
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
      ...opaqueBlocks.map((item) => ({
        sortMin: hhmmToMinutes(item.start_hhmm),
        kind: 'opaque' as const,
        item,
      })),
    ];
    return all.sort((a, b) => a.sortMin - b.sortMin);
  }, [humanTasks, systemGates, breaks, opaqueBlocks]);

  return (
    <section aria-label="Today's schedule" data-testid="dual-track-timeline" className="space-y-2">
      <div className="flex items-center justify-between px-0.5">
        <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Today&apos;s schedule
        </h3>
        <span className="text-xxs text-muted-foreground">Tasks &amp; automated milestones</span>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface/40 p-6 text-center text-xs text-muted-foreground">
          Nothing scheduled yet. Click <strong>New task</strong> to add a work block.
        </div>
      ) : (
        <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
          {rows.map((row) => {
            if (row.kind === 'human_task') {
              const task = row.item;
              const selected =
                focusedItem?.kind === 'human_task' && focusedItem.id === task.id;
              const inUnsat = unsatSet.has(task.id);
              return (
                <div
                  key={task.id}
                  data-testid={`human-task-node-${task.id}`}
                  data-unsat-core={inUnsat ? 'true' : undefined}
                  onClick={() => onFocusItem({ kind: 'human_task', id: task.id })}
                  className={cn(
                    'group flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors',
                    selected ? 'bg-primary/10' : 'hover:bg-surface',
                    inUnsat && 'border-l-2 border-l-warning bg-warning/5',
                  )}
                >
                  <span className="w-12 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {task.start_hhmm}
                  </span>
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center"
                  >
                    <Checkbox
                      checked={task.completed}
                      data-testid={`toggle-human-task-${task.id}`}
                      aria-label={`Complete ${task.title}`}
                      onCheckedChange={() => onToggleHumanTask(task.id)}
                    />
                  </div>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-sm text-foreground',
                      task.completed && 'line-through text-muted-foreground',
                    )}
                  >
                    {task.title}
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-2/80 px-2 py-0.5 text-xxs tabular-nums text-muted-foreground">
                    {task.duration_min}m
                  </span>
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
              );
            }

            if (row.kind === 'system_gate') {
              const sg = row.item;
              const selected =
                focusedItem?.kind === 'system_gate' && focusedItem.id === sg.id;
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
                  <span className="w-12 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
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

            if (row.kind === 'break') {
              const brk = row.item;
              return (
                <div
                  key={brk.id}
                  className="flex items-center gap-3 bg-surface/30 px-4 py-2 text-xs text-muted-foreground"
                >
                  <span className="w-12 shrink-0 font-mono tabular-nums">{brk.start_hhmm}</span>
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
                <span className="w-12 shrink-0 font-mono tabular-nums">{op.start_hhmm}</span>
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
// Dependencies & Board Views (Calm Modulo Cards)
// ---------------------------------------------------------------------------

function DependenciesView({
  gates,
  humanTasks,
  systemGates,
  focusedItem,
  onFocusItem,
}: {
  gates: ReviewerGateCard[];
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  focusedItem: FocusedSelection | null;
  onFocusItem: (item: FocusedSelection) => void;
}) {
  const nodes = useMemo(
    () => [
      ...gates.map((g) => ({
        id: g.id,
        title: g.title,
        kindLabel: 'Pending review',
        critical: g.downstream_praxis_blocked_count > 0,
        blockedBy: g.blocked_by,
        selection: { kind: 'reviewer_gate' as const, id: g.id },
      })),
      ...systemGates.map((sg) => ({
        id: sg.id,
        title: sg.title,
        kindLabel: `Automated · ${sg.engine}`,
        critical: sg.state === 'PAUSED_HUMAN_GATE' || sg.state === 'RUNNING_CELL',
        blockedBy: sg.blocked_by,
        selection: { kind: 'system_gate' as const, id: sg.id },
      })),
      ...humanTasks.map((t) => ({
        id: t.id,
        title: t.title,
        kindLabel: t.completed ? 'Completed task' : `Task · ${t.duration_min}m`,
        critical: t.priority <= 2 && !t.completed,
        blockedBy: t.blocked_by,
        selection: { kind: 'human_task' as const, id: t.id },
      })),
    ],
    [gates, humanTasks, systemGates],
  );

  return (
    <section aria-label="Dependencies" data-testid="dag-lens-surface" className="space-y-2.5">
      <h3 className="px-0.5 text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Dependency chain
      </h3>
      <div className="space-y-2">
        {nodes.map((node) => {
          const active = focusedItem?.id === node.id;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => onFocusItem(node.selection)}
              className={cn(
                'flex w-full flex-col gap-1 rounded-xl border p-3.5 text-left transition-colors',
                active
                  ? 'border-primary/50 bg-primary/10'
                  : 'border-border bg-surface/50 hover:bg-surface',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">{node.title}</span>
                <div className="flex items-center gap-1.5">
                  {node.critical && (
                    <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xxs font-medium text-warning">
                      Critical path
                    </span>
                  )}
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xxs text-muted-foreground">
                    {node.kindLabel}
                  </span>
                </div>
              </div>
              {node.blockedBy.length > 0 && (
                <span className="text-xs text-muted-foreground">
                  Waits for: {node.blockedBy.join(', ')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const BOARD_LANES: ReadonlyArray<{ id: BoardLaneId; label: string }> = [
  { id: 'ready', label: 'Ready' },
  { id: 'in_flight_human', label: 'In Progress' },
  { id: 'in_flight_agent', label: 'Running' },
  { id: 'awaiting_sign_off', label: 'Needs Review' },
  { id: 'verified', label: 'Done' },
];

function BoardView({
  gates,
  humanTasks,
  systemGates,
  focusedItem,
  onFocusItem,
}: {
  gates: ReviewerGateCard[];
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  focusedItem: FocusedSelection | null;
  onFocusItem: (item: FocusedSelection) => void;
}) {
  const byLane = useMemo(() => {
    const map: Record<
      BoardLaneId,
      Array<{ id: string; title: string; subtitle: string; selection: FocusedSelection }>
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
        title: sg.title,
        subtitle: `Automated · ${sg.engine}`,
        selection: { kind: 'system_gate', id: sg.id },
      });
    }
    for (const t of humanTasks) {
      const lane: BoardLaneId = t.completed
        ? 'verified'
        : t.blocked_by.length > 0
          ? 'ready'
          : 'in_flight_human';
      map[lane].push({
        id: t.id,
        title: t.title,
        subtitle: `${t.duration_min}m · ${t.energy}`,
        selection: { kind: 'human_task', id: t.id },
      });
    }
    return map;
  }, [gates, humanTasks, systemGates]);

  return (
    <section
      aria-label="Board"
      data-testid="board-lens-surface"
      className="grid gap-3 md:grid-cols-2 lg:grid-cols-3"
    >
      {BOARD_LANES.map((lane) => {
        const items = byLane[lane.id];
        return (
          <div
            key={lane.id}
            className="flex flex-col gap-2 rounded-xl border border-border bg-surface/40 p-3"
          >
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-semibold text-foreground">{lane.label}</span>
              <span className="rounded-full bg-surface-2 px-2 py-px text-xxs tabular-nums text-muted-foreground">
                {items.length}
              </span>
            </div>
            {items.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground/70">Empty</p>
            ) : (
              items.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onFocusItem(card.selection)}
                  className={cn(
                    'rounded-lg border p-2.5 text-left transition-colors',
                    focusedItem?.id === card.id
                      ? 'border-primary/50 bg-primary/10'
                      : 'border-border bg-background hover:bg-surface',
                  )}
                >
                  <div className="text-xs font-medium leading-snug text-foreground">
                    {card.title}
                  </div>
                  <div className="mt-1 text-xxs text-muted-foreground">{card.subtitle}</div>
                </button>
              ))
            )}
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Right Rail Cards (Plain English, Collapsible Technical Details)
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
  revisionText,
  onToggleRevision,
  onChangeRevisionText,
  onSign,
  onSubmitRevision,
  onOpenCockpit,
}: {
  gate: ReviewerGateCard;
  signingBusy: boolean;
  gateSignError: GateSignErrorBanner | null;
  revisionOpen: boolean;
  revisionText: string;
  onToggleRevision: () => void;
  onChangeRevisionText: (val: string) => void;
  onSign: () => void;
  onSubmitRevision: () => void;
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

      {revisionOpen && (
        <div className="space-y-2 rounded-lg border border-border bg-background p-2.5">
          <Textarea
            rows={2}
            value={revisionText}
            onChange={(e) => onChangeRevisionText(e.target.value)}
            placeholder="Describe what needs to change…"
            className="text-xs"
          />
          <Button size="sm" onClick={onSubmitRevision} className="h-7 text-xs">
            Send feedback
          </Button>
        </div>
      )}

      {/* Technical diff & cryptographic digest tucked cleanly behind a disclosure */}
      <details open={Boolean(gateSignError)} className="border-t border-border/70 pt-2.5 text-xs">
        <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
          Verification details &amp; diff
        </summary>
        <div className="mt-2 space-y-2">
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
          <pre
            data-testid="inspector-gate-diff"
            className="max-h-36 overflow-auto rounded-lg border border-border bg-background p-2 font-mono text-xxs leading-relaxed"
          >
            {gate.diff_preview}
          </pre>
        </div>
      </details>
    </div>
  );
}

function TaskDetailCard({
  task,
  onToggleComplete,
  onStartFocus,
  onOpenWikilink,
}: {
  task: HumanTaskItem;
  onToggleComplete: () => void;
  onStartFocus: () => void;
  onOpenWikilink: (wl: string) => void;
}) {
  return (
    <div className="space-y-3" data-testid="inspector-human-task">
      <div>
        <span className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Task · {task.start_hhmm} ({task.duration_min}m)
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
