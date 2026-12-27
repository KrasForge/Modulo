import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Command,
  Cpu,
  FileSpreadsheet,
  Focus,
  Gauge,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import { Button, cn } from '@/ui';
import { subTabOf, viewSectionLabel, type Lens } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import type { HostStatus } from '../shell/hostStatus';
import {
  ENCLAVE_ORDER,
  ENCLAVE_PROFILES,
  type AltitudeId,
  type ClingoCycleVerdict,
  type CustodyEnclave,
  type OikosSliceState,
} from './workMissionsModel';

export interface PhysicsCustodyRibbonProps {
  activeEnclave: CustodyEnclave;
  altitude: AltitudeId;
  drilledCockpitTab?: ViewContribution | null;
  activeWipCount: number;
  maxConcurrentEpics: number;
  clingoVerdict: ClingoCycleVerdict;
  oikosSlice: OikosSliceState;
  hostStatus?: HostStatus | null;
  workTabs: ViewContribution[];
  lens?: Lens;
  pendingEnclaveTarget?: CustodyEnclave | null;
  onRequestEnclaveSwitch: (target: CustodyEnclave) => void;
  onConfirmEnclaveSwitch: (target: CustodyEnclave) => void;
  onCancelEnclaveSwitch: () => void;
  onSelectAltitude: (altitude: AltitudeId) => void;
  onBackToFlightDeck: () => void;
  onSelectCockpit: (viewId: string) => void;
  onRunPlanCycle: () => void;
  onOpenOmnibar?: () => void;
}

const ALTITUDE_BUTTONS: ReadonlyArray<{
  id: AltitudeId;
  label: string;
  shortKey: string;
  icon: typeof Gauge;
}> = [
  { id: 'flight_deck', label: 'Flight Deck', shortKey: 'Alt+1', icon: Gauge },
  { id: 'mission_dossier', label: 'Dossier', shortKey: 'Alt+2', icon: FileSpreadsheet },
  { id: 'deep_work_focus', label: 'Focus', shortKey: 'Alt+3', icon: Focus },
];

