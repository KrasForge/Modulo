import { useEffect, useMemo, useState } from 'react';
import {
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  FileText,
  Focus,
  LayoutGrid,
  Lock,
  Plus,
} from 'lucide-react';
import { cn } from '@/ui';
import { subTabOf, viewSectionLabel, type Lens, type ModeInfo } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import {
  ENCLAVE_PROFILES,
  type AltitudeId,
  type CustodyEnclave,
  type EnclaveProjectedView,
} from './workMissionsModel';

export interface WorkHubSidebarProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  altitude: AltitudeId;
  projected: EnclaveProjectedView;
  selectedMissionId: string | null;
  lens?: Lens;
  onSelectAltitude: (altitude: AltitudeId) => void;
  onSelectMission: (missionId: string) => void;
  onSelectTab: (viewId: string) => void;
  onRequestEnclaveSwitch: (target: CustodyEnclave) => void;
  onNewMission: () => void;
}

const ALTITUDE_NAV: ReadonlyArray<{
  id: AltitudeId;
  label: string;
  shortcut: string;
  icon: typeof LayoutGrid;
}> = [
  { id: 'flight_deck', label: 'Overview', shortcut: 'Alt+1', icon: LayoutGrid },
  { id: 'mission_dossier', label: 'Mission Dossier', shortcut: 'Alt+2', icon: FileText },
  { id: 'deep_work_focus', label: 'Focus', shortcut: 'Alt+3', icon: Focus },
];

/**
 * Standard `w-52` left sidebar for `Work & Missions` — visually identical to every other
 * Modulo hub (`Time & Tasks`, `Knowledge`, `Media`, `Life`), with clean primary views,
 * quiet Active Missions slots, and a collapsible Tools catalog.
 */
