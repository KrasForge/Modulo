import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown, ChevronRight, FolderOpen, Pin, PinOff, Plus, Rocket, Workflow,
} from 'lucide-react';
import { cn } from '@/ui';
import { usePlugins } from './pluginsContext';
import { CONTRIBUTIONS } from './generated/contributions';
import { subTabOf, viewSectionLabel, type Lens, type ModeInfo } from './modes';
import type { ViewContribution } from './types';
import type { ContextActions } from '../contexts/useFocusContexts';

const LOCAL_PINS_KEY = 'modulo.work.pinned.v1';

function readLocalPins(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_PINS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeLocalPins(ids: string[]) {
  try {
    localStorage.setItem(LOCAL_PINS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

/** Resolve the deduplicated views in `allTabs` that belong to a workspace kit's declared plugins. */
function kitViewsFor(kitPlugins: readonly string[], allTabs: readonly ViewContribution[]): ViewContribution[] {
  const wantedViewIds = new Set<string>(kitPlugins);
  for (const pluginId of kitPlugins) {
    const contrib = CONTRIBUTIONS[pluginId];
    for (const v of contrib?.views ?? []) {
      if (typeof v.id === 'string') wantedViewIds.add(v.id);
    }
  }
  return allTabs.filter((tab) => {
    if (wantedViewIds.has(tab.id)) return true;
    return tab.groupMembers?.some((member) => wantedViewIds.has(member.id)) ?? false;
  });
}

export function WorkSidebar({
  mode,
  tabs: allTabs,
  activeTab,
  contexts,
  lens = 'standard',
  onSelectTab,
  allViews,
}: {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  contexts?: ContextActions;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
  allViews?: ViewContribution[];
}) {
  const { preferences } = usePlugins();
  const ModeIcon = mode.icon;

  // Partition tabs into Core (Workspaces/Projects/Contexts), Missions & Runs, and Domain Workbenches.
  const coreTabs = useMemo(
    () => allTabs.filter((tab) => subTabOf(tab)?.id === 'workspaces'),
    [allTabs],
  );
  const runsTabs = useMemo(
    () => allTabs.filter((tab) => subTabOf(tab)?.id === 'runs'),
    [allTabs],
  );
  const workbenchTabs = useMemo(
    () => allTabs.filter((tab) => subTabOf(tab)?.id === 'workbenches'),
    [allTabs],
  );

  // Synced + localStorage-backed Pinned tool IDs.
  const prefPins = preferences?.get('work.pinned')?.value;
  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    Array.isArray(prefPins) ? prefPins.filter((x): x is string => typeof x === 'string') : readLocalPins(),
  );
  useEffect(() => {
    if (Array.isArray(prefPins)) {
      const clean = prefPins.filter((x): x is string => typeof x === 'string');
      setPinnedIds(clean);
      writeLocalPins(clean);
    }
  }, [prefPins]);

  const togglePin = (id: string) => {
    const next = pinnedIds.includes(id) ? pinnedIds.filter((x) => x !== id) : [...pinnedIds, id];
    setPinnedIds(next);
    writeLocalPins(next);
    if (preferences && preferences.status !== 'closed') {
      void preferences.set('work.pinned', next, 'modulo.workspace.work-pins', 1).catch(() => {});
    }
  };

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const pinnedTabs = useMemo(
    () => workbenchTabs.filter((tab) => pinnedSet.has(tab.id)),
    [workbenchTabs, pinnedSet],
  );
  const moreTabs = useMemo(
    () => workbenchTabs.filter((tab) => !pinnedSet.has(tab.id)),
    [workbenchTabs, pinnedSet],
  );

  // Collapsible states
  const activeInRuns = runsTabs.some((tab) => tab.id === activeTab.id);
  const [runsOpen, setRunsOpen] = useState<boolean>(activeInRuns);
  useEffect(() => {
    if (activeInRuns) setRunsOpen(true);
  }, [activeInRuns]);

  const activeInMore = moreTabs.some((tab) => tab.id === activeTab.id);
  const [moreOpen, setMoreOpen] = useState<boolean>(activeInMore);
  useEffect(() => {
    if (activeInMore) setMoreOpen(true);
  }, [activeInMore]);

  // Kit-backed workspaces from focus contexts
  const kitWorkspaces = useMemo(() => {
    const list = contexts?.state.contexts ?? [];
    return list.filter((one) => one.workspace && (lens === 'standard' || one.workspace.kit.workspace_kind !== 'engineering'));
  }, [contexts?.state.contexts, lens]);

  const activeSlot = contexts?.state.active ?? null;
  const [openWorkspaces, setOpenWorkspaces] = useState<Record<number, boolean>>({});
  useEffect(() => {
    if (activeSlot != null) {
      setOpenWorkspaces((prev) => (prev[activeSlot] ? prev : { ...prev, [activeSlot]: true }));
    }
  }, [activeSlot]);

  const isWorkspaceExpanded = (slot: number) =>
    slot in openWorkspaces ? openWorkspaces[slot] : slot === activeSlot || kitWorkspaces.length === 1;

  const contextCount = contexts?.state.contexts.length ?? 0;

  return (
    <aside className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4 text-sm font-semibold">
        <div className="flex min-w-0 items-center gap-2">
          <ModeIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{mode.label}</span>
        </div>
        <button
          type="button"
          onClick={() => onSelectTab('workspaces')}
          title="New workspace from a kit"
          aria-label="New workspace"
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <nav
        role="tablist"
        aria-label={`${mode.label} views`}
        aria-orientation="vertical"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
      >
        {/* 1. Core Top Items */}
        {coreTabs.map((tab) => {
          const Icon = tab.icon;
          const active = tab.id === activeTab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(tab.id)}
              className={cn(
                'flex h-9 w-full shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{tab.label}</span>
              {tab.id === 'contexts' && contextCount > 0 && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xxs text-muted-foreground">
                  {contextCount}
                </span>
              )}
            </button>
          );
        })}

        {/* Collapsible Missions & Runs */}
        {runsTabs.length > 0 && (
          <div className="mt-0.5">
            <button
              type="button"
              aria-expanded={runsOpen}
              onClick={() => setRunsOpen((open) => !open)}
              className={cn(
                'flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                activeInRuns && !runsOpen
                  ? 'bg-primary/10 font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Workflow className={cn('size-4 shrink-0', activeInRuns && 'text-primary')} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Missions & Runs</span>
              {runsOpen ? (
                <ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
              )}
            </button>
            {runsOpen && (
              <div className="ml-3.5 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2">
                {runsTabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = tab.id === activeTab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onSelectTab(tab.id)}
                      className={cn(
                        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active
                          ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. Your Workspaces Tree (Pillar A) */}
        <div className="mt-3 border-t border-border pt-2.5">
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Your Workspaces
            </span>
            <button
              type="button"
              onClick={() => onSelectTab('workspaces')}
              aria-label="Create workspace"
              title="Create workspace from a kit"
              className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3" aria-hidden="true" />
            </button>
          </div>

          {kitWorkspaces.length === 0 ? (
            <button
              type="button"
              onClick={() => onSelectTab('workspaces')}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Create from kit…</span>
            </button>
          ) : (
            <div className="flex flex-col gap-0.5">
              {kitWorkspaces.map((ws) => {
                const expanded = isWorkspaceExpanded(ws.slot);
                const isActiveWs = ws.slot === activeSlot && !ws.parked;
                const { kit } = ws.workspace!;
                const tools = kitViewsFor(kit.plugins, allViews ?? allTabs);
                return (
                  <div key={ws.slot}>
                    <div className="group flex h-8 items-center rounded-md px-1 hover:bg-muted">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`Toggle ${ws.name}`}
                        onClick={() =>
                          setOpenWorkspaces((prev) => ({ ...prev, [ws.slot]: !expanded }))
                        }
                        className="rounded p-1 text-muted-foreground hover:text-foreground"
                      >
                        {expanded ? (
                          <ChevronDown className="size-3" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="size-3" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => contexts?.resume(ws.slot)}
                        className={cn(
                          'flex min-w-0 flex-1 items-center gap-1.5 px-1 py-1 text-left text-xs transition-colors',
                          isActiveWs ? 'font-semibold text-foreground' : 'text-muted-foreground group-hover:text-foreground',
                        )}
                      >
                        <span className="truncate">{ws.name}</span>
                        {isActiveWs && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />}
                      </button>
                    </div>
                    {expanded && (
                      <div className="ml-3.5 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2">
                        {tools.map((tool) => {
                          const ToolIcon = tool.icon;
                          const active = tool.id === activeTab.id;
                          return (
                            <button
                              key={tool.id}
                              type="button"
                              onClick={() => onSelectTab(tool.id)}
                              className={cn(
                                'flex h-7 w-full items-center gap-2 rounded px-2 text-left text-xs transition-colors',
                                active
                                  ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                              )}
                            >
                              <ToolIcon className="size-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{tool.label}</span>
                            </button>
                          );
                        })}
                        {lens === 'standard' &&
                          kit.missions.map((mission) => (
                            <button
                              key={mission}
                              type="button"
                              onClick={() => onSelectTab(`missions?mission=${encodeURIComponent(mission)}`)}
                              className="flex h-7 w-full items-center gap-2 rounded px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                              <Rocket className="size-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{mission}</span>
                            </button>
                          ))}
                        <button
                          type="button"
                          onClick={() => onSelectTab('workspaces')}
                          className="flex h-7 w-full items-center gap-2 rounded px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">Folders ({kit.folders.length})</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Pinned Workbenches (Pillar B) */}
        {pinnedTabs.length > 0 && (
          <div className="mt-3 border-t border-border pt-2.5">
            <div className="px-2 pb-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Pinned
            </div>
            <div className="flex flex-col gap-0.5">
              {pinnedTabs.map((tab) => {
                const Icon = tab.icon;
                const active = tab.id === activeTab.id;
                return (
                  <div
                    key={tab.id}
                    className={cn(
                      'group flex h-8 w-full items-center rounded-md pr-1 transition-colors',
                      active ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onSelectTab(tab.id)}
                      className={cn(
                        'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 pr-1 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active && 'font-medium [&>svg]:text-primary',
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Unpin ${tab.label}`}
                      title={`Unpin ${tab.label}`}
                      onClick={() => togglePin(tab.id)}
                      className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <PinOff className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 4. Collapsed More Tools Drawer (Pillar B) */}
        {moreTabs.length > 0 && (
          <div className="mt-auto border-t border-border pt-2">
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xxs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">More tools ({moreTabs.length})</span>
              {moreOpen ? (
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>

            {moreOpen && (
              <div className="mt-1 flex flex-col gap-0.5 pb-1">
                {moreTabs.map((tab, index) => {
                  const Icon = tab.icon;
                  const active = tab.id === activeTab.id;
                  const section = viewSectionLabel(tab);
                  const prevSection = index > 0 ? viewSectionLabel(moreTabs[index - 1]!) : undefined;
                  const startsSection = Boolean(section && section !== prevSection);
                  return (
                    <Fragment key={tab.id}>
                      {startsSection && (
                        <div className={cn('px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80', index === 0 && 'pt-1')}>
                          {section}
                        </div>
                      )}
                      <div
                        className={cn(
                          'group flex h-8 w-full items-center rounded-md pr-1 transition-colors',
                          active ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => onSelectTab(tab.id)}
                          className={cn(
                            'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 pr-1 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            active && 'font-medium [&>svg]:text-primary',
                          )}
                        >
                          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{tab.label}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Pin ${tab.label}`}
                          title={`Pin ${tab.label} to sidebar`}
                          onClick={() => togglePin(tab.id)}
                          className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Pin className="size-3" aria-hidden="true" />
                        </button>
                      </div>
                    </Fragment>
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
