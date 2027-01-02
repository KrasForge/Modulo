// Hub container for a workspace mode (#369): a secondary sidebar beside the
// content area, one item per view contributed to the mode. The active item id
// is the route's view id, so `/app/:view` URLs keep working unchanged.
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Home } from 'lucide-react';
import { usePlugins } from './pluginsContext';
import { cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui';
import { PluginErrorBoundary } from './PluginErrorBoundary';
import { HubTopBarContext } from './hubChrome';
import { SUB_TABS, subTabOf, viewSectionLabel, type Lens, type ModeInfo } from './modes';
import { WorkProjectHub } from '../workHub/WorkProjectHub';
import { InboxCommandPerspective } from '../inboxHub/InboxCommandPerspective';
import type { HostStatus } from '../shell/hostStatus';
import { STAGE_GUIDES, stageGuideText } from './stageGuides';
import { IncomingButton } from '../FlowControls';
import { StageRhythmButton } from './StageRhythmButton';
import { FlowCaptureProcessor } from '../FlowCaptureProcessor';
import { AwarenessAutoFlag } from '../AwarenessAutoFlag';
import { DecisionReviewDue } from '../DecisionReviewDue';
import { MetronAge } from '../ledger/MetronAge';
import { CitationWatch } from '../CitationWatch';
import { IntakeSessionPill } from '../../knowledge/IntakeSessionPill';
import { isStage } from '../knowledgeFlow';
import { HubViewPicker } from '../mobile/HubViewPicker';
import { usePhoneScreen } from '../mobile/phoneScreen';
import type { ViewContribution, WorkspaceViewProps } from './types';

/** More views than this in a sub-tab, and only the section on screen lists its views. */
const FOLD_ABOVE = 12;
/** Where each sub-tab was left, until the page is closed. */
const lastOfSubTab = new Map<string, string>();

/** The user's own records that belong to a workbench, behind one button. */
function GroupRecords({ views, active, onOpen }: { views: readonly ViewContribution[]; active?: string; onOpen: (id: string) => void }) {
  const open = views.find((view) => view.id === active);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn('flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        open ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground')}>
        {open?.label ?? 'My records'}
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {views.map((view) => <DropdownMenuItem key={view.id} onSelect={() => onOpen(view.id)}><view.icon className="mr-2 size-3.5" aria-hidden="true" />{view.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function HubView({
  mode,
  tabs: allTabs,
  activeTab,
  viewProps,
  onSelectTab,
  lens,
  children,
}: {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  onSelectTab: (viewId: string) => void;
  lens?: Lens;
  hostStatus?: HostStatus | null;
  /** Content of a view that the shell renders itself. */
  children?: ReactNode;
}) {
  const { preferences, isEnabled } = usePlugins();
  const [syncError, setSyncError] = useState<string>();
  const knowledgeHomeAvailable = mode.id === 'knowledge' && (typeof isEnabled === 'function' ? isEnabled('knowledge-flow') : true);
  const onKnowledgeHome = knowledgeHomeAvailable && activeTab.id === 'knowledge-flow';
  // A view showing a full-screen detail owns the phone screen: the strip of
  // sibling views is about somewhere else, and it was costing a bar's height
  // above the note you had opened.
  const immersive = usePhoneScreen();
  const tabPrefKey = mode.id === 'work' ? 'tab.work.v2' : `tab.${mode.id}`;
  // Remember the tab in the current account's settings namespace.
  useEffect(() => {
    let disposed = false;
    if (preferences && preferences.status !== 'closed' && preferences.get(tabPrefKey)?.value !== activeTab.id) {
      void preferences.set(tabPrefKey, activeTab.id, 'modulo.workspace.hub-tab', 1)
        .catch(reason => { if (!disposed) setSyncError(String(reason)); });
    }
    return () => { disposed = true; };
  }, [tabPrefKey, activeTab.id, preferences]);

  const ActiveComponent = activeTab.component;
  const activeSubTab = subTabOf(activeTab);
  const subTabs = (SUB_TABS[mode.id] ?? []).map((one) => ({ ...one, views: allTabs.filter((tab) => subTabOf(tab)?.id === one.id) })).filter((one) => one.views.length > 0);
  const tabs = activeSubTab ? allTabs.filter((tab) => subTabOf(tab)?.id === activeSubTab.id) : allTabs;
  const folds = tabs.length > FOLD_ABOVE;
  const openSection = viewSectionLabel(activeTab);
  const scopeKey = `${mode.id}/${activeSubTab?.id ?? ''}`;
  const [sectionOpen, setSectionOpen] = useState<Record<string, boolean>>({});
  const sectionKey = (name: string) => `${scopeKey}/${name}`;
  const isSectionOpen = (name: string) => {
    const key = sectionKey(name);
    if (key in sectionOpen) return sectionOpen[key];
    return !folds || name === openSection;
  };
  const toggleSection = (name: string) => {
    const key = sectionKey(name);
    setSectionOpen((prev) => ({ ...prev, [key]: !(key in prev ? prev[key] : (!folds || name === openSection)) }));
  };
  // Ensure the active tab's section is visible without collapsing other sections the user opened.
  useEffect(() => {
    if (!openSection) return;
    const key = `${scopeKey}/${openSection}`;
    setSectionOpen((prev) => (prev[key] === true ? prev : { ...prev, [key]: true }));
  }, [scopeKey, openSection]);
  if (activeSubTab && allTabs.some((tab) => tab.id === activeTab.id)) {
    lastOfSubTab.set(`${mode.id}/${activeSubTab.id}`, activeTab.id);
  }
  const openSubTab = (id: string, views: ViewContribution[]) => {
    const last = lastOfSubTab.get(`${mode.id}/${id}`);
    onSelectTab((views.find((tab) => tab.id === last) ?? views[0]).id);
  };
  const stage = mode.id === 'knowledge' ? viewSectionLabel(activeTab) : undefined;
  const ModeIcon = mode.icon;
  const ActiveTabIcon = activeTab.icon;
  const groupMembers =
    activeTab.groupMembers && activeTab.groupMembers.length >= 2
      ? activeTab.groupMembers
      : undefined;
  const groupRecords = activeTab.groupRecords ?? [];
  const activeGroupMember = groupMembers ? ([...groupMembers, ...groupRecords].find((member) => member.id === viewProps.currentView) ?? groupMembers[0]) : undefined;
  const showIntakeControls = mode.id === 'knowledge' && activeSubTab?.id === 'intake';
  const showUnifiedTopBar = Boolean(groupMembers || showIntakeControls);
  const sectionCounts = new Map<string, number>();
  const sectionDashboards = new Map<string, ViewContribution>();
  for (const tab of tabs) {
    const section = viewSectionLabel(tab);
    if (!section) continue;
    sectionCounts.set(section, (sectionCounts.get(section) ?? 0) + 1);
    if (tab.label === 'Dashboard') sectionDashboards.set(section, tab);
  }
  // Once a hub shows any section heading, show every heading: a single-tab section without one
  // would visually fall under the previous section (e.g. Video games under "Listened").
  // When a hub/sub-tab has only one section, skip the redundant heading above a flat list.
  const anyHeading = (mode.id === 'knowledge' && sectionCounts.size > 1) || sectionDashboards.size > 0 || (sectionCounts.size > 1 && [...sectionCounts.values()].some((count) => count > 1));

  if (mode.id === 'inbox') {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {syncError && <span role="alert">{syncError}</span>}
        <InboxCommandPerspective
          mode={mode}
          tabs={allTabs}
          activeTab={activeTab}
          viewProps={viewProps}
          lens={lens}
          onSelectTab={onSelectTab}
        />
      </div>
    );
  }

  if (mode.id === 'work') {
    const drilledContent = activeTab.id !== 'flight-deck' ? (
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {showUnifiedTopBar && (
          <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/20 px-4 py-1">
            {groupMembers ? (
              <nav aria-label={activeTab.label} className="flex min-w-0 items-center gap-1 overflow-x-auto">
                {groupMembers.map((member) => {
                  const MemberIcon = member.icon;
                  const current = member.id === activeGroupMember?.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      aria-current={current ? 'page' : undefined}
                      onClick={() => onSelectTab(member.id)}
                      className={cn(
                        'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors',
                        current ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                      )}
                    >
                      <MemberIcon className={cn('size-3.5', current && 'text-primary')} aria-hidden="true" />
                      {member.label}
                    </button>
                  );
                })}
                {groupRecords.length > 0 && <GroupRecords views={groupRecords} active={activeGroupMember?.id} onOpen={onSelectTab} />}
              </nav>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
                <ActiveTabIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{activeTab.label}</span>
              </div>
            )}
          </div>
        )}
        <HubTopBarContext.Provider value={showUnifiedTopBar}>
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <PluginErrorBoundary name={activeTab.label}>
              {children ?? <ActiveComponent {...viewProps} />}
            </PluginErrorBoundary>
          </div>
        </HubTopBarContext.Provider>
      </div>
    ) : null;

    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {syncError && <span role="alert">{syncError}</span>}
        <WorkProjectHub
          mode={mode}
          tabs={allTabs}
          activeTab={activeTab}
          viewProps={viewProps}
          lens={lens}
          onSelectTab={onSelectTab}
          drilledContent={drilledContent}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col sm:flex-row">
      {syncError && <span role="alert">{syncError}</span>}
      {!immersive && <HubViewPicker mode={mode} tabs={allTabs} activeTab={activeTab} onSelectTab={onSelectTab} />}
      <aside className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex">
        {knowledgeHomeAvailable ? (
          <button
            type="button"
            onClick={() => onSelectTab('knowledge-flow')}
            aria-current={onKnowledgeHome ? 'page' : undefined}
            title="Open Knowledge Home"
            className={cn(
              'flex h-12 w-full shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              onKnowledgeHome
                ? 'bg-primary/10 text-foreground'
                : 'text-foreground hover:bg-muted/80',
            )}
          >
            <ModeIcon className={cn('size-3.5 shrink-0', onKnowledgeHome && 'text-primary')} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{mode.label}</span>
            <Home className={cn('size-3.5 shrink-0 transition-opacity', onKnowledgeHome ? 'text-primary opacity-100' : 'text-muted-foreground opacity-55')} aria-hidden="true" />
          </button>
        ) : (
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-sm font-semibold">
            <ModeIcon className="size-3.5" aria-hidden="true" />
            {mode.label}
          </div>
        )}
        {subTabs.length > 1 && <nav aria-label={`Parts of ${mode.label}`} className={cn('flex shrink-0 flex-col gap-2 p-2', tabs.length > 1 && 'border-b border-border')}>
          {subTabs.map((one) => {
            const isCurrentSubTab = !onKnowledgeHome && one.id === activeSubTab?.id;
            return (
              <button
                key={one.id}
                type="button"
                aria-current={isCurrentSubTab ? 'page' : undefined}
                onClick={() => openSubTab(one.id, one.views)}
                className={cn(
                  'flex min-h-12 w-full items-center rounded-md px-3 text-left text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isCurrentSubTab ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {one.label}
              </button>
            );
          })}
        </nav>}
        {(subTabs.length <= 1 || tabs.length > 1) && <nav
          role="tablist"
          aria-label={`${mode.label} views`}
          aria-orientation="vertical"
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2"
        >
          {tabs.map((tab, index) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab.id;
            const section = viewSectionLabel(tab);
            const previous = tabs[index - 1];
            const previousSection = previous ? viewSectionLabel(previous) : undefined;
            const dashboard = section ? sectionDashboards.get(section) : undefined;
            const DashboardIcon = dashboard?.icon;
            const startsSection = Boolean(section && section !== previousSection);
            const showSection = Boolean(section && anyHeading);
            const expanded = !section || !showSection || isSectionOpen(section);
            if (!expanded) {
              return startsSection && section ? (
                <button
                  key={tab.id}
                  type="button"
                  aria-expanded={false}
                  title={mode.id === 'knowledge' && STAGE_GUIDES[section] ? stageGuideText(STAGE_GUIDES[section]) : undefined}
                  onClick={() => toggleSection(section)}
                  className={cn(
                    'flex min-h-10 w-full shrink-0 items-center justify-between gap-2 px-2 text-left text-xxs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    index > 0 && 'mt-1 border-t border-border pt-2',
                  )}
                >
                  <span className="truncate">{section}</span>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                </button>
              ) : null;
            }
            const startsSubsection = Boolean(tab.subsection && (startsSection || tab.subsection !== previous?.subsection));
            return (
              <Fragment key={tab.id}>
                {startsSection && showSection && (dashboard ? (
                  <button
                    type="button"
                    onClick={() => onSelectTab(dashboard.id)}
                    aria-current={dashboard.id === activeTab.id ? 'page' : undefined}
                    className={cn(
                      'flex w-full items-center gap-2 px-2 pb-1 pt-2 text-left text-xxs font-semibold uppercase tracking-wider transition-colors',
                      index > 0 && 'mt-2 border-t border-border pt-3',
                      dashboard.id === activeTab.id ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {DashboardIcon && <DashboardIcon className="size-3.5" aria-hidden="true" />}
                    <span className="truncate">{section}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-expanded={true}
                    onClick={() => toggleSection(section!)}
                    title={mode.id === 'knowledge' && section && STAGE_GUIDES[section] ? stageGuideText(STAGE_GUIDES[section]) : undefined}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 px-2 pb-1 pt-2 text-left text-xxs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      index > 0 && 'mt-2 border-t border-border pt-3',
                    )}
                  >
                    <span className="truncate">{section}</span>
                    <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                  </button>
                ))}
                {startsSubsection && (
                  <span className="ml-2 border-l border-border pb-0.5 pl-3 pt-2 text-xxs font-medium text-muted-foreground">
                    {tab.subsection}
                  </span>
                )}
                {tab.label !== 'Dashboard' && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    className={cn(
                      'flex h-12 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors',
                      // Subsection tabs hang off a guide line under their subheading.
                      tab.subsection && 'ml-2 w-[calc(100%-0.5rem)] rounded-l-none border-l border-border pl-3',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                )}
              </Fragment>
            );
          })}
        </nav>}
      </aside>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {mode.id === 'knowledge' && (
          <>
            <FlowCaptureProcessor /><AwarenessAutoFlag /><DecisionReviewDue /><CitationWatch />
          </>
        )}
        {showUnifiedTopBar && (
          <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/20 px-4 py-1.5">
            {groupMembers ? (
              <nav aria-label={activeTab.label} className="flex min-w-0 items-center gap-1 overflow-x-auto">
                {groupMembers.map((member) => {
                  const MemberIcon = member.icon;
                  const current = member.id === activeGroupMember?.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      aria-current={current ? 'page' : undefined}
                      onClick={() => onSelectTab(member.id)}
                      className={cn(
                        'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors',
                        current ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                      )}
                    >
                      <MemberIcon className={cn('size-3.5', current && 'text-primary')} aria-hidden="true" />
                      {member.label}
                    </button>
                  );
                })}
              </nav>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
                <ActiveTabIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{activeTab.label}</span>
              </div>
            )}
            {showIntakeControls && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <IntakeSessionPill
                  compact
                  className="rounded-none border-0 bg-transparent px-0 py-0"
                />
                {stage && isStage(stage) && <IncomingButton stage={stage} onOpen={onSelectTab} />}
                {stage && <StageRhythmButton stage={stage} />}
              </div>
            )}
          </div>
        )}
        {mode.id === 'life' && <MetronAge part={activeSubTab?.id} />}
        <HubTopBarContext.Provider value={showUnifiedTopBar}>
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <PluginErrorBoundary name={activeTab.label}>
              {children ?? <ActiveComponent {...viewProps} />}
            </PluginErrorBoundary>
          </div>
        </HubTopBarContext.Provider>
      </div>
    </div>
  );
}
