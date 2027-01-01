import { useState } from 'react';
import { AlertTriangle, ChevronDown, Loader2, Play, Rocket } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@/ui';
import type { SwePackage } from '../sweApi';
import type { BlockedPackage, DeploymentRun, PreflightDeployPlan } from './sweDeployApi';
import { SweReadinessBlockerPopover } from './SweReadinessBlockerPopover';

function localReadiness(leaves: readonly SwePackage[]): {
  readyCount: number;
  uncompiledCount: number;
  blocked: BlockedPackage[];
} {
  const open = leaves.filter((one) => !one.milestone && one.status !== 'merged');
  const blocked: BlockedPackage[] = [];
  let readyCount = 0;
  let uncompiledCount = 0;
  for (const pkg of open) {
    const reasons: string[] = [];
    if (pkg.hill_position_pct < 50) reasons.push('uphill');
    if (!pkg.acceptance_ears_json.length) reasons.push('missing_ears');
    if (pkg.open_questions.length > 0) reasons.push('open_questions');
    if (reasons.length) {
      blocked.push({
        package_id: pkg.package_id,
        wbs_code: pkg.wbs_code,
        title: pkg.title,
        hill_position_pct: pkg.hill_position_pct,
        component: pkg.pbs_component_ref,
        reasons,
        cycle_modules: [],
      });
    } else {
      readyCount++;
      if (!pkg.change_capsule_id) uncompiledCount++;
    }
  }
  return { readyCount, uncompiledCount, blocked };
}

export function DeployAgentsToolbarButton({
  leaves,
  activeRun,
  preflight,
  preflighting,
  maxSlots,
  onOpenSheet,
  onToggleStrip,
  onJumpToPackage,
  onMoveToCrest,
  onInspectDsm,
}: {
  leaves: readonly SwePackage[];
  activeRun: DeploymentRun | null;
  preflight: PreflightDeployPlan | null;
  preflighting: boolean;
  maxSlots: number;
  onOpenSheet: () => void;
  onToggleStrip?: () => void;
  onJumpToPackage?: (packageId: string) => void;
  onMoveToCrest?: (packageId: string) => void;
  onInspectDsm?: () => void;
}) {
  const [blockerOpen, setBlockerOpen] = useState(false);
  const local = localReadiness(leaves);
  const readyCount = preflight ? preflight.ready_count : local.readyCount;
  const blocked = preflight ? preflight.held_back : local.blocked;

  // State D: Active wave running or quota_parked
  if (activeRun) {
    const activeCells = activeRun.cells.filter((c) => c.status === 'running' || c.status === 'verifying' || c.status === 'quota_parked').length;
    const isParked = activeRun.status === 'quota_parked';
    return (
      <Button
        type="button"
        size="sm"
        variant={isParked ? 'outline' : 'secondary'}
        onClick={onToggleStrip ?? onOpenSheet}
        onDoubleClick={onOpenSheet}
        title="Click to toggle Live Wave Strip · Double-click to open deploy sheet (Shift+D)"
      >
        <span
          aria-hidden="true"
          className={`mr-1.5 inline-block size-2 rounded-full ${isParked ? 'bg-warning' : 'animate-pulse bg-primary'}`}
        />
        <Play className="mr-1 size-3" aria-hidden="true" />
        {isParked ? `Agents parked (${activeCells}/${maxSlots})` : `Agents running (${activeCells}/${maxSlots})`}
      </Button>
    );
  }

  // State A (compiling)
  if (preflighting) {
    return (
      <Button type="button" size="sm" variant="outline" disabled>
        <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
        Compile &amp; deploy ({readyCount})…
      </Button>
    );
  }

  // State C: Zero ready, blockers present
  if (readyCount === 0 && blocked.length > 0) {
    return (
      <Popover open={blockerOpen} onOpenChange={setBlockerOpen}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="outline" className="border-warning/60 text-foreground">
            <AlertTriangle className="mr-1.5 size-3.5 text-warning" aria-hidden="true" />
            Review blockers ({blocked.length})
            <ChevronDown className="ml-1 size-3.5 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96 p-3">
          <SweReadinessBlockerPopover
            blocked={blocked}
            onJumpToPackage={(id) => {
              setBlockerOpen(false);
              onJumpToPackage?.(id);
            }}
            onMoveToCrest={(id) => {
              setBlockerOpen(false);
              onMoveToCrest?.(id);
            }}
            onInspectDsm={() => {
              setBlockerOpen(false);
              onInspectDsm?.();
            }}
          />
        </PopoverContent>
      </Popover>
    );
  }

  // State A (Uncompiled Downhill WBS: EARS present, no change_capsule_id yet and not yet preflighted)
  if (readyCount > 0 && !preflight && local.uncompiledCount === readyCount) {
    return (
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={onOpenSheet}
        title="Compile change capsules from WBS & open pre-flight dispatch (Shift+D)"
      >
        <Rocket className="mr-1.5 size-3.5" aria-hidden="true" />
        Compile &amp; deploy ({readyCount})…
      </Button>
    );
  }

  // State B: Ready packages available with compiled capsules / preflight
  return (
    <Button
      type="button"
      size="sm"
      variant="primary"
      disabled={readyCount === 0}
      onClick={onOpenSheet}
      title="Compile wave plan & deploy agents (Shift+D)"
    >
      <Rocket className="mr-1.5 size-3.5" aria-hidden="true" />
      Deploy agents ({readyCount} ready)
    </Button>
  );
}
