import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  Focus,
  GitBranch,
  Hexagon,
  KeyRound,
  Lock,
  Plus,
  Sparkles,
  Square,
  CheckSquare,
  Zap,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  ENCLAVE_PROFILES,
  addMinutesToHhmm,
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
  onSelectMission: (missionId: string) => void;
  onFocusItem: (item: FocusedSelection, pane?: ActivePaneId) => void;
  onSelectLensTab: (tab: CanvasLensId) => void;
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

/** Diagonal hatching CSS for cross-enclave redacted slots (`UI-INV-04`, §4.3). */
const HATCHED_BG_STYLE: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, rgba(148,163,184,0.14) 0px, rgba(148,163,184,0.14) 6px, transparent 6px, transparent 12px)',
};

export function FlightDeckAltitude({
  projected,
  selectedMissionId,
  lensTab,
  activePane,
  focusedItem,
  clingoVerdict,
  manualTickNotice,
  gateSignError,
  gateSignSuccess,
  signingBusy,
  swapPromptMissionId,
  onSelectMission,
  onFocusItem,
  onSelectLensTab,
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
  const [stagedOpen, setStagedOpen] = useState(true);
  const [creatingMission, setCreatingMission] = useState(false);
  const [newMissionTitle, setNewMissionTitle] = useState('');
  const [newMissionHours, setNewMissionHours] = useState('10');

  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskStart, setNewTaskStart] = useState('15:00');
  const [newTaskDuration, setNewTaskDuration] = useState('60');

  const [revisionOpenFor, setRevisionOpenFor] = useState<string | null>(null);
  const [revisionText, setRevisionText] = useState('');
  const [mobileRailExpanded, setMobileRailExpanded] = useState(false);
  const [tabletInspectorOpen, setTabletInspectorOpen] = useState(false);

  const unsatSet = useMemo(() => new Set(clingoVerdict.unsatCoreIds), [clingoVerdict.unsatCoreIds]);

  const activeMission = useMemo(
    () =>
      projected.visibleActiveMissions.find((m) => m.mission_id === selectedMissionId) ??
      projected.visibleActiveMissions[0] ??
      null,
    [projected.visibleActiveMissions, selectedMissionId],
  );

  // Scoped items: filter by selected mission when present, plus all enclave pending gates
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

  // Resolve currently focused object for the Right Inspector (`UI-INV-05`)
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
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden xl:flex-row"
    >
      {/* Tablet (<1280px) collapsible top Mission pill bar (§6.2) */}
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface/40 px-3 py-1.5 xl:hidden">
        <button
          type="button"
          onClick={() => setMobileRailExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded border border-border bg-background px-2.5 py-1 text-xs font-medium"
        >
          <span>
            Active Mission: {activeMission ? `${activeMission.mission_id} ${activeMission.title}` : 'None in enclave'}
          </span>
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() => setTabletInspectorOpen((v) => !v)}
        >
          {tabletInspectorOpen ? 'Hide Inspector' : 'Inspector'}
        </Button>
      </div>

      {/* PANE A — Left Mission Rail (`260 px` on xl+, collapsible dropdown on tablet §2.2 / §6.2) */}
      <aside
        aria-label="Mission Portfolio Rail"
        data-testid="flight-deck-left-rail"
        data-plugin-ids="execution.project_portfolio,execution.okr_goal_alignment"
        className={cn(
          'shrink-0 flex-col border-b border-border bg-surface/30 xl:flex xl:w-[260px] xl:border-b-0 xl:border-r',
          mobileRailExpanded ? 'flex max-h-80 overflow-y-auto' : 'hidden',
          activePane === 'left_rail' && 'ring-1 ring-inset ring-primary/30',
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Active Missions ({projected.activeWipCount}/{projected.maxConcurrentEpics})
            </span>
            <button
              type="button"
              onClick={() => setCreatingMission((v) => !v)}
              title="Stage a new Mission"
              data-testid="new-mission-btn"
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          {creatingMission && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newMissionTitle.trim()) return;
                onCreateMission(newMissionTitle.trim(), Math.max(1, Number(newMissionHours) || 8));
                setNewMissionTitle('');
                setCreatingMission(false);
              }}
              className="mb-2.5 space-y-2 rounded-md border border-primary/40 bg-background p-2 text-xs"
            >
              <Input
                value={newMissionTitle}
                onChange={(e) => setNewMissionTitle(e.target.value)}
                placeholder="Mission title…"
                aria-label="New mission title"
                className="h-7 text-xs"
              />
              <div className="flex items-center gap-2">
                <Input
                  value={newMissionHours}
                  onChange={(e) => setNewMissionHours(e.target.value)}
                  aria-label="Weekly target hours"
                  className="h-7 w-20 font-mono text-xs"
                />
                <span className="text-[11px] text-muted-foreground">h/wk</span>
                <Button type="submit" size="sm" className="ml-auto h-7 text-xs">
                  Add
                </Button>
              </div>
            </form>
          )}

          {/* Strictly `max_concurrent_epics` primary WIP slot cards (`UI-INV-01`) */}
          <div className="space-y-2" data-testid="active-wip-slots">
            {projected.wipSlots.map((slot) => (
              <WipSlotCard
                key={slot.wip_slot}
                slot={slot}
                humanTasks={projected.humanTasks}
                systemGates={projected.systemGates}
                selected={
                  slot.kind === 'visible_mission' &&
                  slot.mission.mission_id === activeMission?.mission_id
                }
                focused={
                  slot.kind === 'visible_mission' &&
                  focusedItem?.kind === 'mission' &&
                  focusedItem.id === slot.mission.mission_id
                }
                inUnsatCore={
                  slot.kind === 'visible_mission' && unsatSet.has(slot.mission.mission_id)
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

          {/* Collapsible Staged / Backlog Drawer */}
          <div className="mt-4 border-t border-border pt-2.5">
            <button
              type="button"
              aria-expanded={stagedOpen}
              onClick={() => setStagedOpen((v) => !v)}
              className="flex w-full items-center justify-between px-1 py-1 text-left font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
            >
              <span>Staged / Backlog ({projected.stagedMissions.length})</span>
              {stagedOpen ? (
                <ChevronDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5" aria-hidden="true" />
              )}
            </button>

            {stagedOpen && (
              <div className="mt-1.5 space-y-1.5" data-testid="staged-missions-list">
                {projected.stagedMissions.length === 0 ? (
                  <p className="px-1.5 py-2 text-xs text-muted-foreground">
                    No staged epics in <code className="font-mono">{projected.activeEnclave}</code>.
                  </p>
                ) : (
                  projected.stagedMissions.map((m) => {
                    const focused =
                      focusedItem?.kind === 'mission' && focusedItem.id === m.mission_id;
                    return (
                      <div
                        key={m.mission_id}
                        draggable
                        onDragEnd={() => onPromoteStagedMission(m.mission_id)}
                        onClick={() => onFocusItem({ kind: 'mission', id: m.mission_id }, 'left_rail')}
                        className={cn(
                          'group flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors cursor-pointer',
                          focused
                            ? 'border-primary bg-primary/10'
                            : 'border-border/70 bg-background/60 hover:bg-muted/60',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            <span className="mr-1 font-mono text-[11px] text-muted-foreground">
                              {m.mission_id}
                            </span>
                            {m.title}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {m.weekly_hours_target.toFixed(1)}h/wk · p50 {m.chora_forecast.p50_date}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid={`activate-staged-${m.mission_id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPromoteStagedMission(m.mission_id);
                          }}
                          className="h-6 shrink-0 px-2 text-[10px]"
                        >
                          Activate
                        </Button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* PANE B — Center Execution Canvas (`1fr`, 3 switchable lenses: Cycle | DAG | Board) */}
      <main
        aria-label="Execution Canvas"
        data-testid="flight-deck-center-canvas"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
          activePane === 'center_canvas' && 'ring-1 ring-inset ring-primary/30',
        )}
      >
        {/* Canvas Header + Lens Switcher (`Tab` / `Shift+Tab`) */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/20 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Execution Canvas
            </span>
            {activeMission && (
              <Badge variant="outline" className="truncate font-mono text-[10px]">
                {activeMission.mission_id}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Execution Canvas Lenses"
              className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
            >
              {(
                [
                  { id: 'cycle', label: 'Cycle' },
                  { id: 'dag', label: 'DAG' },
                  { id: 'board', label: 'Board' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={lensTab === t.id}
                  data-testid={`canvas-lens-${t.id}`}
                  onClick={() => onSelectLensTab(t.id)}
                  className={cn(
                    'rounded px-2.5 py-0.5 text-xs font-medium transition-colors',
                    lensTab === t.id
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              data-testid="add-human-task-btn"
              onClick={() => setCreatingTask((v) => !v)}
            >
              <Plus className="mr-1 size-3" aria-hidden="true" />
              Task
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
          {/* Clingo Minimal UNSAT Core Conflict Resolution Banner (`SAB-LIFE-05` UX, §4.1) */}
          {clingoVerdict.status === 'UNSAT' && (
            <div
              role="alert"
              data-testid="clingo-conflict-banner"
              className="space-y-2 rounded-lg border-2 border-dashed border-amber-500 bg-amber-500/10 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Clingo Schedule Overload (logos.witness-v1 · unsat_core:{' '}
                    {clingoVerdict.unsatCoreAtoms.join(', ')})
                  </span>
                </div>
                <Badge variant="outline" className="font-mono text-[10px]">
                  #033 clingo-5.7
                </Badge>
              </div>
              <div className="space-y-1">
                {clingoVerdict.options.map((opt) => (
                  <button
                    key={opt.choice}
                    type="button"
                    data-testid={`clingo-resolve-${opt.choice}`}
                    onClick={() => onResolveClingoConflict(opt.choice)}
                    className="flex w-full items-center gap-2 rounded border border-amber-500/40 bg-background/85 px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-amber-500/20"
                  >
                    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                      [{opt.choice}]
                    </kbd>
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Manual tick refusal banner when operator attempts to tick `◈` System Gate (`SAB-UI-03`) */}
          {manualTickNotice && (
            <Alert variant="destructive" data-testid="system-gate-tick-refused-banner">
              <AlertTitle className="text-xs">Attested Gate Node (◈) — Manual Completion Refused</AlertTitle>
              <AlertDescription className="text-xs">{manualTickNotice}</AlertDescription>
            </Alert>
          )}

          {gateSignSuccess && (
            <Alert data-testid="gate-sign-success-banner">
              <AlertTitle className="text-xs">Ed25519 Receipt Appended (#044 → #054)</AlertTitle>
              <AlertDescription className="font-mono text-xs">{gateSignSuccess}</AlertDescription>
            </Alert>
          )}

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
                setCreatingTask(false);
              }}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-surface/40 p-2.5 text-xs"
            >
              <Input
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Human deep-work block or task title…"
                aria-label="New human task title"
                className="h-8 min-w-48 flex-1 text-xs"
              />
              <Input
                value={newTaskStart}
                onChange={(e) => setNewTaskStart(e.target.value)}
                aria-label="Start HH:MM"
                className="h-8 w-20 font-mono text-xs"
              />
              <Input
                value={newTaskDuration}
                onChange={(e) => setNewTaskDuration(e.target.value)}
                aria-label="Duration minutes"
                className="h-8 w-20 font-mono text-xs"
              />
              <span className="text-muted-foreground">min</span>
              <Button type="submit" size="sm" className="h-8 text-xs">
                Schedule
              </Button>
            </form>
          )}

          {lensTab === 'cycle' && (
            <CycleLensSurface
              rankedGates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              breaks={projected.breaks}
              opaqueBlocks={projected.opaqueCapacityBlocks}
              focusedItem={focusedItem}
              unsatSet={unsatSet}
              onFocusItem={(item) => {
                onFocusItem(item, 'center_canvas');
                setTabletInspectorOpen(true);
              }}
              onToggleHumanTask={onToggleHumanTask}
              onAttemptTickSystemGate={onAttemptTickSystemGate}
              onStartDeepWorkFocus={onStartDeepWorkFocus}
              onRequestSwitchEnclave={onRequestSwitchEnclave}
            />
          )}

          {lensTab === 'dag' && (
            <DagLensSurface
              gates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              focusedItem={focusedItem}
              onFocusItem={(item) => {
                onFocusItem(item, 'center_canvas');
                setTabletInspectorOpen(true);
              }}
            />
          )}

          {lensTab === 'board' && (
            <BoardLensSurface
              gates={projected.rankedReviewerGates}
              humanTasks={missionHumanTasks}
              systemGates={missionSystemGates}
              focusedItem={focusedItem}
              onFocusItem={(item) => {
                onFocusItem(item, 'center_canvas');
                setTabletInspectorOpen(true);
              }}
            />
          )}
        </div>
      </main>

      {/* PANE C — Right Inspector & Inline Gate Drawer (`360 px` on xl+, slide-over sheet on tablet) */}
      <aside
        aria-label="Inspector and Gate Drawer"
        data-testid="flight-deck-right-inspector"
        className={cn(
          'shrink-0 flex-col border-l border-border bg-surface/30 xl:flex xl:w-[360px]',
          tabletInspectorOpen
            ? 'fixed inset-y-12 right-0 z-40 flex w-full max-w-sm bg-background shadow-2xl xl:static xl:w-[360px] xl:shadow-none'
            : 'hidden',
          activePane === 'right_inspector' && 'ring-1 ring-inset ring-primary/30',
        )}
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3.5">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Inspector / Gate Card
          </span>
          {tabletInspectorOpen && (
            <button
              type="button"
              onClick={() => setTabletInspectorOpen(false)}
              className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted xl:hidden"
            >
              Esc
            </button>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto p-3.5">
          {!resolvedInspectorTarget ? (
            <p className="text-xs text-muted-foreground">
              Select a Reviewer Gate, Human Task, or System Gate to inspect verification artifacts.
            </p>
          ) : resolvedInspectorTarget.kind === 'reviewer_gate' ? (
            <ReviewerGateInspector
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
            <HumanTaskInspector
              task={resolvedInspectorTarget.task}
              onToggleComplete={() => onToggleHumanTask(resolvedInspectorTarget.task.id)}
              onStartFocus={() => onStartDeepWorkFocus(resolvedInspectorTarget.task.id)}
              onOpenWikilink={onOpenWikilink}
            />
          ) : resolvedInspectorTarget.kind === 'system_gate' ? (
            <SystemGateInspector
              gate={resolvedInspectorTarget.gate}
              onAttemptManualTick={() => onAttemptTickSystemGate(resolvedInspectorTarget.gate.id)}
              onOpenCockpit={() => onOpenCockpit(resolvedInspectorTarget.gate.cockpit_view_id)}
            />
          ) : resolvedInspectorTarget.kind === 'opaque_slot' ? (
            <OpaqueSlotInspector
              block={resolvedInspectorTarget.block}
              onSwitchEnclave={() =>
                onRequestSwitchEnclave(resolvedInspectorTarget.block.custody_tier)
              }
            />
          ) : (
            <MissionQuickInspector
              mission={resolvedInspectorTarget.mission}
              onOpenDossier={() => onOpenMissionDossier(resolvedInspectorTarget.mission.mission_id)}
              onOpenWikilink={onOpenWikilink}
            />
          )}

          {/* Persistent Mission Context Footer */}
          {activeMission && (
            <div className="mt-4 border-t border-border pt-3 text-xs">
              <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Mission Context ({activeMission.mission_id})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeMission.wikilinks.map((wl) => (
                  <button
                    key={wl}
                    type="button"
                    onClick={() => onOpenWikilink(wl)}
                    className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-primary/10"
                  >
                    {wl}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  Premortem:{' '}
                  {activeMission.premortems.filter((p) => p.status !== 'clear').length} watch
                </span>
                <button
                  type="button"
                  onClick={() => onOpenMissionDossier(activeMission.mission_id)}
                  className="font-medium text-primary hover:underline"
                >
                  Open Dossier (Alt+2) →
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Hard WIP-Cap Swap Modal (`UI-INV-01`) */}
      {swapPromptMissionId && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="wip-swap-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md space-y-3 rounded-lg border border-border bg-background p-4 shadow-xl">
            <h2 className="text-sm font-semibold">
              WIP Cap Reached ({projected.activeWipCount}/{projected.maxConcurrentEpics} Active Missions)
            </h2>
            <p className="text-xs text-muted-foreground">
              <code className="font-mono">UI-INV-01</code> enforces at most{' '}
              {projected.maxConcurrentEpics} concurrent Missions. Choose an active slot to stage
              before activating <code className="font-mono">{swapPromptMissionId}</code>:
            </p>
            <div className="space-y-1.5">
              {projected.wipSlots.map((slot) => (
                <button
                  key={slot.wip_slot}
                  type="button"
                  data-testid={`swap-into-slot-${slot.wip_slot}`}
                  onClick={() => onPromoteStagedMission(swapPromptMissionId, slot.wip_slot)}
                  className="flex w-full items-center justify-between rounded border border-border px-3 py-2 text-left text-xs hover:bg-muted"
                >
                  <span>
                    Slot {slot.wip_slot}:{' '}
                    {slot.kind === 'visible_mission'
                      ? `${slot.mission.mission_id} — ${slot.mission.title}`
                      : slot.kind === 'opaque_mission_slot'
                        ? `[LOCKED ENCLAVE SLOT • ${slot.custody_tier}]`
                        : 'Empty'}
                  </span>
                  <span className="font-mono text-[11px] text-primary">Swap →</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end">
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
// Left Rail Active WIP Slot Card
// ---------------------------------------------------------------------------

function WipSlotCard({
  slot,
  humanTasks,
  systemGates,
  selected,
  focused,
  inUnsatCore,
  onSelectMission,
  onOpenDossier,
  onRequestSwitchEnclave,
}: {
  slot: ProjectedWipSlot;
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  selected: boolean;
  focused: boolean;
  inUnsatCore: boolean;
  onSelectMission: (id: string) => void;
  onOpenDossier: (id: string) => void;
  onRequestSwitchEnclave: (enclave: CustodyEnclave) => void;
}) {
  if (slot.kind === 'empty_slot') {
    return (
      <div className="rounded-lg border border-dashed border-border/70 p-3 text-center text-xs text-muted-foreground">
        Slot {slot.wip_slot} Open — Activate a staged Mission
      </div>
    );
  }

  if (slot.kind === 'opaque_mission_slot') {
    const profile = ENCLAVE_PROFILES[slot.custody_tier];
    return (
      <button
        type="button"
        data-testid={`opaque-wip-slot-${slot.wip_slot}`}
        data-slot-hmac={slot.slot_hmac}
        style={HATCHED_BG_STYLE}
        onClick={() => onRequestSwitchEnclave(slot.custody_tier)}
        className="w-full rounded-lg border border-border/80 p-2.5 text-left text-xs transition-colors hover:border-primary/40"
      >
        <div className="flex items-center justify-between gap-1 font-mono text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3 text-muted-foreground" aria-hidden="true" />
            [LOCKED ENCLAVE SLOT]
          </span>
          <span className={cn('rounded border px-1 py-0.5 text-[9px]', profile.badgeClass)}>
            {slot.tlp}
          </span>
        </div>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          {slot.custody_tier} • {slot.weekly_hours_reserved.toFixed(1)}h/wk reserved
        </div>
      </button>
    );
  }

  const { mission } = slot;
  const profile = ENCLAVE_PROFILES[mission.custody_tier];
  const mHuman = humanTasks.filter((t) => t.mission_id === mission.mission_id);
  const mHumanDone = mHuman.filter((t) => t.completed).length;
  const humanPct = mHuman.length > 0 ? Math.round((mHumanDone / mHuman.length) * 100) : 65;

  const mGates = systemGates.filter((g) => g.mission_id === mission.mission_id);
  const mGatesDone = mGates.filter((g) => g.state === 'VERIFIED_RECEIPT').length;
  const agentPct =
    mGates.length > 0
      ? Math.max(20, Math.round(((mGatesDone + 0.5) / mGates.length) * 100))
      : 50;

  return (
    <div
      data-testid={`active-mission-card-${mission.mission_id}`}
      onClick={() => onSelectMission(mission.mission_id)}
      onDoubleClick={() => onOpenDossier(mission.mission_id)}
      className={cn(
        'cursor-pointer rounded-lg border p-2.5 text-xs transition-all',
        selected ? 'border-primary/70 bg-primary/8 shadow-xs' : 'border-border bg-background hover:bg-muted/40',
        focused && 'ring-2 ring-primary/50',
        inUnsatCore && 'border-2 border-dashed border-amber-500',
      )}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-semibold text-primary">
            ▶ {mission.mission_id} · Slot {slot.wip_slot}
          </div>
          <div className="mt-0.5 line-clamp-2 font-semibold leading-snug text-foreground">
            {mission.title}
          </div>
        </div>
        <span className={cn('shrink-0 rounded border px-1 py-0.5 font-mono text-[9px]', profile.badgeClass)}>
          {mission.tlp.replace('TLP:', '')}
        </span>
      </div>

      {/* Chora :8200 p50 | p80 | p95 completion sparkbar */}
      <div className="mt-2 flex items-center justify-between rounded bg-muted/50 px-1.5 py-1 font-mono text-[10px] text-muted-foreground">
        <span>p50 {mission.chora_forecast.p50_date}</span>
        <span>│</span>
        <span>p80 {mission.chora_forecast.p80_date}</span>
        <span>│</span>
        <span>p95 {mission.chora_forecast.p95_date}</span>
      </div>

      {/* Dual Human vs Agent Gate progress bars */}
      <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
        <div>
          <div className="mb-0.5 flex justify-between font-mono text-muted-foreground">
            <span>Human [ ]</span>
            <span>
              {mHumanDone}/{mHuman.length}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${humanPct}%` }} />
          </div>
        </div>
        <div>
          <div className="mb-0.5 flex justify-between font-mono text-muted-foreground">
            <span>Gates ◈</span>
            <span>
              {mGatesDone}/{mGates.length}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-cyan-500 transition-all" style={{ width: `${agentPct}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Center Canvas Lens 1: Cycle (`⚡ UNBLOCK AGENTS FIRST` + `🕒 DUAL-TRACK TIMELINE`)
// ---------------------------------------------------------------------------

function CycleLensSurface({
  rankedGates,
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
  rankedGates: ReviewerGateCard[];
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
  // Build unified chronological rows pairing human tasks & system gates on shared slots
  const timelineSlots = useMemo(() => {
    const times = new Set<string>();
    for (const t of humanTasks) times.add(t.start_hhmm);
    for (const g of systemGates) times.add(g.start_hhmm);
    for (const b of breaks) times.add(b.start_hhmm);
    for (const o of opaqueBlocks) times.add(o.start_hhmm);
    return [...times].sort((a, b) => hhmmToMinutes(a) - hhmmToMinutes(b));
  }, [humanTasks, systemGates, breaks, opaqueBlocks]);

  return (
    <div className="space-y-4">
      {/* ⚡ UNBLOCK AGENTS FIRST (`#043` `inbox.unified_triage_queue`, `UI-INV-02`) */}
      <section
        aria-label="Unblock Agents First"
        data-testid="unblock-agents-strip"
        data-plugin-id="inbox.unified_triage_queue"
        className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3"
      >
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Zap className="size-3.5 text-amber-500" aria-hidden="true" />
            <span>
              UNBLOCK AGENTS FIRST ({rankedGates.length} Pending Gate
              {rankedGates.length === 1 ? '' : 's'})
            </span>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">
            Ranked by Clingo #043 blocker score
          </span>
        </div>

        {rankedGates.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Zero paused human gates — all autonomous Praxis cells are unblocked.
          </p>
        ) : (
          <div className="space-y-1.5">
            {rankedGates.map((gate, idx) => {
              const isFocused =
                focusedItem?.kind === 'reviewer_gate' && focusedItem.id === gate.id;
              return (
                <button
                  key={gate.id}
                  type="button"
                  data-testid={`unblock-gate-card-${gate.id}`}
                  onClick={() => onFocusItem({ kind: 'reviewer_gate', id: gate.id })}
                  className={cn(
                    'flex w-full items-start justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors',
                    isFocused
                      ? 'border-primary bg-primary/10 shadow-xs'
                      : 'border-border bg-background/90 hover:bg-muted/60',
                  )}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-medium">
                      <span className="text-amber-500" aria-hidden="true">
                        {idx === 0 ? '●' : '○'}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        [#{String(gate.plugin_number).padStart(3, '0')}]
                      </span>
                      <span className="truncate">{gate.title}</span>
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      Unblocks: {gate.downstream_praxis_blocked_count} Praxis cell
                      {gate.downstream_praxis_blocked_count === 1 ? '' : 's'} (
                      {gate.unblocks_cells.join(', ') || 'pipeline'}) • ~{gate.estimated_review_min}m
                      review
                      {gate.diff_kill_rate_pct !== undefined &&
                        ` • Kill-rate: ${gate.diff_kill_rate_pct}%`}
                      {gate.arch_violations_count !== undefined &&
                        ` • ${gate.arch_violations_count} arch violations`}
                    </div>
                  </div>
                  <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                    {gate.tlp}
                  </Badge>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 🕒 DUAL-TRACK TIMELINE (`#032` + `#029` + `#055`) */}
      <section aria-label="Dual-Track Timeline" data-testid="dual-track-timeline" className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Clock className="size-3.5 text-primary" aria-hidden="true" />
            <span>DUAL-TRACK TIMELINE (Human [ ] ↔ Autonomous Cells ◈)</span>
          </div>
          <div className="hidden items-center gap-3 font-mono text-[10px] text-muted-foreground sm:flex">
            <span>Left: Human Craft</span>
            <span>Right: Praxis / Solver Slices</span>
          </div>
        </div>

        <div className="space-y-2">
          {timelineSlots.map((hhmm) => {
            const hTasks = humanTasks.filter((t) => t.start_hhmm === hhmm);
            const sGates = systemGates.filter((g) => g.start_hhmm === hhmm);
            const brks = breaks.filter((b) => b.start_hhmm === hhmm);
            const opaques = opaqueBlocks.filter((o) => o.start_hhmm === hhmm);

            return (
              <div key={hhmm} className="space-y-1.5">
                {(hTasks.length > 0 || sGates.length > 0) && (
                  <div className="grid gap-2 rounded-lg border border-border/80 bg-surface/20 p-2 md:grid-cols-[56px_1fr_1fr]">
                    <div className="font-mono text-xs font-semibold text-muted-foreground">
                      <div>{hhmm}</div>
                      {hTasks[0] && (
                        <div className="text-[10px] font-normal">
                          {addMinutesToHhmm(hhmm, hTasks[0].duration_min)}
                        </div>
                      )}
                    </div>

                    {/* Left Track: Human Tasks (`[ ]`) */}
                    <div className="space-y-1.5">
                      {hTasks.length === 0 ? (
                        <div className="flex h-full items-center rounded border border-dashed border-border/50 px-2.5 py-2 text-[11px] text-muted-foreground">
                          No human block scheduled
                        </div>
                      ) : (
                        hTasks.map((task) => {
                          const isFocused =
                            focusedItem?.kind === 'human_task' && focusedItem.id === task.id;
                          const inUnsat = unsatSet.has(task.id);
                          return (
                            <div
                              key={task.id}
                              data-testid={`human-task-node-${task.id}`}
                              data-unsat-core={inUnsat ? 'true' : undefined}
                              onClick={() => onFocusItem({ kind: 'human_task', id: task.id })}
                              className={cn(
                                'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                                isFocused
                                  ? 'border-primary bg-primary/10'
                                  : 'border-border bg-background hover:bg-muted/50',
                                inUnsat && 'border-2 border-dashed border-amber-500',
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <button
                                  type="button"
                                  aria-label={`Toggle ${task.title}`}
                                  data-testid={`toggle-human-task-${task.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleHumanTask(task.id);
                                  }}
                                  className="shrink-0 text-primary hover:opacity-80"
                                >
                                  {task.completed ? (
                                    <CheckSquare className="size-4" />
                                  ) : (
                                    <Square className="size-4" />
                                  )}
                                </button>
                                <span
                                  className={cn(
                                    'truncate font-medium',
                                    task.completed && 'line-through text-muted-foreground',
                                  )}
                                >
                                  {task.title}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  [{task.duration_min}m]
                                </span>
                                <button
                                  type="button"
                                  title="Enter Deep-Work Focus (f)"
                                  aria-label={`Focus on ${task.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onStartDeepWorkFocus(task.id);
                                  }}
                                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  <Focus className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Right Track: Autonomous System Gate Nodes (`◈`, `UI-INV-03` / `SAB-UI-03`) */}
                    <div className="space-y-1.5">
                      {sGates.length === 0 ? (
                        <div className="flex h-full items-center rounded border border-dashed border-border/50 px-2.5 py-2 text-[11px] text-muted-foreground">
                          Solver / worktree track idle
                        </div>
                      ) : (
                        sGates.map((sg) => {
                          const isFocused =
                            focusedItem?.kind === 'system_gate' && focusedItem.id === sg.id;
                          return (
                            <div
                              key={sg.id}
                              data-testid={`system-gate-node-${sg.id}`}
                              data-gate-state={sg.state}
                              onClick={() => onFocusItem({ kind: 'system_gate', id: sg.id })}
                              className={cn(
                                'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                                isFocused
                                  ? 'border-primary bg-primary/10'
                                  : 'border-border bg-background hover:bg-muted/50',
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <button
                                  type="button"
                                  data-testid={`system-gate-badge-${sg.id}`}
                                  aria-label={`Attested gate ${sg.title} (machine-verified only)`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onAttemptTickSystemGate(sg.id);
                                  }}
                                  className={cn(
                                    'inline-flex shrink-0 items-center justify-center font-mono text-sm',
                                    sg.state === 'PAUSED_HUMAN_GATE' && 'text-amber-500',
                                    sg.state === 'RUNNING_CELL' && 'text-cyan-500',
                                    sg.state === 'VERIFIED_RECEIPT' && 'text-emerald-500',
                                    sg.state === 'QUEUED_CELL' && 'text-muted-foreground',
                                  )}
                                >
                                  ◈
                                </button>
                                <span className="truncate font-medium">{sg.title}</span>
                              </div>
                              <SystemGateStateBadge state={sg.state} />
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* #145 Ergonomic Breaks */}
                {brks.map((brk) => (
                  <div
                    key={brk.id}
                    className="flex items-center justify-between rounded-md border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-xs text-muted-foreground"
                  >
                    <span className="font-mono">{brk.start_hhmm}</span>
                    <span>{brk.label}</span>
                    <span className="font-mono text-[11px]">[{brk.duration_min}m]</span>
                  </div>
                ))}

                {/* Opaque Cross-Enclave Redacted Capacity Slots (`UI-INV-04` / `SAB-UI-02`) */}
                {opaques.map((op) => {
                  const isFocused =
                    focusedItem?.kind === 'opaque_slot' && focusedItem.id === op.slot_hmac;
                  return (
                    <button
                      key={op.slot_hmac}
                      type="button"
                      data-testid={`opaque-capacity-slot-${op.custody_tier}`}
                      data-slot-hmac={op.slot_hmac}
                      style={HATCHED_BG_STYLE}
                      onClick={() => {
                        onFocusItem({
                          kind: 'opaque_slot',
                          id: op.slot_hmac,
                          enclave: op.custody_tier,
                        });
                      }}
                      onDoubleClick={() => onRequestSwitchEnclave(op.custody_tier)}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md border px-3 py-2 text-left font-mono text-xs transition-colors',
                        isFocused
                          ? 'border-primary ring-1 ring-primary/40'
                          : 'border-border/80 text-muted-foreground hover:border-primary/40',
                      )}
                    >
                      <span>
                        {op.start_hhmm}–{op.end_hhmm}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground/85">
                        <Lock className="size-3" aria-hidden="true" />[
                        {ENCLAVE_PROFILES[op.custody_tier].shortTag} •{' '}
                        {(op.duration_min / 60).toFixed(1)}h Busy]
                      </span>
                      <span className="text-[10px]">{op.tlp}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function SystemGateStateBadge({ state }: { state: SystemGateNode['state'] }) {
  const styles: Record<SystemGateNode['state'], { label: string; cls: string }> = {
    PAUSED_HUMAN_GATE: {
      label: 'PAUSED_GATE',
      cls: 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    },
    RUNNING_CELL: {
      label: 'RUNNING_CELL',
      cls: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
    },
    VERIFIED_RECEIPT: {
      label: 'VERIFIED',
      cls: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    },
    QUEUED_CELL: {
      label: 'QUEUED',
      cls: 'border-border bg-muted text-muted-foreground',
    },
  };
  const entry = styles[state];
  return (
    <span className={cn('shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px]', entry.cls)}>
      {entry.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Center Canvas Lens 2: Unified Critical-Path DAG (`#038` + `#055`)
// ---------------------------------------------------------------------------

function DagLensSurface({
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
  const nodes = useMemo(() => {
    const all: Array<{
      id: string;
      label: string;
      badge: string;
      blockedBy: string[];
      zeroSlack: boolean;
      selection: FocusedSelection;
    }> = [];
    for (const g of gates) {
      all.push({
        id: g.id,
        label: g.title,
        badge: `● Gate #${g.plugin_number}`,
        blockedBy: g.blocked_by,
        zeroSlack: g.downstream_praxis_blocked_count > 0,
        selection: { kind: 'reviewer_gate', id: g.id },
      });
    }
    for (const sg of systemGates) {
      all.push({
        id: sg.id,
        label: sg.title,
        badge: `◈ ${sg.engine} (${sg.state})`,
        blockedBy: sg.blocked_by,
        zeroSlack: sg.state === 'PAUSED_HUMAN_GATE' || sg.state === 'RUNNING_CELL',
        selection: { kind: 'system_gate', id: sg.id },
      });
    }
    for (const t of humanTasks) {
      all.push({
        id: t.id,
        label: t.title,
        badge: `${t.completed ? '[x]' : '[ ]'} Human (${t.duration_min}m)`,
        blockedBy: t.blocked_by,
        zeroSlack: t.priority <= 2 && !t.completed,
        selection: { kind: 'human_task', id: t.id },
      });
    }
    return all;
  }, [gates, humanTasks, systemGates]);

  return (
    <section
      aria-label="Critical-Path DAG"
      data-testid="dag-lens-surface"
      data-plugin-ids="execution.gantt_critical_path,engineering.praxis_graph_monitor"
      className="space-y-3"
    >
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-1.5 font-semibold">
          <GitBranch className="size-3.5 text-primary" />
          <span>Critical-Path Dependency DAG (#038 CPM + #055 Praxis Worktrees)</span>
        </div>
        <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">
          ━━ Zero-slack critical edge
        </span>
      </div>

      <div className="space-y-2">
        {nodes.map((node) => {
          const active = focusedItem?.id === node.id;
          return (
            <div
              key={node.id}
              onClick={() => onFocusItem(node.selection)}
              className={cn(
                'cursor-pointer rounded-lg border p-3 text-xs transition-colors',
                node.zeroSlack ? 'border-amber-500/60 bg-amber-500/5' : 'border-border bg-surface/30',
                active && 'ring-2 ring-primary',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{node.label}</span>
                <div className="flex items-center gap-1.5">
                  {node.zeroSlack && (
                    <Badge variant="outline" className="border-amber-500/50 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                      0.0h slack · critical
                    </Badge>
                  )}
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {node.badge}
                  </Badge>
                </div>
              </div>
              {node.blockedBy.length > 0 && (
                <div className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                  Depends on upstream: {node.blockedBy.join(', ')}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Center Canvas Lens 3: Column-WIP-Limited Swimlane Board (`#037`)
// ---------------------------------------------------------------------------

const BOARD_COLUMNS: ReadonlyArray<{ id: BoardLaneId; label: string; wipLimit: number }> = [
  { id: 'ready', label: 'Ready', wipLimit: 5 },
  { id: 'in_flight_human', label: 'In Flight — Human', wipLimit: 2 },
  { id: 'in_flight_agent', label: 'In Flight — Agent Cell', wipLimit: 4 },
  { id: 'awaiting_sign_off', label: 'Awaiting Sign-Off', wipLimit: 3 },
  { id: 'verified', label: 'Verified', wipLimit: 10 },
];

function BoardLensSurface({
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
      Array<{ id: string; title: string; meta: string; p50p90: string; selection: FocusedSelection }>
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
        meta: `● #${g.plugin_number} · unblocks ${g.downstream_praxis_blocked_count}`,
        p50p90: `p50 0.1h · p90 0.4h`,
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
        meta: `◈ ${sg.engine}`,
        p50p90: `p50 ${(sg.cycle_p50_hours ?? 0.6).toFixed(1)}h · p90 ${(sg.cycle_p90_hours ?? 1.4).toFixed(1)}h`,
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
        meta: `${t.completed ? '[x]' : '[ ]'} ${t.duration_min}m · ${t.energy}`,
        p50p90: `p50 ${(t.cycle_p50_hours ?? 1.5).toFixed(1)}h · p90 ${(t.cycle_p90_hours ?? 2.8).toFixed(1)}h`,
        selection: { kind: 'human_task', id: t.id },
      });
    }
    return map;
  }, [gates, humanTasks, systemGates]);

  return (
    <section
      aria-label="Kanban Sprint Board"
      data-testid="board-lens-surface"
      data-plugin-id="execution.kanban_sprint_board"
      className="grid gap-2.5 md:grid-cols-5"
    >
      {BOARD_COLUMNS.map((col) => {
        const cards = byLane[col.id];
        const overWip = cards.length > col.wipLimit;
        return (
          <div
            key={col.id}
            className="flex flex-col rounded-lg border border-border bg-surface/30 p-2"
          >
            <div className="mb-2 flex items-center justify-between border-b border-border/70 pb-1.5">
              <span className="truncate text-[11px] font-semibold">{col.label}</span>
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono text-[10px]',
                  overWip ? 'bg-amber-500/20 text-amber-600' : 'bg-muted text-muted-foreground',
                )}
              >
                {cards.length}/{col.wipLimit}
              </span>
            </div>
            <div className="space-y-1.5">
              {cards.map((c) => (
                <div
                  key={c.id}
                  onClick={() => onFocusItem(c.selection)}
                  className={cn(
                    'cursor-pointer rounded border p-2 text-xs transition-colors',
                    focusedItem?.id === c.id
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-background hover:bg-muted/50',
                  )}
                >
                  <div className="font-medium leading-snug">{c.title}</div>
                  <div className="mt-1 font-mono text-[10px] text-muted-foreground">{c.meta}</div>
                  <div className="mt-1 font-mono text-[10px] text-primary/80">{c.p50p90}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Right Inspector Sub-Panels (`UI-INV-05`)
// ---------------------------------------------------------------------------

function ReviewerGateInspector({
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
    <div className="space-y-3 text-xs" data-testid="inspector-reviewer-gate">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
          GATE #{String(gate.plugin_number).padStart(3, '0')} • {gate.tlp}
        </span>
        <Badge variant="outline" className="font-mono text-[10px]">
          {gate.gate_plugin_id}
        </Badge>
      </div>

      <div>
        <h3 className="text-sm font-semibold">{gate.title}</h3>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          Ref: {gate.artifact_ref}
        </div>
        <div
          className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground"
          title={gate.artifact_sha256}
        >
          sha256:{gate.artifact_sha256}
        </div>
      </div>

      {/* 409 ArtifactDrift Fail-Closed Banner (`SAB-UI-04`) */}
      {gateSignError && (
        <Alert variant="destructive" data-testid="inspector-artifact-drift-alert">
          <AlertTitle className="text-xs">{gateSignError.code} (HTTP 409)</AlertTitle>
          <AlertDescription className="text-xs">{gateSignError.message}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-1 rounded-md border border-border bg-background/80 p-2.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Verification & Blast Radius
        </div>
        <ul className="space-y-1 text-xs">
          {gate.ears_requirements.map((req) => (
            <li key={req} className="text-[11px] text-foreground/90">
              • {req}
            </li>
          ))}
          <li className="font-mono text-[11px] text-muted-foreground">
            • {gate.caller_symbols_count} caller symbols • {gate.verification_tier}
          </li>
          <li className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400">
            • Signing unblocks Praxis cells: {gate.unblocks_cells.join(', ') || 'downstream'}
          </li>
        </ul>
      </div>

      <pre
        data-testid="inspector-gate-diff"
        className="max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[10px] leading-relaxed"
      >
        {gate.diff_preview}
      </pre>

      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          disabled={signingBusy}
          data-testid="sign-ed25519-gate-btn"
          onClick={onSign}
          className="justify-start gap-2 text-xs"
        >
          <KeyRound className="size-3.5" />
          <span>[s] Sign Ed25519 (#044)</span>
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant="outline"
            data-testid="request-revision-btn"
            onClick={onToggleRevision}
            className="justify-start text-xs"
          >
            [r] Request Revision
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="open-full-diff-btn"
            onClick={onOpenCockpit}
            className="justify-start gap-1 text-xs"
          >
            <span>[o] Full Cockpit</span>
            <ArrowUpRight className="size-3" />
          </Button>
        </div>
      </div>

      {revisionOpen && (
        <div className="space-y-2 rounded-md border border-border bg-background p-2">
          <Textarea
            rows={2}
            value={revisionText}
            onChange={(e) => onChangeRevisionText(e.target.value)}
            placeholder="Structured revision rationale routed back to Praxis…"
            className="text-xs"
          />
          <Button size="sm" onClick={onSubmitRevision} className="h-7 text-xs">
            Send Revision to Praxis
          </Button>
        </div>
      )}
    </div>
  );
}

function HumanTaskInspector({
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
    <div className="space-y-3 text-xs" data-testid="inspector-human-task">
      <div className="flex items-center justify-between">
        <Badge variant="secondary" className="font-mono text-[10px]">
          Human Task [ ] • {task.energy}
        </Badge>
        <span className="font-mono text-[11px] text-muted-foreground">
          {task.start_hhmm} · {task.duration_min}m
        </span>
      </div>

      <h3 className="text-sm font-semibold">{task.title}</h3>

      <div className="rounded-md border border-border bg-background/80 p-2.5">
        <div className="mb-1 flex items-center gap-1 font-mono text-[10px] uppercase text-muted-foreground">
          <FileCode2 className="size-3" />
          <span>Transcluded Spec (#001)</span>
        </div>
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
          {task.spec_markdown}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded border border-border/70 bg-muted/30 p-2 font-mono text-[11px]">
        <div>Logged (#034): {task.logged_minutes}m</div>
        <div>Priority: P{task.priority}</div>
      </div>

      {task.wikilinks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {task.wikilinks.map((wl) => (
            <button
              key={wl}
              type="button"
              onClick={() => onOpenWikilink(wl)}
              className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-primary/10"
            >
              {wl}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 pt-1">
        <Button size="sm" variant="outline" onClick={onToggleComplete} className="text-xs">
          [x] {task.completed ? 'Reopen' : 'Complete'}
        </Button>
        <Button size="sm" onClick={onStartFocus} className="gap-1 text-xs">
          <Sparkles className="size-3.5" />
          <span>[f] Focus (Alt+3)</span>
        </Button>
      </div>
    </div>
  );
}

function SystemGateInspector({
  gate,
  onAttemptManualTick,
  onOpenCockpit,
}: {
  gate: SystemGateNode;
  onAttemptManualTick: () => void;
  onOpenCockpit: () => void;
}) {
  return (
    <div className="space-y-3 text-xs" data-testid="inspector-system-gate">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
          <Hexagon className="size-3.5" />
          ATTESTED GATE ◈ • {gate.engine}
        </span>
        <SystemGateStateBadge state={gate.state} />
      </div>

      <h3 className="text-sm font-semibold">{gate.title}</h3>

      <div className="space-y-1.5 rounded-md border border-border bg-background/80 p-2.5 font-mono text-[11px]">
        <div className="text-[10px] uppercase text-muted-foreground">
          Required Machine Receipt (UI-INV-03)
        </div>
        <div className="text-foreground">{gate.required_receipt_kind}</div>
        <div className="text-muted-foreground">
          Projector: {gate.projector_plugin_id} (0 DB writes)
        </div>
        {gate.receipt_digest && (
          <div className="truncate text-emerald-600 dark:text-emerald-400">
            Receipt: {gate.receipt_digest}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          onClick={onOpenCockpit}
          data-testid="drill-in-system-cockpit-btn"
          className="justify-between text-xs"
        >
          <span>[Enter] Open {gate.engine} Cockpit</span>
          <ArrowUpRight className="size-3.5" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="attempt-manual-tick-btn"
          onClick={onAttemptManualTick}
          className="text-xs text-muted-foreground"
        >
          [x] Manual Tick (Locked by Kernel Receipt)
        </Button>
      </div>
    </div>
  );
}

function OpaqueSlotInspector({
  block,
  onSwitchEnclave,
}: {
  block: OpaqueCapacityEnvelope;
  onSwitchEnclave: () => void;
}) {
  return (
    <div className="space-y-3 text-xs" data-testid="inspector-opaque-slot">
      <div className="flex items-center justify-between">
        <Badge variant="destructive" className="font-mono text-[10px]">
          {block.tlp} • OPAQUE ENVELOPE
        </Badge>
        <span className="font-mono text-[10px] text-muted-foreground">{block.slot_hmac}</span>
      </div>
      <h3 className="text-sm font-semibold">
        [{ENCLAVE_PROFILES[block.custody_tier].shortTag} • {(block.duration_min / 60).toFixed(1)}h
        Busy]
      </h3>
      <p className="text-muted-foreground">
        Projected via <code className="font-mono">v_opaque_capacity_slots</code> (
        <code className="font-mono">ADR-0013</code>). Zero titles, links, client names, or vault
        text columns cross enclave RLS boundaries.
      </p>
      <div className="rounded border border-border bg-muted/30 p-2 font-mono text-[11px]">
        <div>Window: {block.start_hhmm}–{block.end_hhmm}</div>
        <div>Energy Band: {block.energy_band}</div>
        <div>Commitment: {block.is_hard_commitment ? 'Hard' : 'Soft'}</div>
      </div>
      <Button size="sm" variant="outline" onClick={onSwitchEnclave} className="w-full text-xs">
        Switch Workspace Enclave to {block.custody_tier}
      </Button>
    </div>
  );
}

function MissionQuickInspector({
  mission,
  onOpenDossier,
  onOpenWikilink,
}: {
  mission: MissionEntityV1;
  onOpenDossier: () => void;
  onOpenWikilink: (wl: string) => void;
}) {
  return (
    <div className="space-y-3 text-xs" data-testid="inspector-mission">
      <div className="flex items-center justify-between">
        <Badge variant="outline" className="font-mono text-[10px]">
          {mission.mission_id} • {mission.status.toUpperCase()}
        </Badge>
        <span className="font-mono text-[10px] text-muted-foreground">
          {mission.weekly_hours_target.toFixed(1)}h/wk
        </span>
      </div>
      <h3 className="text-sm font-semibold">{mission.title}</h3>
      <p className="line-clamp-5 whitespace-pre-wrap text-muted-foreground">
        {mission.charter_markdown}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {mission.wikilinks.map((wl) => (
          <button
            key={wl}
            type="button"
            onClick={() => onOpenWikilink(wl)}
            className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-primary/10"
          >
            {wl}
          </button>
        ))}
      </div>
      <Button size="sm" onClick={onOpenDossier} className="w-full text-xs">
        Open Mission Dossier (Alt+2)
      </Button>
    </div>
  );
}
