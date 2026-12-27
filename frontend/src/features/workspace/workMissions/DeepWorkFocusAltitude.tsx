import { useEffect, useState } from 'react';
import { BellOff, Check, Pause, Play, Plus, X } from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { LogosProofWorkbench } from '../../logos/LogosProofWorkbench';
import { LaplaceTraceViewer } from '../../laplace/LaplaceTraceViewer';
import {
  type CustodyEnclave,
  type DistractionEntry,
  type HumanTaskItem,
  type MissionEntityV1,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';

type CraftSurfaceId = 'markdown_composer' | 'logos_proof_59' | 'laplace_trace_62';

export interface DeepWorkFocusAltitudeProps {
  activeEnclave: CustodyEnclave;
  focusedTask: HumanTaskItem | null;
  activeMission: MissionEntityV1 | null;
  distractionOpen: boolean;
  recentDistractions: DistractionEntry[];
  onToggleDistractionPopover: (open: boolean) => void;
  onUpdateTaskSpec: (taskId: string, markdown: string) => void;
  onUpdateMissionCharter: (missionId: string, markdown: string) => void;
  onLogDistraction: (fiveWordCause: string) => void;
  onCompleteFocusBlock: (elapsedMinutes: number) => void;
  onOpenQuickCapture: () => void;
  onExitFocus: () => void;
}

const ULTRADIAN_SECONDS = 90 * 60;

export function DeepWorkFocusAltitude({
  activeEnclave,
  focusedTask,
  activeMission,
  distractionOpen,
  recentDistractions,
  onToggleDistractionPopover,
  onUpdateTaskSpec,
  onUpdateMissionCharter,
  onLogDistraction,
  onCompleteFocusBlock,
  onOpenQuickCapture,
  onExitFocus,
}: DeepWorkFocusAltitudeProps) {
  const [surface, setSurface] = useState<CraftSurfaceId>('markdown_composer');
  const [remainingSec, setRemainingSec] = useState<number>(
    focusedTask ? Math.max(15 * 60, focusedTask.duration_min * 60) : ULTRADIAN_SECONDS,
  );
  const [running, setRunning] = useState(true);
  const [distractionCause, setDistractionCause] = useState('');

  useEffect(() => {
    setRemainingSec(
      focusedTask ? Math.max(15 * 60, focusedTask.duration_min * 60) : ULTRADIAN_SECONDS,
    );
  }, [focusedTask?.id]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setRemainingSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const secs = String(remainingSec % 60).padStart(2, '0');
  const objectiveTitle = focusedTask?.title ?? activeMission?.title ?? 'Deep-Work Session';
  const initialSec = focusedTask
    ? Math.max(15 * 60, focusedTask.duration_min * 60)
    : ULTRADIAN_SECONDS;
  const elapsedMinutes = Math.max(1, Math.round((initialSec - remainingSec) / 60) || 25);

  return (
    <div
      data-testid="altitude-deep-work-focus"
      data-quiet-mode="deep_work_quiet"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Minimal serene Focus Bar (mirrors PlannerFocusBar) */}
      <header
        data-testid="deep-work-focus-pill"
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4"
      >
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <BellOff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate font-medium text-foreground">{objectiveTitle}</span>
          <span className="hidden text-muted-foreground sm:inline">
            · {friendlyEnclaveName(activeEnclave)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            data-testid="focus-ultradian-countdown"
            className="rounded-md bg-surface-2 px-2 py-1 font-mono text-xs font-semibold tabular-nums text-foreground"
          >
            {mins}:{secs}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setRunning((r) => !r)}
            aria-label={running ? 'Pause focus timer' : 'Resume focus timer'}
          >
            {running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="focus-distraction-hotkey-btn"
            title="Log a distraction (d)"
            onClick={() => onToggleDistractionPopover(!distractionOpen)}
            className="h-8 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
          >
            Log distraction
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="focus-quick-capture-btn"
            title="Quick capture (c)"
            onClick={onOpenQuickCapture}
            className="h-8 gap-1 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
          >
            <Plus className="size-3.5" />
            <span>Capture</span>
          </Button>
          <Button
            size="sm"
            data-testid="focus-complete-session-btn"
            onClick={() => onCompleteFocusBlock(elapsedMinutes)}
            className="h-8 gap-1 rounded-lg px-2.5 text-xs"
          >
            <Check className="size-3.5" />
            <span>Finish</span>
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            data-testid="exit-deep-work-focus-btn"
            title="Exit focus (Alt+1)"
            onClick={onExitFocus}
          >
            <X className="size-4" />
          </Button>
        </div>
      </header>

      {/* Inline quick distraction bar */}
      {distractionOpen && (
        <form
          data-testid="distraction-popover"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = distractionCause.trim().split(/\s+/).slice(0, 5).join(' ');
            if (!trimmed) return;
            onLogDistraction(trimmed);
            setDistractionCause('');
            onToggleDistractionPopover(false);
          }}
          className="flex items-center justify-center gap-2 border-b border-border bg-surface/60 px-4 py-2"
        >
          <Input
            autoFocus
            value={distractionCause}
            onChange={(e) => setDistractionCause(e.target.value)}
            placeholder="Briefly note the distraction (up to 5 words)…"
            aria-label="5-word distraction cause"
            className="h-8 max-w-md bg-background text-xs"
          />
          <Button type="submit" size="sm" className="h-8 text-xs">
            Save
          </Button>
        </form>
      )}

      {/* Spacious Centered Craft Workspace */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5">
              {(
                [
                  { id: 'markdown_composer', label: 'Notes' },
                  { id: 'logos_proof_59', label: 'Proofs' },
                  { id: 'laplace_trace_62', label: 'Traces' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSurface(tab.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    surface === tab.id
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {recentDistractions.length > 0 && (
              <span className="text-xs text-muted-foreground">
                Distractions: {recentDistractions.length} (
                {recentDistractions[recentDistractions.length - 1].five_word_cause})
              </span>
            )}
          </div>

          {surface === 'markdown_composer' ? (
            <div className="space-y-3">
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                {objectiveTitle}
              </h2>
              <Textarea
                aria-label="Deep-Work Markdown Composer"
                data-testid="deep-work-markdown-composer"
                value={
                  focusedTask
                    ? focusedTask.spec_markdown
                    : activeMission?.charter_markdown ?? ''
                }
                onChange={(e) => {
                  if (focusedTask) onUpdateTaskSpec(focusedTask.id, e.target.value);
                  else if (activeMission)
                    onUpdateMissionCharter(activeMission.mission_id, e.target.value);
                }}
                className="min-h-[60vh] resize-none border-0 bg-transparent px-0 text-sm leading-7 focus-visible:ring-0"
              />
            </div>
          ) : surface === 'logos_proof_59' ? (
            <LogosProofWorkbench
              receipt={{
                schema: 'logos.receipt-v1',
                receipt_id: 'rcpt-focus-m14',
                verdict: 'PROVEN_UNBOUNDED',
                spec_kind: 'lean4',
                solver_digests: { lean4: 'sha256:9b2d4e18', souffle: 'sha256:88c4e019' },
                input_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                lean_axioms_used: ['propext', 'Classical.choice', 'Quot.sound'],
                sorry_count: 0,
                cover_obligations_satisfied: 6,
                bindings_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
                heavy_flock_wait_ms: 14,
                lane: 'fast',
              }}
            />
          ) : (
            <LaplaceTraceViewer
              transcript={{
                schema: 'laplace.transcript-v1',
                transcript_id: 'tr-focus-m14',
                transcript_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                root_snapshot_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
                schedule: {
                  schema: 'laplace.schedule-v1',
                  schedule_id: 'sched-focus-m14',
                  master_seed: 42,
                  virtual_clock_start_ns: 0,
                  quantum_rbc: 10_000,
                  events: [{ at_epoch: 1, kind: 'quantum_step', tid: 1 }],
                },
                timeline: [
                  {
                    epoch: 1,
                    virtual_time_ns: 1200,
                    tid: 1,
                    event_kind: 'cpg_commit',
                    symbol: 'SubstrateLowerer::deterministic_symbol_uid',
                    detail: 'Deterministic Blake3 NodeUid committed',
                    outcome: 'CLEAN',
                  },
                ],
                fault_matrix: [],
              }}
              slice={{
                schema: 'laplace.slice-v1',
                slice_id: 'slice-focus-m14',
                trap_site: {
                  epoch: 1,
                  pc: '0x00401280',
                  symbol: 'SubstrateLowerer::deterministic_symbol_uid',
                  source_location: 'crates/basanos-cpg/src/lowering.rs:86',
                  signal_or_assertion: 'INVARIANT_HELD',
                },
                causal_chain: [],
                byte_size: 512,
              }}
              receipt={{
                schema: 'laplace.receipt-v1',
                receipt_id: 'lap-rcpt-m14',
                laplace_binary_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                target_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
                schedule_sha256: '88c4e0192fa1b3d0e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                transcript_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                canary_double_run: {
                  run_a_retired_branches: 18420,
                  run_b_retired_branches: 18420,
                  run_a_post_state_sha256: '1d7a94c05e823f11e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                  run_b_post_state_sha256: '1d7a94c05e823f11e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                  epochs_diverged: 0,
                },
                outcome: 'CLEAN',
                minimized_events_count: 1,
                heavy_flock_wait_ms: 8,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
