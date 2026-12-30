import { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Lock,
  Plus,
  Timer,
} from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from '@/ui';
import { SubscriptionPools } from '../../praxis/SubscriptionPools';
import type { Lens } from '../plugins/modes';
import type { HostStatus } from '../shell/hostStatus';
import {
  ENCLAVE_ORDER,
  ENCLAVE_PROFILES,
  type AltitudeId,
  type CanvasLensId,
  type ClingoCycleVerdict,
  type CustodyEnclave,
  type OikosSliceState,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';

export interface PhysicsCustodyRibbonProps {
  activeEnclave: CustodyEnclave;
  altitude: AltitudeId;
  lensTab?: CanvasLensId;
  activeWipCount: number;
  maxConcurrentEpics: number;
  clingoVerdict: ClingoCycleVerdict;
  oikosSlice: OikosSliceState;
  hostStatus?: HostStatus | null;
  lens?: Lens;
  pendingEnclaveTarget?: CustodyEnclave | null;
  onSelectLensTab?: (tab: CanvasLensId) => void;
  onRequestEnclaveSwitch: (target: CustodyEnclave) => void;
  onConfirmEnclaveSwitch: (target: CustodyEnclave) => void;
  onCancelEnclaveSwitch: () => void;
  onSelectAltitude: (altitude: AltitudeId) => void;
  onRunPlanCycle: () => void;
  onNewTask?: () => void;
}

const ENCLAVE_DOT: Record<CustodyEnclave, string> = {
  internal_eng: 'bg-warning',
  personal_vault: 'bg-destructive',
  engagement_airgap: 'bg-destructive',
  pdk_nda_airgap: 'bg-primary',
};

/**
 * Calm `h-12` workspace toolbar matching `PlannerView.tsx` — segmented view switcher on the left,
 * quiet utility pills (`Enclave`, `Schedule`, `System`, `Focus`, `+ Task`) on the right.
 * Collapses to a subtle `4px` enclave hairline in Deep-Work Focus (`Alt+3`).
 */
export function PhysicsCustodyRibbon({
  activeEnclave,
  altitude,
  lensTab = 'cycle',
  activeWipCount,
  maxConcurrentEpics,
  clingoVerdict,
  oikosSlice,
  hostStatus,
  lens = 'standard',
  pendingEnclaveTarget,
  onSelectLensTab,
  onRequestEnclaveSwitch,
  onConfirmEnclaveSwitch,
  onCancelEnclaveSwitch,
  onSelectAltitude,
  onRunPlanCycle,
  onNewTask,
}: PhysicsCustodyRibbonProps) {
  const profile = ENCLAVE_PROFILES[activeEnclave];

  const memLabel = useMemo(() => {
    if (hostStatus && hostStatus.memoryTotalBytes > 0) {
      const usedGib =
        (hostStatus.memoryTotalBytes - hostStatus.memoryAvailableBytes) / 1024 ** 3;
      const totalGib = hostStatus.memoryTotalBytes / 1024 ** 3;
      return `${usedGib.toFixed(1)} / ${totalGib.toFixed(1)} GiB`;
    }
    return `${oikosSlice.worktree_mem_gib.toFixed(1)} / ${oikosSlice.worktree_mem_cap_gib.toFixed(1)} GiB`;
  }, [hostStatus, oikosSlice]);

  // Deep-Work Focus auto-minimizes to a subtle 4px enclave hairline (§2.1 / §2.4)
  if (altitude === 'deep_work_focus') {
    return (
      <>
        <div
          data-testid="custody-focus-hairline"
          data-enclave={activeEnclave}
          title={`${friendlyEnclaveName(activeEnclave)} (${profile.defaultTlp})`}
          className={cn('h-1 w-full shrink-0 transition-colors', ENCLAVE_DOT[activeEnclave])}
        />
        {pendingEnclaveTarget && (
          <EnclaveSwitchConfirmModal
            currentEnclave={activeEnclave}
            targetEnclave={pendingEnclaveTarget}
            onConfirm={() => onConfirmEnclaveSwitch(pendingEnclaveTarget)}
            onCancel={onCancelEnclaveSwitch}
          />
        )}
      </>
    );
  }

  return (
    <>
      <header
        data-testid="physics-custody-ribbon"
        data-enclave={activeEnclave}
        data-tlp={profile.defaultTlp}
        className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4"
      >
        {/* Left: Segmented View Switcher (identical to PlannerView's Day / Week / Month / Year) */}
        {altitude === 'flight_deck' && onSelectLensTab ? (
          <div
            role="tablist"
            aria-label="Execution views"
            className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
          >
            {(
              [
                { id: 'cycle', label: 'Today' },
                { id: 'dag', label: 'Dependencies' },
                { id: 'board', label: 'Board' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={lensTab === tab.id}
                data-testid={`canvas-lens-${tab.id}`}
                onClick={() => onSelectLensTab(tab.id)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                  lensTab === tab.id
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-semibold text-foreground">Mission Dossier</span>
        )}

        {/* Right: Quiet Modulo Utility Controls (matching PlannerView) */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {/* Schedule Health Pill (#033 Clingo — plain language) */}
          <button
            type="button"
            onClick={onRunPlanCycle}
            data-testid="clingo-schedule-pill"
            data-plugin-id="execution.clingo_cycle_planner"
            title="Check weekly schedule balance (p)"
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors',
              clingoVerdict.status === 'OPTIMAL_SAT'
                ? 'border-border/80 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground'
                : 'border-warning/50 bg-warning/10 text-warning',
            )}
          >
            {clingoVerdict.status === 'OPTIMAL_SAT' ? (
              <>
                <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                <span className="hidden sm:inline">
                  Schedule balanced (+{clingoVerdict.slackHours.toFixed(1)}h)
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                <span>
                  Schedule overloaded ({clingoVerdict.conflictCount})
                </span>
              </>
            )}
          </button>

          {/* Enclave Switcher Popover (#187 — clean neutral pill + small dot) */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                data-testid="enclave-tlp-selector"
                data-plugin-id="core_ops.tlp_custody_firewall"
                title="Switch workspace enclave (Ctrl/Cmd+Shift+E)"
                className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface"
              >
                <span
                  className={cn('size-2 shrink-0 rounded-full', ENCLAVE_DOT[activeEnclave])}
                  aria-hidden="true"
                />
                <span>{friendlyEnclaveName(activeEnclave)}</span>
                <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-60 rounded-xl border-border/80 p-1.5 shadow-lg">
              <div className="px-2 py-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Workspace Enclave
              </div>
              {ENCLAVE_ORDER.map((enc) => {
                const p = ENCLAVE_PROFILES[enc];
                const selected = enc === activeEnclave;
                return (
                  <button
                    key={enc}
                    type="button"
                    onClick={() => {
                      if (enc !== activeEnclave) onRequestEnclaveSwitch(enc);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                      selected ? 'bg-primary/10 font-medium text-foreground' : 'hover:bg-surface-2',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className={cn('size-2 rounded-full', ENCLAVE_DOT[enc])} />
                      <span>{friendlyEnclaveName(enc)}</span>
                    </span>
                    <span className="font-mono text-xxs text-muted-foreground">
                      {p.defaultTlp.replace('TLP:', '')}
                    </span>
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>

          {/* Quiet System Telemetry Popover (#066 Oikos — tucked cleanly out of sight until clicked) */}
          {lens !== 'off-hours' && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  data-testid="oikos-telemetry-pills"
                  data-plugin-id="engineering.oikos_fleet_status"
                  title="System & runner status"
                  className="hidden h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface lg:inline-flex"
                >
                  <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="tabular-nums text-muted-foreground">
                    {oikosSlice.active_worktrees}/{oikosSlice.max_worktrees}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 rounded-xl border-border/80 p-3 text-xs shadow-lg">
                <div className="mb-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  System Status
                </div>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Active Missions</dt>
                    <dd className="font-medium tabular-nums">
                      {activeWipCount} / {maxConcurrentEpics} WIP
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Runner Worktrees</dt>
                    <dd className="font-medium tabular-nums">
                      {oikosSlice.active_worktrees} / {oikosSlice.max_worktrees}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Memory</dt>
                    <dd className="font-medium tabular-nums">{memLabel}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Solver Lock</dt>
                    <dd className="font-medium">
                      {oikosSlice.solver_lock_state === 'HELD'
                        ? `Busy (${oikosSlice.solver_holder_label})`
                        : 'Idle'}
                    </dd>
                  </div>
                </dl>
                <SubscriptionPools />
              </PopoverContent>
            </Popover>
          )}

          {/* Focus Button (identical to PlannerView's Focus button) */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onSelectAltitude('deep_work_focus')}
            className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface"
          >
            <Timer className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Focus</span>
          </Button>

          {altitude === 'flight_deck' && onNewTask && (
            <Button
              size="sm"
              data-testid="add-human-task-btn"
              onClick={onNewTask}
              className="h-8 gap-1 rounded-lg px-2.5 text-xs"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>New task</span>
            </Button>
          )}
        </div>
      </header>

      {pendingEnclaveTarget && (
        <EnclaveSwitchConfirmModal
          currentEnclave={activeEnclave}
          targetEnclave={pendingEnclaveTarget}
          onConfirm={() => onConfirmEnclaveSwitch(pendingEnclaveTarget)}
          onCancel={onCancelEnclaveSwitch}
        />
      )}
    </>
  );
}

function EnclaveSwitchConfirmModal({
  currentEnclave,
  targetEnclave,
  onConfirm,
  onCancel,
}: {
  currentEnclave: CustodyEnclave;
  targetEnclave: CustodyEnclave;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const target = ENCLAVE_PROFILES[targetEnclave];
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="enclave-switch-title"
      data-testid="enclave-switch-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-background p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <h2 id="enclave-switch-title" className="text-sm font-semibold">
            Switch to {friendlyEnclaveName(targetEnclave)}?
          </h2>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Switching from <strong>{friendlyEnclaveName(currentEnclave)}</strong> to{' '}
          <strong>{friendlyEnclaveName(targetEnclave)}</strong> ({target.defaultTlp}) clears your
          current view selection to keep workspace enclaves isolated.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            data-testid="confirm-enclave-switch-btn"
            onClick={onConfirm}
          >
            Switch workspace
          </Button>
        </div>
      </div>
    </div>
  );
}
