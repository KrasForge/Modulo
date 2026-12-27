import { useEffect, useState } from 'react';
import {
  BellOff,
  CheckCircle2,
  Cpu,
  FileText,
  Inbox,
  MessageSquareWarning,
  Pause,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Badge, Button, Input, Textarea, cn } from '@/ui';
import { LogosProofWorkbench } from '../../logos/LogosProofWorkbench';
import { LaplaceTraceViewer } from '../../laplace/LaplaceTraceViewer';
import {
  ENCLAVE_PROFILES,
  type CustodyEnclave,
  type DistractionEntry,
  type HumanTaskItem,
  type MissionEntityV1,
} from './workMissionsModel';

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
  const profile = ENCLAVE_PROFILES[activeEnclave];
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
  const objectiveTitle =
    focusedTask?.title ?? activeMission?.title ?? 'Ultradian Deep-Work Session';

  const initialSec = focusedTask
    ? Math.max(15 * 60, focusedTask.duration_min * 60)
    : ULTRADIAN_SECONDS;
  const elapsedMinutes = Math.max(1, Math.round((initialSec - remainingSec) / 60) || 25);

  return (
    <div
      data-testid="altitude-deep-work-focus"
      data-quiet-mode="deep_work_quiet"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Floating Top-Right Focus Pill (#034 deep_work_timer + #145 ergonomics_break_guardian + #095 quiet mode) */}
      <div
        data-testid="deep-work-focus-pill"
        data-plugin-ids="execution.deep_work_timer,vitality.ergonomics_break_guardian"
        className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-surface/60 px-4 py-1.5 backdrop-blur-md sm:absolute sm:right-4 sm:top-3 sm:rounded-full sm:border sm:py-1 sm:shadow-lg"
      >
        <div className="flex items-center gap-2 text-xs">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]',
              profile.badgeClass,
            )}
          >
            {profile.defaultTlp}
          </span>
          <span
            title="#095 workflows.notification_dispatcher in deep_work_quiet mode"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
          >
            <BellOff className="size-3 text-emerald-500" aria-hidden="true" />
            <span className="hidden md:inline">quiet</span>
          </span>
          <span className="max-w-48 truncate font-medium">{objectiveTitle}</span>
          <span
            data-testid="focus-ultradian-countdown"
            className="rounded bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary"
          >
            {mins}:{secs}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            aria-label={running ? 'Pause focus timer' : 'Resume focus timer'}
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </button>
          <button
            type="button"
            data-testid="focus-distraction-hotkey-btn"
            title="Log 5-word distraction cause (d)"
            onClick={() => onToggleDistractionPopover(!distractionOpen)}
            className="rounded-full px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            [d]
          </button>
          <button
            type="button"
            data-testid="focus-quick-capture-btn"
            title="Quick capture to enclave inbox (c)"
            onClick={onOpenQuickCapture}
            className="rounded-full px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            [c]
          </button>
          <button
            type="button"
            data-testid="focus-complete-session-btn"
            title="Log focus session & complete block"
            onClick={() => onCompleteFocusBlock(elapsedMinutes)}
            className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
          >
            <CheckCircle2 className="size-3" />
            <span>Done</span>
          </button>
          <button
            type="button"
            data-testid="exit-deep-work-focus-btn"
            title="Return to Flight Deck (Alt+1)"
            onClick={onExitFocus}
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Inline `< 5s` 5-word Distraction Cause Popover (`d`) */}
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
          className="z-40 mx-4 mt-2 flex items-center gap-2 rounded-lg border border-amber-500/50 bg-popover p-2.5 shadow-xl sm:absolute sm:right-4 sm:top-14 sm:w-96"
        >
          <MessageSquareWarning className="size-4 shrink-0 text-amber-500" />
          <Input
            autoFocus
            value={distractionCause}
            onChange={(e) => setDistractionCause(e.target.value)}
            placeholder="5-word distraction cause (Enter to log)…"
            aria-label="5-word distraction cause"
            className="h-7 flex-1 text-xs"
          />
          <Button type="submit" size="sm" className="h-7 text-xs">
            Log
          </Button>
        </form>
      )}

      {/* 95% Viewport Primary Craft Surface (§2.4) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4 pt-3 sm:px-8 sm:pt-12">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSurface('markdown_composer')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                surface === 'markdown_composer'
                  ? 'bg-primary/15 text-foreground'
                  : 'text-muted-foreground hover:bg-muted',
              )}
            >
              <FileText className="size-3.5" />
              <span>Markdown / LaTeX Craft (#001/#006)</span>
            </button>
            <button
              type="button"
              onClick={() => setSurface('logos_proof_59')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                surface === 'logos_proof_59'
                  ? 'bg-primary/15 text-foreground'
                  : 'text-muted-foreground hover:bg-muted',
              )}
            >
              <ShieldCheck className="size-3.5" />
              <span>Logos Proof Workbench (#059)</span>
            </button>
            <button
              type="button"
              onClick={() => setSurface('laplace_trace_62')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                surface === 'laplace_trace_62'
                  ? 'bg-primary/15 text-foreground'
                  : 'text-muted-foreground hover:bg-muted',
              )}
            >
              <Cpu className="size-3.5" />
              <span>Laplace Trace (#062)</span>
            </button>
          </div>

          {recentDistractions.length > 0 && (
            <Badge variant="outline" className="font-mono text-[10px]">
              Distractions logged: {recentDistractions.length} (latest: &ldquo;
              {recentDistractions[recentDistractions.length - 1].five_word_cause}&rdquo;)
            </Badge>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-xl border border-border bg-surface/20 p-4">
          {surface === 'markdown_composer' ? (
            <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{objectiveTitle}</span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                  <Inbox className="size-3" />
                  <span>{activeEnclave} vault buffer</span>
                </span>
              </div>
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
                className="min-h-[60vh] flex-1 resize-none border-0 bg-transparent font-mono text-sm leading-relaxed focus-visible:ring-0"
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
