import { movedViewPath } from './movedViews';
import { OfflineNotesNotice } from './OfflineNotesNotice';
import { SessionOfflineNotice } from '../auth/SessionOfflineNotice';
import { WorkspaceEntityContext } from './WorkspaceEntityContext';
import { JournalVaultDialog } from './journal/JournalVaultDialog';
import { WorkspaceCommandPalette } from './WorkspaceCommandPalette';
import { WorkspaceRecoveryView } from './WorkspaceRecoveryView';
import { WorkspaceRecordView } from './WorkspaceRecordView';
import { useWorkspaceIndex } from './useWorkspaceIndex';
import { flushNoteDrafts, hasUnsavedNotes } from './noteDrafts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useLocation, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  CalendarDays,
  FileText,
  FolderSearch,
  Frame,
  History,
  Store,
  Tags,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../auth/useAuth';
import {
  Button,
  cn,
  EmptyState,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useToast,
} from '@/ui';
import { PhoneBottomNav, PhoneFab, PhoneNavDrawer, PhoneTopBar } from './mobile/PhoneChrome';
import { ShareIntake } from './ShareIntake';
import { AndroidReminderSync } from './AndroidReminderDelivery';
import { AndroidDownloadNotices } from './AndroidDownloadNotices';
import { nativeShareBridge } from '../../services/androidShare';
import { nativeReminders } from '../../services/nativeReminders';
import { REMINDERS_PLUGIN_ID } from './foundationTools';
import { PHONE_HUBS, type PhoneNavEntry } from './mobile/phoneNav';
import { QuickCapture } from './mobile/QuickCapture';
import { PhoneWorkPill, WorkSheet } from './mobile/WorkSheet';
import { useSendCaptures } from './inbox/useWaitingCaptures';
import type { Place } from './contexts/focusContexts';
import { useEdgeSwipe } from './mobile/useEdgeSwipe';
import { usePullToRefresh } from './mobile/usePullToRefresh';
import { PullIndicator } from './mobile/PullIndicator';
import { BannerSlot } from './mobile/SystemBanner';
import { PhoneHome } from './mobile/PhoneHome';
import { usePhoneLayout } from './mobile/usePhoneLayout';
import { PhoneScreenProvider } from './mobile/PhoneScreenProvider';
import { usePhoneScreen } from './mobile/phoneScreen';
import { DashboardView, type DashboardViewProps } from './DashboardView';
import { useParaStore } from './useParaStore';
import { useRoutinesStore } from './useRoutinesStore';
import { useMediaLibraryStore } from './mediaLibraryStore';
import { MarketplaceView } from './MarketplaceView';
import { AuditPack } from '../packs/AuditPack';
import { PackStudio } from '../packs/PackStudio';
import { WorkspacePacks } from '../packs/WorkspacePacks';
import { ApprovalInbox } from '../approvals/ApprovalInbox';
import { TriageView } from './inbox/TriageView';
import { ContextsView } from './contexts/ContextsView';
import { CapsuleNotice } from './contexts/CapsuleNotice';
import { ParkFirst } from './contexts/ParkFirst';
import { WorkspacesView } from './kits/WorkspacesView';
import { readRange } from './drills/passage';
import { DossiersView } from './dossiers/DossiersView';
import { MissionsView } from './missions/MissionsView';
import { ScheduledRunsView } from './triggers/ScheduledRunsView';
import { TriggersView } from './triggers/TriggersView';
import { CONTEXTS_VIEW, useFocusContexts } from './contexts/useFocusContexts';
import { ExecutionCenter } from '../executions/ExecutionCenter';
import { PropertyQueries } from '../knowledge/PropertyQueryView';
import {
  CALENDAR_PLUGIN_ID,
  CANVAS_PLUGIN_ID,
  GRAPH_PLUGIN_ID,
  NOTES_PLUGIN_ID,
  SAVED_SEARCHES_PLUGIN_ID,
  TAGS_PLUGIN_ID,
  TIMELINE_PLUGIN_ID,
} from './plugins';
import { PluginProvider } from './plugins/PluginProvider';
import { usePlugins } from './plugins/pluginsContext';
import { PluginErrorBoundary } from './plugins/PluginErrorBoundary';
import { HubView } from './plugins/HubView';
import {
  firstOfSection,
  HUBS,
  hubTabs,
  isHubMode,
  isLens,
  modeInfo,
  modeOfView,
  placedMode,
  resolveHubTab,
  sectionOfAddress,
  SETTINGS_MODE,
  throughLens,
  type Lens,
  type ModeInfo,
} from './plugins/modes';
import { BUILTIN_IDS, BUILTIN_VIEWS } from './shell/builtinViews';
import { DesktopTitleBar } from './shell/DesktopTitleBar';
import { useHubNavigation } from './shell/hubNavigation';
import { useHostStatus } from './shell/hostStatus';
import { useInboxCount } from './shell/inboxCount';
import { commandsOf } from './shell/omnibar';
import { RAIL_TARGET } from './shell/railTarget';
import { IdentityPill, LensSwitch, WorkPill } from './shell/RailStatus';
import { useSlashCommands } from './shell/slashCommands';
import { useSyncState } from './shell/syncState';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { withTabGroups } from './plugins/tabGroups';
import { WORKBENCH_VIEWS } from './shell/workbenchViews';
import type { WorkspaceViewProps } from './plugins/types';
import { useCoreWorkspace } from './useCoreWorkspace';
import { mergeWithWikiLinks } from './deriveWikiLinks';