export function PhysicsCustodyRibbon({
  activeEnclave,
  altitude,
  drilledCockpitTab,
  activeWipCount,
  maxConcurrentEpics,
  clingoVerdict,
  oikosSlice,
  hostStatus,
  workTabs,
  lens = 'standard',
  pendingEnclaveTarget,
  onRequestEnclaveSwitch,
  onConfirmEnclaveSwitch,
  onCancelEnclaveSwitch,
  onSelectAltitude,
  onBackToFlightDeck,
  onSelectCockpit,
  onRunPlanCycle,
  onOpenOmnibar,
}: PhysicsCustodyRibbonProps) {
  const profile = ENCLAVE_PROFILES[activeEnclave];
  const [enclaveMenuOpen, setEnclaveMenuOpen] = useState(false);
  const [cockpitMenuOpen, setCockpitMenuOpen] = useState(false);
  const enclaveRef = useRef<HTMLDivElement>(null);
  const cockpitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!enclaveMenuOpen && !cockpitMenuOpen) return;
    const onDocDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && enclaveRef.current?.contains(target)) return;
      if (target && cockpitRef.current?.contains(target)) return;
      setEnclaveMenuOpen(false);
      setCockpitMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [enclaveMenuOpen, cockpitMenuOpen]);

  // Group available drill-in cockpits & workbenches cleanly by section (excluding 'flight-deck' itself)
  const groupedCockpits = useMemo(() => {
    const groups = new Map<string, ViewContribution[]>();
    for (const tab of workTabs) {
      if (tab.id === 'flight-deck') continue;
      const sub = subTabOf(tab);
      if (lens === 'off-hours' && sub?.id === 'runs') continue;
      const sec =
        viewSectionLabel(tab) ??
        (sub?.id === 'runs'
          ? 'Missions & Runs'
          : sub?.id === 'workspaces'
            ? 'Kit Workspaces & Contexts'
            : 'Workbenches');
      const list = groups.get(sec) ?? [];
      list.push(tab);
      groups.set(sec, list);
    }
    return [...groups.entries()];
  }, [workTabs, lens]);

  // Compute live memory reading if `/api/host` answered, otherwise use Oikos slice telemetry
  const memLabel = useMemo(() => {
    if (hostStatus && hostStatus.memoryTotalBytes > 0) {
      const usedGib =
        (hostStatus.memoryTotalBytes - hostStatus.memoryAvailableBytes) / 1024 ** 3;
      const totalGib = hostStatus.memoryTotalBytes / 1024 ** 3;
      return `${usedGib.toFixed(1)}/${totalGib.toFixed(1)} GiB`;
    }
    return `${oikosSlice.worktree_mem_gib.toFixed(1)}/${oikosSlice.worktree_mem_cap_gib.toFixed(1)} GiB`;
  }, [hostStatus, oikosSlice]);

  // Altitude 3 auto-minimizes the ribbon to a 4px enclave-color hairline (§2.1 / §2.4)
  if (!drilledCockpitTab && altitude === 'deep_work_focus') {
    return (
      <>
        <div
          data-testid="custody-focus-hairline"
          data-enclave={activeEnclave}
          title={`${profile.label} • ${profile.defaultTlp} (Deep-Work Focus)`}
          className={cn('h-1 w-full shrink-0 transition-colors', profile.hairlineClass)}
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
        className={cn(
          'flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-3 py-1 text-xs transition-colors',
          profile.ribbonBorderClass,
        )}
      >
        {/* Left cluster: Return pill (when drilled in) + Enclave/TLP selector + WIP & Clingo health */}
        <div className="flex flex-wrap items-center gap-2">
          {drilledCockpitTab && (
            <button
              type="button"
              onClick={onBackToFlightDeck}
              data-testid="back-to-flight-deck-btn"
              className="inline-flex h-6 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 font-medium text-foreground transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-3 text-primary" aria-hidden="true" />
              <span>Flight Deck</span>
            </button>
          )}

          {/* #187 core_ops.tlp_custody_firewall */}
          <div ref={enclaveRef} className="relative">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={enclaveMenuOpen}
              data-testid="enclave-tlp-selector"
              data-plugin-id="core_ops.tlp_custody_firewall"
              title="Switch custody enclave (Ctrl/Cmd+Shift+E)"
              onClick={() => setEnclaveMenuOpen((v) => !v)}
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded border px-2 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                profile.badgeClass,
              )}
            >
              <Lock className="size-3 shrink-0" aria-hidden="true" />
              <span>{profile.label}</span>
              <span aria-hidden="true">•</span>
              <span>{profile.defaultTlp}</span>
              <ChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
            </button>

            {enclaveMenuOpen && (
              <div
                role="listbox"
                aria-label="Custody enclaves"
                className="absolute left-0 top-7 z-50 w-64 rounded-md border border-border bg-popover p-1 shadow-lg"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Custody Zone (#187 RLS Firewall)
                </div>
                {ENCLAVE_ORDER.map((enc) => {
                  const item = ENCLAVE_PROFILES[enc];
                  const selected = enc === activeEnclave;
                  return (
                    <button
                      key={enc}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setEnclaveMenuOpen(false);
                        if (enc !== activeEnclave) onRequestEnclaveSwitch(enc);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-mono text-xs transition-colors',
                        selected ? 'bg-primary/10 font-semibold text-foreground' : 'hover:bg-muted',
                      )}
                    >
                      <span>{item.label}</span>
                      <span className={cn('rounded border px-1.5 py-0.5 text-[10px]', item.badgeClass)}>
                        {item.defaultTlp}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* #030 WIP Cap + #033 Clingo Schedule Health */}
          <span
            data-testid="wip-cap-pill"
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background/80 px-2 font-mono text-[11px] text-foreground"
          >
            <span>Missions:</span>
            <strong>
              {activeWipCount}/{maxConcurrentEpics} WIP
            </strong>
          </span>

          <button
            type="button"
            onClick={onRunPlanCycle}
            data-testid="clingo-schedule-pill"
            data-plugin-id="execution.clingo_cycle_planner"
            title="Run Clingo /plan-cycle solver check (p)"
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded border px-2 font-mono text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              clingoVerdict.status === 'OPTIMAL_SAT'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'animate-pulse border-amber-500/70 bg-amber-500/15 text-amber-700 dark:text-amber-300',
            )}
          >
            {clingoVerdict.status === 'OPTIMAL_SAT' ? (
              <>
                <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  Clingo: OPTIMAL_SAT (+{clingoVerdict.slackHours.toFixed(1)}h)
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  Clingo: UNSAT ({clingoVerdict.conflictCount} conflicts)
                </span>
              </>
            )}
          </button>
        </div>

        {/* Right cluster: #066 Oikos slice telemetry + Altitude switcher + Cockpits launcher + ⌘K */}
        <div className="flex flex-wrap items-center gap-2">
          {lens !== 'off-hours' && (
            <div
              data-testid="oikos-telemetry-pills"
              data-plugin-id="engineering.oikos_fleet_status"
              className="hidden items-center gap-1.5 font-mono text-[11px] text-muted-foreground xl:flex"
            >
              <span className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background/70 px-2">
                <Cpu className="size-3 text-muted-foreground" aria-hidden="true" />
                <span>
                  Worktrees {oikosSlice.active_worktrees}/{oikosSlice.max_worktrees} ({memLabel})
                </span>
              </span>
              <span
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-2',
                  oikosSlice.solver_lock_state === 'HELD'
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-border bg-background/70 text-muted-foreground',
                )}
              >
                <span>
                  Solver Lock:{' '}
                  {oikosSlice.solver_lock_state === 'HELD'
                    ? `HELD (${oikosSlice.solver_holder_label})`
                    : 'IDLE'}
                </span>
              </span>
            </div>
          )}

          {/* Three-Altitude Switcher (Alt+1 / Alt+2 / Alt+3) */}
          <div
            role="group"
            aria-label="Workspace altitudes"
            className="inline-flex h-6 items-center rounded border border-border bg-background/80 p-0.5"
          >
            {ALTITUDE_BUTTONS.map((btn) => {
              const Icon = btn.icon;
              const active = !drilledCockpitTab && altitude === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-pressed={active}
                  title={`${btn.label} (${btn.shortKey})`}
                  data-testid={`altitude-btn-${btn.id}`}
                  onClick={() => {
                    if (drilledCockpitTab) onBackToFlightDeck();
                    onSelectAltitude(btn.id);
                  }}
                  className={cn(
                    'inline-flex h-5 items-center gap-1 rounded-sm px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-primary/15 text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">{btn.label}</span>
                </button>
              );
            })}
          </div>

          {/* Drill-in Cockpits & Workbenches Launcher */}
          {groupedCockpits.length > 0 && (
            <div ref={cockpitRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={cockpitMenuOpen}
                data-testid="cockpits-launcher-btn"
                onClick={() => setCockpitMenuOpen((v) => !v)}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  drilledCockpitTab
                    ? 'border-primary/50 bg-primary/10 text-foreground'
                    : 'border-border bg-background/80 text-muted-foreground hover:text-foreground',
                )}
              >
                <Boxes className="size-3 shrink-0" aria-hidden="true" />
                <span className="max-w-32 truncate">
                  {drilledCockpitTab ? drilledCockpitTab.label : 'Cockpits & Tools'}
                </span>
                <ChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
              </button>

              {cockpitMenuOpen && (
                <div
                  role="menu"
                  aria-label="Work & Missions views"
                  className="absolute right-0 top-7 z-50 max-h-[70vh] w-72 overflow-y-auto rounded-md border border-border bg-popover p-1.5 shadow-lg"
                >
                  {drilledCockpitTab && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCockpitMenuOpen(false);
                        onBackToFlightDeck();
                      }}
                      className="mb-1 flex w-full items-center gap-2 rounded bg-primary/10 px-2 py-1.5 text-left text-xs font-medium text-foreground hover:bg-primary/20"
                    >
                      <ArrowLeft className="size-3.5 text-primary" aria-hidden="true" />
                      <span>Return to Flight Deck</span>
                    </button>
                  )}
                  {groupedCockpits.map(([section, items]) => (
                    <div key={section} className="py-1">
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {section}
                      </div>
                      {items.map((tab) => {
                        const TabIcon = tab.icon;
                        const active = drilledCockpitTab?.id === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setCockpitMenuOpen(false);
                              onSelectCockpit(tab.id);
                            }}
                            className={cn(
                              'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors',
                              active
                                ? 'bg-primary/10 font-medium text-foreground'
                                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                            )}
                          >
                            <TabIcon className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* #199 core_ops.command_palette_omnibar */}
          {onOpenOmnibar && (
            <button
              type="button"
              onClick={onOpenOmnibar}
              data-testid="ribbon-omnibar-btn"
              data-plugin-id="core_ops.command_palette_omnibar"
              title="Open scoped Command Palette (Ctrl/Cmd+K)"
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background/80 px-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Command className="size-3" aria-hidden="true" />
              <span>K</span>
            </button>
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
      <div className="w-full max-w-md space-y-3 rounded-lg border border-border bg-background p-4 shadow-xl">
        <div className="flex items-center gap-2">
          <ShieldAlert className="size-4 text-amber-500" aria-hidden="true" />
          <h2 id="enclave-switch-title" className="text-sm font-semibold">
            Switch Custody Enclave to {target.label}?
          </h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Switching from <code className="font-mono">{currentEnclave}</code> to{' '}
          <code className="font-mono">{target.label}</code> ({target.defaultTlp}) clears current
          inspector buffers and transient cross-enclave selection state under{' '}
          <code className="font-mono">ADR-0013</code> RLS isolation.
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
            Switch to {target.label}
          </Button>
        </div>
      </div>
    </div>
  );
}
