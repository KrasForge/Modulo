import { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import type {
  MissionEntityV1,
  OikosSliceState,
  WorkflowRunState,
} from './workMissionsModel';

const PLAYBOOKS: ReadonlyArray<{ command: string; label: string; defaultTier: '1' | '2' | '3' }> = [
  { command: '/plan-change', label: 'Plan Change Capsule', defaultTier: '2' },
  { command: '/implement', label: 'Implement Slice', defaultTier: '2' },
  { command: '/bugfix', label: 'Bugfix & Regression', defaultTier: '1' },
  { command: '/review-diff', label: 'Review & Mutant Diff', defaultTier: '2' },
  { command: '/audit', label: 'Basanos Security Audit', defaultTier: '3' },
  { command: '/rtl-synth', label: 'RTL Synth & CDC', defaultTier: '2' },
  { command: '/formal-rtl', label: 'SymbiYosys Formal RTL', defaultTier: '3' },
  { command: '/hw-cosim', label: 'Verilator Co-Sim', defaultTier: '2' },
  { command: '/physics-sweep', label: 'Chora Physics Sweep', defaultTier: '2' },
  { command: '/plan-cycle', label: 'Clingo Cycle Solve', defaultTier: '1' },
];

export interface WorkflowDispatchDrawerProps {
  mission: MissionEntityV1 | null;
  defaultWorkflow?: string;
  defaultPrompt?: string;
  taskId?: string;
  oikosSlice: OikosSliceState;
  activeRuns: readonly WorkflowRunState[];
  expanded: boolean;
  onToggleExpanded: () => void;
  onDispatch: (payload: {
    workflow: string;
    tier: '1' | '2' | '3';
    prompt: string;
    taskId?: string;
  }) => void;
  onControlRun: (
    runId: string,
    action: 'pause' | 'resume' | 'retry_failed_node' | 'abort_and_bundle',
  ) => void;
  onClose: () => void;
}

/**
 * Inline Active Workflow Launcher & Live ProcessGraph Control Drawer (`r`, PR #166 §4.3).
 * Pre-fills bound repo/branch/engagement from active Mission (`UI-INV-07`) and shows Oikos capacity.
 */
export function WorkflowDispatchDrawer({
  mission,
  defaultWorkflow = '/implement',
  defaultPrompt = '',
  taskId,
  oikosSlice,
  activeRuns,
  expanded,
  onToggleExpanded,
  onDispatch,
  onControlRun,
  onClose,
}: WorkflowDispatchDrawerProps) {
  const [workflow, setWorkflow] = useState(defaultWorkflow);
  const [tier, setTier] = useState<'1' | '2' | '3'>('2');
  const [prompt, setPrompt] = useState(defaultPrompt);

  const bindings = mission?.resource_bindings ?? {};
  const freeSlots = Math.max(0, oikosSlice.max_worktrees - oikosSlice.active_worktrees);

  return (
    <section
      aria-label="Workflow Launcher"
      data-testid="workflow-dispatch-drawer"
      className="space-y-3 rounded-xl border border-primary/40 bg-surface/60 p-3.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Terminal className="size-3.5 text-primary" aria-hidden="true" />
          <span>Workflow Launcher</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            title={expanded ? 'Compact rail' : 'Expand rail to 36rem'}
            onClick={onToggleExpanded}
          >
            {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Close workflow launcher"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Oikos Capacity Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xxs text-muted-foreground">
        <span>
          Worktrees: <strong className="text-foreground">{freeSlots}/{oikosSlice.max_worktrees} free</strong>
        </span>
        <span>
          Lock:{' '}
          <strong className={oikosSlice.solver_lock_state === 'IDLE' ? 'text-success' : 'text-warning'}>
            {oikosSlice.solver_lock_state}
          </strong>
        </span>
      </div>

      {/* Playbook Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onDispatch({ workflow, tier, prompt: prompt.trim(), taskId });
          setPrompt('');
        }}
        className="space-y-2.5"
      >
        <div className="flex flex-wrap gap-1">
          {PLAYBOOKS.map((pb) => (
            <button
              key={pb.command}
              type="button"
              onClick={() => {
                setWorkflow(pb.command);
                setTier(pb.defaultTier);
              }}
              className={cn(
                'rounded-md px-2 py-0.5 font-mono text-xxs transition-colors',
                workflow === pb.command
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-surface-2 text-muted-foreground hover:text-foreground',
              )}
            >
              {pb.command}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Input
            readOnly
            value={
              bindings.repo_path
                ? `${bindings.repo_path}${bindings.git_branch ? ` @ ${bindings.git_branch}` : ''}`
                : mission?.mission_id ?? 'No repo bound'
            }
            aria-label="Bound target context"
            className="h-7 bg-background font-mono text-xxs text-muted-foreground"
          />
          <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
            {(['1', '2', '3'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTier(t)}
                className={cn(
                  'rounded px-2 py-0.5 text-xxs font-medium',
                  tier === t ? 'bg-primary/15 text-primary' : 'text-muted-foreground',
                )}
              >
                T{t}
              </button>
            ))}
          </div>
        </div>

        <Textarea
          rows={2}
          data-testid="workflow-prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={`Instructions for ${workflow} (inherits ${mission?.mission_id ?? 'Mission'} bindings)…`}
          className="resize-none bg-background text-xs"
        />

        <Button type="submit" size="sm" data-testid="workflow-launch-btn" className="h-8 w-full gap-1.5 text-xs">
          <Play className="size-3.5" aria-hidden="true" />
          <span>Run {workflow} (Tier {tier})</span>
        </Button>
      </form>

      {/* Active Runs & ProcessGraph Step Chips */}
      {activeRuns.length > 0 && (
        <div className="space-y-2 border-t border-border/70 pt-2.5">
          <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
            Active Runs ({activeRuns.length})
          </div>
          {activeRuns.map((run) => (
            <div
              key={run.run_id}
              data-testid={`workflow-run-${run.run_id}`}
              className="space-y-2 rounded-lg border border-border/80 bg-background p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xxs font-semibold text-foreground">
                  {run.workflow} · {run.worktree_branch}
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-px text-xxs font-medium',
                    run.status === 'RUNNING'
                      ? 'bg-primary/15 text-primary'
                      : run.status === 'PAUSED'
                        ? 'bg-warning/15 text-warning'
                        : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {run.status}
                </span>
              </div>

              {/* ProcessGraph Step Chips */}
              <div className="flex flex-wrap items-center gap-1">
                {run.steps.map((step) => (
                  <span
                    key={step.id}
                    title={step.output_summary}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xxs',
                      step.status === 'completed'
                        ? 'bg-success/15 text-success'
                        : step.status === 'running'
                          ? 'bg-primary/15 text-primary'
                          : 'bg-surface-2 text-muted-foreground',
                    )}
                  >
                    {step.status === 'completed' ? (
                      <CheckCircle2 className="size-2.5" />
                    ) : step.status === 'running' ? (
                      <Loader2 className="size-2.5 animate-spin" />
                    ) : (
                      <Circle className="size-2.5" />
                    )}
                    <span>{step.id}</span>
                  </span>
                ))}
              </div>

              {run.bundle_path && (
                <div className="font-mono text-xxs text-muted-foreground">
                  Saved bundle: {run.bundle_path}
                </div>
              )}

              {/* Run Controls */}
              <div className="flex flex-wrap gap-1 pt-0.5">
                {run.status === 'RUNNING' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onControlRun(run.run_id, 'pause')}
                    className="h-6 gap-1 px-2 text-xxs"
                  >
                    <Pause className="size-2.5" />
                    <span>Pause</span>
                  </Button>
                ) : run.status === 'PAUSED' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onControlRun(run.run_id, 'resume')}
                    className="h-6 gap-1 px-2 text-xxs"
                  >
                    <Play className="size-2.5" />
                    <span>Resume</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onControlRun(run.run_id, 'retry_failed_node')}
                  className="h-6 gap-1 px-2 text-xxs"
                >
                  <RotateCcw className="size-2.5" />
                  <span>Retry step</span>
                </Button>
                {run.status !== 'ABORTED_BUNDLED' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onControlRun(run.run_id, 'abort_and_bundle')}
                    className="h-6 gap-1 px-2 text-xxs text-destructive hover:text-destructive"
                  >
                    <Square className="size-2.5" />
                    <span>Abort &amp; bundle</span>
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