// Which plugin backs a given view id, so a not-installed view can offer to
// install the plugin that provides it. Icons for the "not installed" prompts.
const VIEW_PLUGIN: Record<string, { pluginId: string; icon: LucideIcon }> = {
  notes: { pluginId: NOTES_PLUGIN_ID, icon: FileText },
  graph: { pluginId: GRAPH_PLUGIN_ID, icon: Waypoints },
  canvas: { pluginId: CANVAS_PLUGIN_ID, icon: Frame },
  calendar: { pluginId: CALENDAR_PLUGIN_ID, icon: CalendarDays },
  timeline: { pluginId: TIMELINE_PLUGIN_ID, icon: History },
  tags: { pluginId: TAGS_PLUGIN_ID, icon: Tags },
  'saved-searches': { pluginId: SAVED_SEARCHES_PLUGIN_ID, icon: FolderSearch },
};

/** Modulo percent-sign brand mark (icon only), tinted by the primary token. */
function ModuloMark({ className }: { className?: string }) {
  return (
    <svg width={22} height={22} viewBox="0 0 22 22" fill="none" className={cn('shrink-0 text-primary', className)} aria-hidden="true">
      <line x1={5} y1={17.5} x2={17} y2={4.5} stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" />
      <circle cx={6.2} cy={6.2} r={3.4} fill="currentColor" />
      <circle cx={15.8} cy={15.8} r={3.4} fill="currentColor" opacity={0.7} />
    </svg>
  );
}