export function WorkHubSidebar({
  mode,
  tabs,
  activeTab,
  altitude,
  projected,
  selectedMissionId,
  lens = 'standard',
  onSelectAltitude,
  onSelectMission,
  onSelectTab,
  onRequestEnclaveSwitch,
  onNewMission,
}: WorkHubSidebarProps) {
  const ModeIcon = mode.icon ?? BriefcaseBusiness;
  const isOnPerspective = activeTab.id === 'flight-deck';

  // Group all workbenches/tools cleanly by section, excluding the primary 'flight-deck' view
  const toolSections = useMemo(() => {
    const groups = new Map<string, ViewContribution[]>();
    for (const tab of tabs) {
      if (tab.id === 'flight-deck') continue;
      const sub = subTabOf(tab);
      if (lens === 'off-hours' && sub?.id === 'runs') continue;
      const sec =
        viewSectionLabel(tab) ??
        (sub?.id === 'runs'
          ? 'Missions & Runs'
          : sub?.id === 'workspaces'
            ? 'Workspaces'
            : 'Tools');
      const list = groups.get(sec) ?? [];
      list.push(tab);
      groups.set(sec, list);
    }
    return [...groups.entries()];
  }, [tabs, lens]);

  const activeToolSection = useMemo(() => {
    if (isOnPerspective) return null;
    for (const [sec, items] of toolSections) {
      if (items.some((t) => t.id === activeTab.id)) return sec;
    }
    return null;
  }, [isOnPerspective, toolSections, activeTab.id]);

  const [toolsOpen, setToolsOpen] = useState(!isOnPerspective);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isOnPerspective) {
      setToolsOpen(true);
      if (activeToolSection) {
        setOpenSections((prev) =>
          prev[activeToolSection] ? prev : { ...prev, [activeToolSection]: true },
        );
      }
    }
  }, [isOnPerspective, activeToolSection]);

  const totalToolCount = useMemo(
    () => toolSections.reduce((sum, [, items]) => sum + items.length, 0),
    [toolSections],
  );

  return (
    <aside
      aria-label="Work & Missions navigation"
      data-testid="work-hub-sidebar"
      className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex"
    >
      {/* Standard h-12 Hub Header (matches Knowledge, Media, Life, Time & Tasks) */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-sm font-semibold text-foreground">
        <ModeIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{mode.label}</span>
      </div>

      <nav
        aria-label="Work & Missions views"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
      >
        {/* Primary Perspective Views */}
        <div className="flex flex-col gap-0.5">
          {ALTITUDE_NAV.map((item) => {
            const Icon = item.icon;
            const active = isOnPerspective && altitude === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                title={`${item.label} (${item.shortcut})`}
                data-testid={`altitude-btn-${item.id}`}
                onClick={() => {
                  if (!isOnPerspective) onSelectTab('flight-deck');
                  onSelectAltitude(item.id);
                }}
                className={cn(
                  'flex h-10 w-full shrink-0 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Quiet Active Missions List (respecting 2/2 WIP cap & enclave isolation) */}
        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Missions ({projected.activeWipCount}/{projected.maxConcurrentEpics})
            </span>
            <button
              type="button"
              onClick={onNewMission}
              title="Add mission"
              className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-col gap-0.5">
            {projected.wipSlots.map((slot) => {
              if (slot.kind === 'empty_slot') {
                return (
                  <button
                    key={slot.wip_slot}
                    type="button"
                    onClick={onNewMission}
                    className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-muted-foreground/75 transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span className="size-1.5 shrink-0 rounded-full border border-muted-foreground/50" />
                    <span className="truncate">Open slot {slot.wip_slot}</span>
                  </button>
                );
              }
              if (slot.kind === 'opaque_mission_slot') {
                return (
                  <button
                    key={slot.wip_slot}
                    type="button"
                    data-testid={`sidebar-opaque-slot-${slot.wip_slot}`}
                    onClick={() => onRequestEnclaveSwitch(slot.custody_tier)}
                    title={`Switch to ${ENCLAVE_PROFILES[slot.custody_tier].label}`}
                    className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Lock className="size-3 shrink-0 opacity-70" aria-hidden="true" />
                    <span className="truncate">
                      {friendlyEnclaveName(slot.custody_tier)}
                    </span>
                  </button>
                );
              }
              const { mission } = slot;
              const selected =
                isOnPerspective &&
                (selectedMissionId === mission.mission_id ||
                  (!selectedMissionId &&
                    projected.visibleActiveMissions[0]?.mission_id === mission.mission_id));
              return (
                <button
                  key={mission.mission_id}
                  type="button"
                  onClick={() => {
                    onSelectMission(mission.mission_id);
                    if (!isOnPerspective) onSelectTab('flight-deck');
                  }}
                  className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs transition-colors',
                    selected
                      ? 'bg-surface-2/80 font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      selected ? 'bg-primary' : 'bg-muted-foreground/50',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{mission.title}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible Workbenches & Tools (same clean tree as other Modulo hubs) */}
        {totalToolCount > 0 && (
          <div className="mt-3 border-t border-border pt-2.5">
            <button
              type="button"
              aria-expanded={toolsOpen}
              data-testid="cockpits-launcher-btn"
              onClick={() => setToolsOpen((v) => !v)}
              className="flex h-8 w-full items-center justify-between rounded-md px-2 text-left text-xxs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>Tools ({totalToolCount})</span>
              {toolsOpen ? (
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>

            {toolsOpen && (
              <div role="menu" aria-label="Work & Missions views" className="mt-1 flex flex-col gap-1">
                {toolSections.map(([section, items]) => {
                  const secExpanded =
                    section in openSections
                      ? openSections[section]
                      : section === activeToolSection || toolSections.length <= 2;
                  return (
                    <div key={section}>
                      <button
                        type="button"
                        aria-expanded={secExpanded}
                        onClick={() =>
                          setOpenSections((prev) => ({ ...prev, [section]: !secExpanded }))
                        }
                        className="flex h-7 w-full items-center justify-between rounded px-2 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      >
                        <span className="truncate">{section}</span>
                        {secExpanded ? (
                          <ChevronDown className="size-3 shrink-0 opacity-70" />
                        ) : (
                          <ChevronRight className="size-3 shrink-0 opacity-70" />
                        )}
                      </button>
                      {secExpanded && (
                        <div className="ml-2 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2">
                          {items.map((tab) => {
                            const TabIcon = tab.icon;
                            const active = activeTab.id === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                role="menuitem"
                                aria-current={active ? 'page' : undefined}
                                onClick={() => onSelectTab(tab.id)}
                                className={cn(
                                  'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                                  active
                                    ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                )}
                              >
                                <TabIcon className="size-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">{tab.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}

export function friendlyEnclaveName(enclave: CustodyEnclave): string {
  switch (enclave) {
    case 'internal_eng':
      return 'Engineering';
    case 'personal_vault':
      return 'Personal Vault';
    case 'engagement_airgap':
      return 'Client Audit';
    case 'pdk_nda_airgap':
      return 'Hardware NDA';
  }
}
