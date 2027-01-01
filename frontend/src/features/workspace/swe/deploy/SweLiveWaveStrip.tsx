import { ChevronRight, FastForward, Pause, Play, Zap } from 'lucide-react';
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import type { DeploymentCell, DeploymentRun, WaveHandoffMode } from './sweDeployApi';

const STATUS_LABEL: Record<DeploymentCell['status'], string> = {
  queued: 'queued',
  running: 'running',
  verifying: 'verifying',
  pr_ready: 'arbitration (#048)',
  merged: 'merged ✓',
  quota_parked: 'quota parked',
  paused: 'paused',
  failed: 'failed',
  aborted: 'aborted',
};

function cellBadgeText(cell: DeploymentCell): string {
  if (cell.mutant_kill_pct != null && (cell.status === 'pr_ready' || cell.status === 'merged')) {
    return `Mutants ${Math.round(cell.mutant_kill_pct)}% ✓`;
  }
  if (cell.status === 'pr_ready' && cell.pr_number != null) return `PR #${cell.pr_number}`;
  return STATUS_LABEL[cell.status];
}

function runLabel(run: DeploymentRun): string {
  const at = run.created_at ? new Date(run.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : run.deployment_id.slice(0, 8);
  return `${run.selected_pool} · ${run.status.replace('_', ' ')} · ${at}`;
}

export function SweLiveWaveStrip({
  run,
  runs = [],
  onSelectRun,
  busy,
  onSelectPackage,
  onInspectSheet,
  onPauseWave,
  onResumeWave,
  onAdvanceWave,
  onSetHandoff,
}: {
  run: DeploymentRun;
  runs?: DeploymentRun[];
  onSelectRun?: (deploymentId: string) => void;
  busy: boolean;
  onSelectPackage?: (packageId: string) => void;
  onInspectSheet?: () => void;
  onPauseWave: () => void;
  onResumeWave: () => void;
  onAdvanceWave: () => void;
  onSetHandoff: (mode: WaveHandoffMode) => void;
}) {
  const waveCells = run.cells.filter((c) => c.wave_index === run.current_wave_index);
  const activeCount = waveCells.filter((c) => c.status === 'running' || c.status === 'verifying').length;
  const totalWaves = Math.max(1, new Set(run.cells.map((c) => c.wave_index)).size);
  const hasNextWave = run.cells.some((c) => c.wave_index > run.current_wave_index);
  const auto = run.wave_handoff_mode === 'auto_on_green';
  const isPaused = run.status === 'paused';

  return (
    <div
      role="region"
      aria-label="Active deployment wave"
      className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-1 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          <Zap className="size-3.5 text-primary" aria-hidden="true" />
          Wave {run.current_wave_index + 1}/{totalWaves} {run.status.replace('_', ' ')} ({activeCount}/{run.max_active_worktrees} cells)
        </span>
        {runs.length > 1 && onSelectRun ? (
          <Select value={run.deployment_id} onValueChange={onSelectRun}>
            <SelectTrigger aria-label="Deployment run" className="h-7 w-auto gap-1 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{runs.map((one) => <SelectItem key={one.deployment_id} value={one.deployment_id}>{runLabel(one)}</SelectItem>)}</SelectContent>
          </Select>
        ) : (
          <span className="text-muted-foreground">· {run.selected_pool}</span>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {waveCells.map((cell) => (
            <button
              key={cell.cell_id}
              type="button"
              onClick={() => onSelectPackage?.(cell.package_id)}
              className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-muted"
              title={`${cell.wbs_code} ${cell.package_title} — ${cell.worktree_branch}`}
            >
              <span aria-hidden="true" className="text-primary">◈</span>
              <span className="font-medium">{cell.wbs_code}</span>
              <span className="text-muted-foreground">{cellBadgeText(cell)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={auto ? 'secondary' : 'outline'}
          className="h-7 px-2 text-xs"
          disabled={busy}
          aria-pressed={auto}
          title="Start the next wave when every task of this one has a pull request"
          onClick={() => onSetHandoff(auto ? 'manual_gate' : 'auto_on_green')}
        >
          Auto-advance: {auto ? 'on' : 'off'}
        </Button>
        {isPaused ? (
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy} onClick={onResumeWave}>
            <Play className="mr-1 size-3" aria-hidden="true" />
            Resume wave
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy} onClick={onPauseWave}>
            <Pause className="mr-1 size-3" aria-hidden="true" />
            Pause wave
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={busy}
          onClick={onAdvanceWave}
        >
          <FastForward className="mr-1 size-3" aria-hidden="true" />
          {hasNextWave ? 'Advance wave' : 'Complete wave'}
        </Button>
        {onInspectSheet && (
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onInspectSheet}>
            Inspect
            <ChevronRight className="ml-0.5 size-3" aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}