/** Icon-only hub button on the md+ rail; the name lives in a right-side tooltip. */
function RailItem({ active, label, icon: Icon, shortcut, count, onClick }: { active: boolean; label: string; icon: LucideIcon; shortcut?: number; count?: number; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={count ? `${label}, ${count} waiting` : label}
          aria-current={active ? 'page' : undefined}
          aria-keyshortcuts={shortcut ? `Alt+${shortcut}` : undefined}
          className={cn(RAIL_TARGET, active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground')}
        >
          <Icon className="size-5" aria-hidden="true" />
          {Boolean(count) && <span aria-hidden="true" className="absolute right-1 top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">{count! > 99 ? '99+' : count}</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}{shortcut ? ` (Alt+${shortcut})` : ''}</TooltipContent>
    </Tooltip>
  );
}

/** Shown when the user navigates to a view whose plugin isn't installed. */
function NotInstalledView({
  viewId,
  onInstall,
  onOpenMarketplace,
}: {
  viewId: string;
  onInstall: (id: string) => Promise<void>;
  onOpenMarketplace: () => void;
}) {
  const backing = VIEW_PLUGIN[viewId];
  const Icon = backing?.icon ?? Store;
  const label = viewId.charAt(0).toUpperCase() + viewId.slice(1);
  return (
    <div className="flex min-w-0 flex-1 items-center justify-center p-4 md:p-8">
      <EmptyState
        icon={<Icon className="size-5" />}
        title={`${label} is not installed`}
        description="This view is provided by a plugin. Install it to use it, or browse the marketplace."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {backing && (
              <Button size="sm" onClick={() => void onInstall(backing.pluginId)}>
                Install plugin
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onOpenMarketplace}>
              Open marketplace
            </Button>
          </div>
        }
      />
    </div>
  );
}

/** A hub none of whose plugins is installed. It keeps its place and its key. */
function EmptyHub({ hub, onOpenMarketplace }: { hub: ModeInfo; onOpenMarketplace: () => void }) {
  const Icon = hub.icon;
  return <div className="flex min-w-0 flex-1 items-center justify-center p-4 md:p-8">
    <EmptyState icon={<Icon className="size-5" />} title={`Nothing in ${hub.label} yet`} description="Its views come with plugins."
      action={<Button onClick={onOpenMarketplace}>Open marketplace</Button>} />
  </div>;
}

/** Feeds live workspace stores into DashboardView only when mounted on /app/dashboard. */
function LiveDashboardView(props: Omit<DashboardViewProps, 'paraData' | 'routinesData' | 'mediaActiveCount'>) {
  const [paraData] = useParaStore();
  const [routinesData] = useRoutinesStore();
  const [mediaData] = useMediaLibraryStore();
  const mediaActiveCount = useMemo(
    () => mediaData.items.filter((item) => item.status === 'Active').length,
    [mediaData.items],
  );
  return <DashboardView {...props} paraData={paraData} routinesData={routinesData} mediaActiveCount={mediaActiveCount} />;
}

export default function Workspace() {
  // The plugin runtime lives above the shell so every surface (nav, views,
  // marketplace) reads one source of truth for what is installed and active.
  return (
    <PluginProvider>
      <PhoneScreenProvider>
        <WorkspaceShell />
      </PhoneScreenProvider>
    </PluginProvider>
  );
}

function WorkspaceShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const recordUid = params.get('record');
  const noteParam = params.get('note');
  const passageParam = params.get('passage');
  const { view: viewParam } = useParams<{ view: string }>();

  const { user, logout } = useAuth();
  const { toast } = useToast();
  const data = useCoreWorkspace();
  const plugins = usePlugins();

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [searchParams]=useSearchParams();
  const linkedNote=searchParams.get("note");
  useEffect(()=>{if(linkedNote&&/^[1-9][0-9]*$/.test(linkedNote)&&data.notes.some(note=>note.id===Number(linkedNote)))setSelectedId(Number(linkedNote));},[linkedNote,data.notes]);
  const [editMode, setEditMode] = useState(false);
  // A link to a passage shows it in the text as it is read, not in the editor.
  useEffect(() => { if (noteParam && readRange(passageParam)) setEditMode(false); }, [noteParam, passageParam]);
  const [searchQuery, setSearchQuery] = useState('');
  const [navOpen, setNavOpen] = useState(false);

  const phoneLayout = usePhoneLayout();
  // A view showing a full-screen detail folds the shell's bars away; see
  // mobile/phoneScreen.tsx.
  const immersive = usePhoneScreen() && phoneLayout;
  const contentRef = useRef<HTMLDivElement>(null);
  // Pull down at the top of a view to resynchronize it. Enabled for touch only:
  // a mouse wheel cannot express the gesture and would fire it by accident.
  const pull = usePullToRefresh(
    contentRef,
    () => data.refresh(),
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches,
  );

  const [commandOpen, setCommandOpen] = useState(false);
  // Android's drawer opens by swiping in from the left edge, not only by
  // finding the menu button. Suppressed while an overlay already owns the
  // gesture.
  useEdgeSwipe(() => setNavOpen(true), !navOpen && !commandOpen && recordUid == null);
  const [, refreshIndex] = useState(0);
  useEffect(() => {
    const refresh = (event: Event) => {
      const key = event instanceof CustomEvent ? String(event.detail) : '';
      if (!key.startsWith('modulo-note-draft-') && key !== 'modulo-quick-capture-v1') refreshIndex((value) => value + 1);
    };
    const keydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey && !event.repeat && !event.isComposing) {
        event.preventDefault(); setCommandOpen((open) => !open);
      }
    };
    const beforeUnload = (event: BeforeUnloadEvent) => { if (hasUnsavedNotes()) { event.preventDefault(); event.returnValue = ''; } };
    const online = () => { void flushNoteDrafts(); };
    window.addEventListener('keydown', keydown);
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('online', online);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('keydown', keydown); window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('online', online); window.removeEventListener('storage', refresh);
    };
  }, []);
  useEffect(() => {
    if (noteParam && Number.isSafeInteger(Number(noteParam))) setSelectedId(Number(noteParam));
  }, [noteParam]);
  const entities = useWorkspaceIndex(data.notes);

  // Default the selection to the first note once data loads, so the desktop's
  // two-pane layout never shows an empty right half. A phone has one pane: the
  // same default opened *a* note instead of showing the list you asked for, so
  // "Notes" landed you inside whichever note happened to sort first.
  useEffect(() => {
    if (!phoneLayout && selectedId == null && data.notes.length > 0) {
      setSelectedId(data.notes[0].id);
    }
  }, [data.notes, selectedId, phoneLayout]);

  // Surface workspace errors as dismissible toasts instead of a fixed banner.
  useEffect(() => {
    if (data.error) {
      toast({ variant: 'destructive', title: 'Something went wrong', description: data.error });
    }
  }, [data.error, toast]);

  // [[wiki-links]] in note bodies become graph edges alongside explicit links.
  const graphLinks = useMemo(
    () => mergeWithWikiLinks(data.notes, data.links),
    [data.notes, data.links],
  );

  const goTo = (target: string) => {
    setNavOpen(false);
    if (target === CONTEXTS_VIEW && view !== CONTEXTS_VIEW) contexts.beforeOverview();
    // Another hub: remember where this one was left.
    const id = target.split('?')[0];
    if ((modeOfView(contributedViews, id) ?? id) !== activeNavId) hubs.leaving();
    navigate(`/app/${target}`);
  };

  /**
   * Tapping the destination you are already on scrolls that screen back to the
   * top rather than re-navigating to it — the gesture every phone app answers,
   * and the only way back up a long list without swiping a dozen times.
   */
  const goToOrTop = (target: string) => {
    if (target === activeNavId) {
      const scroller = contentRef.current?.querySelector<HTMLElement>(
        '[class*="overflow-y-auto"], [class*="overflow-auto"]',
      );
      (scroller ?? contentRef.current)?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    hubs.goToHub(target);
  };

  const openNote = (id: number) => {
    setSelectedId(id);
    goTo(`notes?note=${id}`);
  };

  const handleNewNote = async () => {
    const created = await data.createNote();
    if (created) {
      setSelectedId(created.id);
      setEditMode(true);
      goTo(`notes?note=${created.id}`);
    }
  };

  // The rail always holds strictly the six hubs (MODULO-INV-05): zero plugins can inject root-level navbar tabs.
  const contributedViews = useMemo(() => [...BUILTIN_VIEWS, ...withTabGroups([...WORKBENCH_VIEWS, ...plugins.contributions.views])], [plugins.contributions.views]);
  const [lens, setLens] = useServerWorkspaceStore<Lens>('navigation', 'lens', 'modulo.workspace.lens', 'standard', (value) => {
    if (!isLens(value)) throw new Error('Invalid lens');
    return value;
  });
  const shownViews = useMemo(() => throughLens(contributedViews, lens), [contributedViews, lens]);
  const navItems = useMemo<PhoneNavEntry[]>(() => [...HUBS, SETTINGS_MODE], []);

  // Views that were merged into another one: old links and bookmarks still land there.
  useEffect(() => {
    const moved = movedViewPath(viewParam, location.search);
    if (moved) navigate(`/app/${moved}`, { replace: true });
  }, [viewParam, location.search, navigate]);

  // A view id from the URL is valid if it is built-in, a hub mode, contributed
  // by an active plugin, or a known plugin-backed view we can offer to install.
  const isKnownPluginView = viewParam != null && viewParam in VIEW_PLUGIN;
  const view =
    viewParam &&
    (BUILTIN_IDS.has(viewParam) ||
      isHubMode(viewParam) ||
      contributedViews.some((v) => v.id === viewParam) ||
      isKnownPluginView)
      ? viewParam
      : 'dashboard';
  const activeView = contributedViews.find((v) => v.id === view);
  const ActiveViewComponent = activeView?.component;

  // Hub resolution (#369): `/app/<mode>` opens the mode's remembered (or first)
  // tab; `/app/<tabView>` deep links open the tab's hub with that tab active.
  const hubModeId = !activeView && isHubMode(view) ? view : (activeView ? placedMode(activeView) ?? activeView.mode : undefined);
  const hubMode = hubModeId ? modeInfo(hubModeId) : undefined;
  const hubViewTabs = hubModeId ? hubTabs(shownViews, hubModeId) : [];
  const allHubTabs = hubModeId ? hubTabs(contributedViews, hubModeId) : [];
  const section = hubModeId && !activeView ? sectionOfAddress(hubModeId) : undefined;
  const savedHubTabKey = hubMode ? (hubMode.id === 'work' ? 'tab.work.v2' : `tab.${hubMode.id}`) : '';
  const parentHubTab = activeView?.parentViewId
    ? allHubTabs.find((tab) => tab.id === activeView.parentViewId)
    : undefined;
  const activeHubTab = hubMode
    ? (parentHubTab?.groupMembers
      ? parentHubTab
      : activeView?.mode ? activeView : (section && firstOfSection(allHubTabs, section)) || resolveHubTab(hubViewTabs, hubMode.id, typeof plugins.preferences?.get(savedHubTabKey)?.value === 'string'
        ? plugins.preferences.get(savedHubTabKey)!.value as string : null))
    : undefined;

  // The nav entry to highlight: main menu stands on its own; hub tabs highlight their hub.
  const activeNavId = view === 'dashboard' ? 'dashboard' : (modeOfView(contributedViews, view) ?? (isHubMode(view) ? modeInfo(view)?.id ?? view : view));

  const viewProps: WorkspaceViewProps = {
    data,
    selectedId,
    setSelectedId,
    editMode,
    setEditMode,
    searchQuery,
    setSearchQuery,
    onNewNote: handleNewNote,
    onOpenNote: openNote,
    graphLinks,
    navigateView: goTo,
    currentView: view,
    contributions: plugins.contributions,
  };

  // The phone top bar names the screen. A hub tab's own label ("Reading
  // List") says far more than the hub's ("Knowledge") or the raw route id,
  // which is what the old bar showed.
  const screenTitle =
    activeView?.label ??
    navItems.find((item) => item.id === view)?.label ??
    view.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

  const place = {
      path: location.pathname + location.search,
      label: (activeHubTab?.id ?? view) === 'notes' ? data.notes.find((note) => note.id === selectedId)?.title || screenTitle : activeHubTab?.label ?? screenTitle,
      noteId: selectedId, editMode, search: searchQuery,
  };
  const openPlace = (target: Place) => {
    setNavOpen(false);
    setCommandOpen(false);
    setSelectedId(target.noteId);
    setEditMode(target.editMode);
    setSearchQuery(target.search);
    navigate(target.path);
  };
  const hubs = useHubNavigation({ root: contentRef, hub: activeNavId, where: place, open: openPlace, openHub: (hub) => { setNavOpen(false); navigate(`/app/${hub}`); } });
  const contexts = useFocusContexts({
    root: contentRef,
    where: place,
    open: openPlace,
    openOverview: () => navigate(`/app/${CONTEXTS_VIEW}`),
    notify: (title, description, failed) => toast({ title, description, ...(failed ? { variant: 'destructive' as const } : {}) }),
  });

  const host = useHostStatus();
  const sync = useSyncState(plugins.waiting);
  const inboxCount = useInboxCount(lens);
  const commands = useMemo(() => commandsOf(shownViews), [shownViews]);
  const slash = useSlashCommands({ open: commandOpen, contexts, lens, navigate: goTo, notify: (title, description) => toast({ title, description }) });

  useSendCaptures(() => void data.refresh());
  const [capturing, setCapturing] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);

  const userLabel = user?.name || user?.email || 'Account';
  const userSub = user?.name && user?.email ? user.email : undefined;
  const walletAddress = user?.walletAddress;
  const initials = userLabel
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join('');

  const builtinId = activeHubTab?.id ?? view;
  const builtin = <>
        {builtinId === 'dashboard' && (phoneLayout ? (
          <PhoneHome
            notes={data.firstNotes ?? data.notes}
            loading={data.loading && data.notes.length === 0}
            installedPlugins={plugins.installedIds}
            walletAddress={walletAddress}
            userName={user?.name}
            onOpenNote={openNote}
            onNewNote={() => void handleNewNote()}
            onOpenSearch={() => setCommandOpen(true)}
            onOpenBlueprints={() => goTo('missions')}
            onOpenMarketplace={() => goTo('marketplace')}
            navigateView={goTo}
          />
        ) : (
          <LiveDashboardView
            notes={data.firstNotes ?? data.notes}
            loading={data.loading && data.notes.length === 0}
            installedPlugins={plugins.installedIds}
            walletAddress={walletAddress}
            userName={user?.name}
            inboxCount={inboxCount}
            focusContexts={contexts.state}
            onSelectContext={(slot) => contexts.resume(slot)}
            onOpenNote={openNote}
            onNewNote={() => void handleNewNote()}
            onQuickCapture={() => setCapturing(true)}
            onOpenSearch={() => setCommandOpen(true)}
            onOpenBlueprints={() => goTo('missions')}
            onOpenMarketplace={() => goTo('marketplace')}
            onNavigate={goTo}
          />
        ))}
        {builtinId === 'recovery' && <WorkspaceRecoveryView data={data} />}
        {builtinId === 'executions' && <ExecutionCenter />}
        {builtinId === 'triage' && <TriageView data={data} openNote={openNote} />}
        {builtinId === 'approvals' && <ApprovalInbox />}
        {builtinId === CONTEXTS_VIEW && <ContextsView contexts={contexts} />}
        {builtinId === 'workspaces' && <WorkspacesView contexts={contexts} lens={lens} notes={data.notes} createNote={data.createNote} navigate={goTo} openNote={openNote} isInstalled={plugins.isInstalled} install={plugins.install} />}
        {builtinId === 'triggers' && <TriggersView navigate={goTo} />}
        {builtinId === 'scheduled-runs' && <ScheduledRunsView navigate={goTo} />}
        {builtinId === 'dossiers' && <DossiersView navigate={goTo} query={params} />}
        {builtinId === 'missions' && <MissionsView contexts={contexts} navigate={goTo} query={params} />}
        {builtinId === 'audit-pack' && <AuditPack />}
        {builtinId === 'property-queries' && <PropertyQueries />}
        {builtinId === 'packs' && <WorkspacePacks />}
        {builtinId === 'pack-studio' && <PackStudio />}
        {builtinId === 'marketplace' && <MarketplaceView />}
  </>;

  // Lock outer document scroll while the workspace app shell is mounted so
  // resizing or unmaximizing the window never makes the whole app scrollable.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');
    html.classList.add('h-full', 'overflow-hidden');
    body.classList.add('h-full', 'overflow-hidden');
    root?.classList.add('h-full', 'overflow-hidden');
    return () => {
      html.classList.remove('h-full', 'overflow-hidden');
      body.classList.remove('h-full', 'overflow-hidden');
      root?.classList.remove('h-full', 'overflow-hidden');
    };
  }, []);

  return (
    <WorkspaceEntityContext.Provider value={entities}><div className="flex h-app max-h-full flex-col overflow-hidden bg-background font-sans text-[13.5px] text-foreground">
      <DesktopTitleBar
        hubLabel={view === 'dashboard' ? undefined : hubMode?.label}
        screenLabel={screenTitle}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* <md: phone app bar, drawer and bottom navigation (mobile/PhoneChrome) */}
      {!immersive && <PhoneTopBar
        title={screenTitle}
        onOpenNav={() => setNavOpen(true)}
        onOpenSearch={() => setCommandOpen(true)}
        userLabel={userLabel}
        userSub={userSub}
        initials={initials}
        onLogout={() => void logout()}
      >
        <PhoneWorkPill contexts={contexts} host={host} active={activeNavId === 'work'} onOpen={() => setWorkOpen(true)} />
      </PhoneTopBar>}
      <WorkSheet open={workOpen} onOpenChange={setWorkOpen} contexts={contexts} host={host} lens={lens} onLens={setLens} navigate={goTo} />
      <QuickCapture open={capturing} onOpenChange={setCapturing} onOpenInbox={() => goTo('triage')} />
      <PhoneNavDrawer
        open={navOpen}
        onOpenChange={setNavOpen}
        items={navItems}
        activeId={activeNavId}
        onSelect={goTo}
        userLabel={userLabel}
        userSub={userSub}
        initials={initials}
        onLogout={() => void logout()}
      />

      {/* md+: icon-only rail */}
      <aside className="hidden w-[68px] shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-border py-2 md:flex">
        <button type="button" className={RAIL_TARGET} aria-label="Overview" onClick={() => goTo('dashboard')}><ModuloMark /></button>
        <button type="button" className={cn(RAIL_TARGET, 'text-muted-foreground hover:text-foreground')} onClick={() => setCommandOpen(true)} aria-label="Search and commands" title="Search and commands (Ctrl/Cmd+K)"><Search className="size-5" aria-hidden="true" /></button>
        <nav className="flex flex-col gap-2" aria-label="Workspace">
          {HUBS.map((item, index) => (
            <RailItem
              key={item.id}
              active={item.id === activeNavId}
              label={item.label}
              icon={item.icon}
              shortcut={index + 1}
              count={item.id === 'inbox' ? inboxCount : undefined}
              onClick={() => goToOrTop(item.id)}
            />
          ))}
        </nav>
        <div role="group" aria-label="Status" className="mt-auto flex shrink-0 flex-col gap-2">
          <WorkPill contexts={contexts} host={host} onOpen={() => goTo(CONTEXTS_VIEW)} />
          <LensSwitch lens={lens} onChange={setLens} />
          <IdentityPill identity={{ label: userLabel, sub: userSub, initials }} profile={host?.profile} sync={sync} onSettings={() => goTo(SETTINGS_MODE.id)} onLogout={() => void logout()} />
        </div>
      </aside>

      {/* Main */}
      {nativeShareBridge() && <ShareIntake data={data} onOpenNote={openNote} />}
      {nativeReminders() && plugins.isEnabled(REMINDERS_PLUGIN_ID) && <AndroidReminderSync />}
      {nativeShareBridge() && <AndroidDownloadNotices />}
      <WorkspaceCommandPalette open={commandOpen} onOpenChange={setCommandOpen} data={data} views={[...navItems, ...shownViews.filter((item) => !navItems.some((nav) => nav.id === item.id))]} entities={entities} commands={commands} slash={slash} navigate={goTo}
        notify={(title, description) => toast({ title, description })} />
      <JournalVaultDialog />
      {contexts.waiting && <ParkFirst what={contexts.waiting.what} state={contexts.state} onPark={(slot) => contexts.parkContext(slot)} onCancel={contexts.waiting.cancel} />}
      {recordUid && <WorkspaceRecordView uid={recordUid} entities={entities} onClose={() => goTo(view)} navigate={goTo} /> }
      {/* `pb-app-bottom` is the bottom navigation plus the action button, each
          0 unless it is mounted (and both 0 above `md` or while the keyboard is
          open), so the view's own scroll container always ends where the phone
          chrome begins instead of underneath it. */}
      {/* data-view names the view actually rendered (an unknown id falls back to the dashboard); phone parity checks read it. */}
      <div ref={contentRef} data-view={hubMode && activeHubTab ? activeHubTab.id : view} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-app-bottom">
        {/* Session banners land here — under the app bar, above the view —
            instead of above the shell, where they pushed the app bar off the
            top of a phone screen. */}
        <BannerSlot />
        {contexts.resumed && <CapsuleNotice resumed={contexts.resumed} onRetry={contexts.compareAgain} onClose={contexts.closeResumed} />}
        <PullIndicator {...pull} />
        <SessionOfflineNotice />
        <OfflineNotesNotice refresh={data.refresh} />
        {/* Mode hubs (#369) and plugin-contributed views (Notes, Graph, …). */}
        {/* Main menu (/app/dashboard) takes the full main stage without a hub sidebar; hub views stand in their hub. */}
        {view === 'dashboard' ? builtin : (hubMode && activeHubTab ? (
            <HubView
              key={`${plugins.stateSessionKey}:${hubMode.id}`}
              mode={hubMode}
              tabs={hubViewTabs}
              activeTab={activeHubTab}
              viewProps={viewProps}
              onSelectTab={goTo}
              lens={lens}
              hostStatus={host}
            >{BUILTIN_IDS.has(activeHubTab.id) ? builtin : undefined}</HubView>
          ) : ActiveViewComponent ? (
            <PluginErrorBoundary key={`${plugins.stateSessionKey}:${view}`} name={activeView?.label ?? view}>
              <ActiveViewComponent {...viewProps} />
            </PluginErrorBoundary>
          ) : !plugins.ready ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner className="size-5 text-muted-foreground" />
            </div>
          ) : (
            hubMode ? <EmptyHub hub={hubMode} onOpenMarketplace={() => goTo('marketplace')} /> : <NotInstalledView viewId={view} onInstall={plugins.install} onOpenMarketplace={() => goTo('marketplace')} />
          ))}
      </div>

      <PhoneBottomNav
        items={PHONE_HUBS}
        activeId={activeNavId}
        onSelect={goToOrTop}
        counts={{ inbox: inboxCount }}
      />
      {/* Capture is the one action worth a permanent, thumb-reachable button;
          on Notes a new note is what "add" means. Notes
          usually renders as a tab inside the Knowledge hub, so the route id
          alone would miss the one screen that needs it most. */}
      {/* …and not while a view owns the screen: a note you have opened offers
          Edit in its own bar, so a "New note" button docked over it is an
          invitation to lose your place. */}
      {!immersive && (view === 'notes' || activeHubTab?.id === 'notes'
        ? <PhoneFab label="New note" icon={Plus} onClick={() => void handleNewNote()} />
        : <PhoneFab centre label="Capture" icon={Plus} onClick={() => setCapturing(true)} />)}
    </div></div></WorkspaceEntityContext.Provider>
  );
}
