import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderKanban,
  GitBranch,
  Link2,
  Pin,
  PinOff,
  Plus,
  Trash2,
  Workflow,
  Wrench,
} from 'lucide-react';
import { Button, Checkbox, Input, Popover, PopoverContent, PopoverTrigger, Textarea, cn } from '@/ui';
import {
  PROJECT_STATUSES,
  newParaId,
  type ParaProject,
  type ParaTask,
  type ProjectStatus,
} from '../para';
import { useParaStore } from '../useParaStore';
import { useServerWorkspaceStore } from '../useWorkspaceStore';
import { subTabOf, viewSectionLabel, type Lens, type ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import { HubViewPicker } from '../mobile/HubViewPicker';
import { usePhoneScreen } from '../mobile/phoneScreen';

export interface ProjectWorkspaceMeta {
  repo?: string;
  branch?: string;
  client?: string;
  pinnedToolIds: string[];
}

export interface WorkHubMetaStore {
  version: 1;
  byProjectId: Record<string, ProjectWorkspaceMeta>;
}

const EMPTY_META: WorkHubMetaStore = { version: 1, byProjectId: {} };

function parseMetaStore(raw: unknown): WorkHubMetaStore {
  if (!raw || typeof raw !== 'object') return EMPTY_META;
  const obj = raw as Partial<WorkHubMetaStore>;
  if (!obj.byProjectId || typeof obj.byProjectId !== 'object') return EMPTY_META;
  const clean: Record<string, ProjectWorkspaceMeta> = {};
  for (const [id, val] of Object.entries(obj.byProjectId)) {
    if (!val || typeof val !== 'object') continue;
    const rec = val as Partial<ProjectWorkspaceMeta>;
    clean[id] = {
      repo: typeof rec.repo === 'string' ? rec.repo : undefined,
      branch: typeof rec.branch === 'string' ? rec.branch : undefined,
      client: typeof rec.client === 'string' ? rec.client : undefined,
      pinnedToolIds: Array.isArray(rec.pinnedToolIds)
        ? rec.pinnedToolIds.filter((x): x is string => typeof x === 'string')
        : [],
    };
  }
  return { version: 1, byProjectId: clean };
}

type ProjectTabId = 'overview' | 'notes' | 'tools';

export interface WorkProjectHubProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
  drilledContent?: ReactNode;
}

const DEFAULT_PINNED_CANDIDATES = [
  'group-engineering-software',
  'group-hardware-lab',
  'group-audit-engagement',
  'group-business-ops',
];

const STATUS_DOT: Record<ProjectStatus, string> = {
  Active: 'bg-primary',
  Planning: 'bg-warning',
  Idea: 'bg-muted-foreground/60',
  'On Hold': 'bg-muted-foreground/50',
  Done: 'bg-success',
};

/**
 * Calm, clutter-free Project Workspace Hub for Work & Missions.
 *
 * - Backed directly by real PARA projects & tasks (`useParaStore`) — zero duplicate schedules or split-brain tasks.
 * - Links directly to real Modulo notes (`viewProps.data.notes`) and real installed workbenches.
 * - Zero fake demo data, zero stacked banners, zero internal jargon.
 */
const AGENT_RUN_TABS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'missions', label: 'Missions' },
  { id: 'praxis-tasks', label: 'Live Runs' },
  { id: 'triggers', label: 'Triggers' },
  { id: 'scheduled-runs', label: 'Schedule' },
];
const AGENT_RUN_VIEW_IDS = new Set(AGENT_RUN_TABS.map((t) => t.id));
const HIDDEN_REDUNDANT_WORK_TABS = new Set([
  'flight-deck',
  'workspaces',
  'project-workspaces',
  'contexts',
  'executions',
  ...AGENT_RUN_VIEW_IDS,
]);

export function WorkProjectHub({
  mode,
  tabs,
  activeTab,
  viewProps,
  lens = 'standard',
  onSelectTab,
  drilledContent,
}: WorkProjectHubProps) {
  const phone = usePhoneScreen();
  const [para, setPara] = useParaStore();
  const [metaStore, setMetaStore] = useServerWorkspaceStore<WorkHubMetaStore>(
    'work-project-hub',
    'meta',
    'modulo.work.project-hub.v1',
    EMPTY_META,
    parseMetaStore,
    undefined,
    'Work Hub',
  );

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<ProjectTabId>('overview');
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectOutcome, setNewProjectOutcome] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [showCompletedTasks, setShowCompletedTasks] = useState(false);
  const [showDoneProjects, setShowDoneProjects] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  const isOnHub = activeTab.id === 'flight-deck';
  const ModeIcon = mode.icon ?? BriefcaseBusiness;

  // Real non-archived PARA projects (no fake demo missions)
  const allProjects = useMemo(
    () => para.projects.filter((p) => !p.archivedAt),
    [para.projects],
  );
  const activeProjects = useMemo(
    () => allProjects.filter((p) => p.status !== 'Done'),
    [allProjects],
  );
  const doneProjects = useMemo(
    () => allProjects.filter((p) => p.status === 'Done'),
    [allProjects],
  );

  const selectedProject = useMemo(
    () =>
      allProjects.find((p) => p.id === selectedProjectId) ??
      activeProjects[0] ??
      allProjects[0] ??
      null,
    [allProjects, activeProjects, selectedProjectId],
  );

  // Top-level Workspaces entry (placed at the very top of the sidebar)
  const workspacesTab = useMemo(
    () => tabs.find((t) => t.id === 'workspaces') ?? null,
    [tabs],
  );

  // Merged Agent Runs tabs (Missions | Live Runs | Triggers | Schedule) — hides legacy Workflow runs
  const availableAgentRunTabs = useMemo(
    () => AGENT_RUN_TABS.filter((item) => tabs.some((t) => t.id === item.id)),
    [tabs],
  );
  const isOnAgentRuns = AGENT_RUN_VIEW_IDS.has(activeTab.id);

  // Cleanly grouped real workbenches (excluding hub root, top-level Workspaces, Agent Runs, and redundant views)
  const workbenchSections = useMemo(() => {
    const groups = new Map<string, ViewContribution[]>();
    for (const tab of tabs) {
      if (HIDDEN_REDUNDANT_WORK_TABS.has(tab.id)) continue;
      const sub = subTabOf(tab);
      if (lens === 'off-hours' && sub?.id === 'runs') continue;
      const sec = viewSectionLabel(tab) ?? 'Workbenches';
      const list = groups.get(sec) ?? [];
      list.push(tab);
      groups.set(sec, list);
    }
    return [...groups.entries()];
  }, [tabs, lens]);

  const allWorkbenches = useMemo(
    () => workbenchSections.flatMap(([, items]) => items),
    [workbenchSections],
  );

  const activeWorkbenchSection = useMemo(() => {
    if (isOnHub) return null;
    for (const [sec, items] of workbenchSections) {
      if (items.some((t) => t.id === activeTab.id)) return sec;
    }
    return null;
  }, [isOnHub, workbenchSections, activeTab.id]);

  // Real tasks for the selected project from `useParaStore`
  const projectTasks = useMemo(
    () =>
      selectedProject
        ? para.tasks.filter((t) => !t.archivedAt && t.projectId === selectedProject.id)
        : [],
    [para.tasks, selectedProject],
  );
  const openTasks = useMemo(
    () => projectTasks.filter((t) => t.status !== 'Done'),
    [projectTasks],
  );
  const completedTasks = useMemo(
    () => projectTasks.filter((t) => t.status === 'Done'),
    [projectTasks],
  );

  // Real notes linked to this project via PARA resources or matching project name
  const projectNotes = useMemo(() => {
    if (!selectedProject) return [];
    const resourceNoteIds = new Set(
      para.resources
        .filter((r) => !r.archivedAt && r.noteId && r.projectIds.includes(selectedProject.id))
        .map((r) => r.noteId!),
    );
    const needle = selectedProject.name.trim().toLowerCase();
    return viewProps.data.notes.filter(
      (n) =>
        resourceNoteIds.has(n.id) ||
        (needle.length >= 3 &&
          (n.title.toLowerCase().includes(needle) ||
            (n.tags ?? []).some((tag) => tag.name.toLowerCase() === needle))),
    );
  }, [selectedProject, para.resources, viewProps.data.notes]);

  const currentMeta: ProjectWorkspaceMeta = useMemo(() => {
    if (!selectedProject) return { pinnedToolIds: [] };
    const stored = metaStore.byProjectId[selectedProject.id];
    if (stored) return stored;
    const defaults = DEFAULT_PINNED_CANDIDATES.filter((id) =>
      allWorkbenches.some((w) => w.id === id),
    );
    return { pinnedToolIds: defaults };
  }, [selectedProject, metaStore.byProjectId, allWorkbenches]);

  const pinnedWorkbenches = useMemo(
    () =>
      currentMeta.pinnedToolIds
        .map((id) => allWorkbenches.find((w) => w.id === id))
        .filter((w): w is ViewContribution => Boolean(w)),
    [currentMeta.pinnedToolIds, allWorkbenches],
  );

  // --- Mutations (all backed by real PARA + Notes + Workspace stores) ---

  const updateProjectMeta = (projectId: string, patch: Partial<ProjectWorkspaceMeta>) => {
    setMetaStore((prev) => {
      const existing = prev.byProjectId[projectId] ?? {
        pinnedToolIds: currentMeta.pinnedToolIds,
      };
      return {
        ...prev,
        byProjectId: {
          ...prev.byProjectId,
          [projectId]: { ...existing, ...patch },
        },
      };
    });
  };

  const handleCreateProject = () => {
    const name = newProjectName.trim();
    if (!name) return;
    const project: ParaProject = {
      id: newParaId('proj'),
      name,
      outcome: newProjectOutcome.trim(),
      status: 'Active',
      areaIds: [],
      priority: 'P2',
    };
    setPara((prev) => ({ ...prev, projects: [project, ...prev.projects] }));
    setSelectedProjectId(project.id);
    setNewProjectName('');
    setNewProjectOutcome('');
    setCreatingProject(false);
    setProjectTab('overview');
    if (!isOnHub) onSelectTab('flight-deck');
  };

  const handleUpdateProject = (projectId: string, patch: Partial<ParaProject>) => {
    setPara((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, ...patch } : p)),
    }));
  };

  const handleAddTask = () => {
    if (!selectedProject) return;
    const title = newTaskTitle.trim();
    if (!title) return;
    const task: ParaTask = {
      id: newParaId('task'),
      title,
      status: 'Next',
      priority: 'P2',
      energy: 'Medium',
      projectId: selectedProject.id,
    };
    setPara((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
    setNewTaskTitle('');
  };

  const handleToggleTask = (taskId: string) => {
    setPara((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, status: t.status === 'Done' ? 'Next' : 'Done' } : t,
      ),
    }));
  };

  const handleDeleteTask = (taskId: string) => {
    setPara((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
    }));
  };

  const handleCreateProjectNote = async () => {
    if (!selectedProject) return;
    const created = await viewProps.data.createNote();
    if (!created) return;
    const title = `${selectedProject.name} — Notes`;
    await viewProps.data.updateNote(created.id, {
      title,
      content: `# ${title}\n\n${selectedProject.outcome ? `> ${selectedProject.outcome}\n\n` : ''}`,
    });
    setPara((prev) => ({
      ...prev,
      resources: [
        {
          id: newParaId('res'),
          title,
          type: 'Note',
          status: 'In Progress',
          noteId: created.id,
          projectIds: [selectedProject.id],
          areaIds: selectedProject.areaIds,
        },
        ...prev.resources,
      ],
    }));
    viewProps.onOpenNote(created.id);
  };

  const handleTogglePinWorkbench = (viewId: string) => {
    if (!selectedProject) return;
    const cur = currentMeta.pinnedToolIds;
    const next = cur.includes(viewId)
      ? cur.filter((id) => id !== viewId)
      : [...cur, viewId];
    updateProjectMeta(selectedProject.id, { pinnedToolIds: next });
  };

  return (
    <div
      data-testid="work-project-hub"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background sm:flex-row"
    >
      {phone && (
        <HubViewPicker
          mode={mode}
          tabs={tabs}
          activeTab={activeTab}
          onSelectTab={onSelectTab}
        />
      )}

      {/* Calm Standard w-52 Left Sidebar (matches Knowledge, Media, Life, Time & Tasks) */}
      <aside
        aria-label="Work & Missions navigation"
        className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex"
      >
        <button
          type="button"
          onClick={() => onSelectTab('flight-deck')}
          className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/50"
        >
          <ModeIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{mode.label}</span>
        </button>

        <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
          {/* Top-level Workspaces link at the very top of the sidebar */}
          {workspacesTab && (
            <div className="border-b border-border pb-2">
              {(() => {
                const WsIcon = workspacesTab.icon;
                const active = !isOnHub && activeTab.id === workspacesTab.id;
                return (
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    data-testid="sidebar-top-workspaces-btn"
                    onClick={() => onSelectTab(workspacesTab.id)}
                    className={cn(
                      'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
                      active
                        ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <WsIcon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{workspacesTab.label}</span>
                  </button>
                );
              })()}
            </div>
          )}

          {/* Section 1: Real Projects */}
          <div>
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Projects
              </span>
              <button
                type="button"
                aria-label="New project"
                title="New project"
                data-testid="sidebar-new-project-btn"
                onClick={() => {
                  if (!isOnHub) onSelectTab('flight-deck');
                  setCreatingProject(true);
                }}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            {activeProjects.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  if (!isOnHub) onSelectTab('flight-deck');
                  setCreatingProject(true);
                }}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3 shrink-0" />
                <span className="truncate">Create a project</span>
              </button>
            ) : (
              <div className="flex flex-col gap-0.5">
                {activeProjects.map((project) => {
                  const selected = isOnHub && selectedProject?.id === project.id;
                  const count = para.tasks.filter(
                    (t) => !t.archivedAt && t.projectId === project.id && t.status !== 'Done',
                  ).length;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      aria-current={selected ? 'page' : undefined}
                      onClick={() => {
                        setSelectedProjectId(project.id);
                        if (!isOnHub) onSelectTab('flight-deck');
                      }}
                      className={cn(
                        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                        selected
                          ? 'bg-primary/10 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <span
                        className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT[project.status])}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      {count > 0 && (
                        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {doneProjects.length > 0 && (
              <div className="mt-1">
                <button
                  type="button"
                  onClick={() => setShowDoneProjects((v) => !v)}
                  className="flex h-7 w-full items-center gap-1 rounded px-2 text-left text-xxs text-muted-foreground hover:text-foreground"
                >
                  {showDoneProjects ? (
                    <ChevronDown className="size-3" />
                  ) : (
                    <ChevronRight className="size-3" />
                  )}
                  <span>Completed ({doneProjects.length})</span>
                </button>
                {showDoneProjects && (
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {doneProjects.map((project) => {
                      const selected = isOnHub && selectedProject?.id === project.id;
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => {
                            setSelectedProjectId(project.id);
                            if (!isOnHub) onSelectTab('flight-deck');
                          }}
                          className={cn(
                            'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors',
                            selected ? 'bg-primary/10 text-foreground' : 'hover:bg-muted',
                          )}
                        >
                          <Check className="size-3 shrink-0 text-success" />
                          <span className="truncate line-through">{project.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 2: Clean Workbenches + Merged Agent Runs */}
          {(workbenchSections.length > 0 || (lens !== 'off-hours' && availableAgentRunTabs.length > 0)) && (
            <div className="border-t border-border pt-2.5">
              <div className="mb-1 px-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Workbenches
              </div>
              <div className="flex flex-col gap-1">
                {workbenchSections.map(([section, items]) => {
                  const defaultExpanded =
                    section === activeWorkbenchSection ||
                    section === 'Engineering & Lab' ||
                    section === 'Security & Assurance' ||
                    section === 'Business Ops' ||
                    section === 'Career';
                  const expanded =
                    section in openSections ? openSections[section] : defaultExpanded;
                  return (
                    <div key={section}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setOpenSections((prev) => ({ ...prev, [section]: !expanded }))
                        }
                        className="flex h-7 w-full items-center justify-between rounded px-2 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      >
                        <span className="truncate">{section}</span>
                        {expanded ? (
                          <ChevronDown className="size-3 shrink-0 opacity-70" />
                        ) : (
                          <ChevronRight className="size-3 shrink-0 opacity-70" />
                        )}
                      </button>
                      {expanded && (
                        <div className="ml-2 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2">
                          {items.map((tab) => {
                            const Icon = tab.icon;
                            const active = !isOnHub && activeTab.id === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                aria-current={active ? 'page' : undefined}
                                onClick={() => onSelectTab(tab.id)}
                                className={cn(
                                  'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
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
                  );
                })}

                {lens !== 'off-hours' && availableAgentRunTabs.length > 0 && (
                  <div className="mt-1 border-t border-border/70 pt-1.5">
                    <button
                      type="button"
                      data-testid="sidebar-agent-runs-btn"
                      aria-current={isOnAgentRuns ? 'page' : undefined}
                      onClick={() => onSelectTab(availableAgentRunTabs[0].id)}
                      className={cn(
                        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                        isOnAgentRuns
                          ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Workflow className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">Agent Runs</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </nav>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!isOnHub ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {isOnAgentRuns ? (
              <header
                data-testid="agent-runs-tabbar"
                className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4"
              >
                <div
                  role="tablist"
                  aria-label="Agent Runs views"
                  className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
                >
                  {availableAgentRunTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab.id === item.id}
                      data-testid={`agent-runs-tab-${item.id}`}
                      onClick={() => onSelectTab(item.id)}
                      className={cn(
                        'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                        activeTab.id === item.id
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {selectedProject && (
                  <button
                    type="button"
                    onClick={() => onSelectTab('flight-deck')}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" />
                    <span>Back to {selectedProject.name}</span>
                  </button>
                )}
              </header>
            ) : (
              selectedProject && (
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-surface/40 px-4 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectTab('flight-deck')}
                    className="inline-flex items-center gap-1.5 font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" />
                    <span>Back to {selectedProject.name}</span>
                  </button>
                  {currentMeta.repo && (
                    <span className="hidden font-mono text-xxs text-muted-foreground sm:inline">
                      {currentMeta.repo}
                      {currentMeta.branch ? ` @ ${currentMeta.branch}` : ''}
                    </span>
                  )}
                </div>
              )
            )}
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{drilledContent}</div>
          </div>
        ) : (
          <>
            {/* Single Clean h-12 Header Bar */}
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4">
              {selectedProject ? (
                <div
                  role="tablist"
                  aria-label="Project sections"
                  className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
                >
                  {(
                    [
                      { id: 'overview', label: 'Overview' },
                      { id: 'notes', label: `Notes${projectNotes.length ? ` (${projectNotes.length})` : ''}` },
                      { id: 'tools', label: 'Tools' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={projectTab === tab.id}
                      data-testid={`project-tab-${tab.id}`}
                      onClick={() => setProjectTab(tab.id)}
                      className={cn(
                        'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                        projectTab === tab.id
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-sm font-semibold text-foreground">Projects</span>
              )}

              <div className="flex items-center gap-2">
                {selectedProject && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
                      >
                        <span
                          className={cn('size-2 rounded-full', STATUS_DOT[selectedProject.status])}
                        />
                        <span>{selectedProject.status}</span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-40 p-1">
                      {PROJECT_STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleUpdateProject(selectedProject.id, { status: st })}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                            selectedProject.status === st
                              ? 'bg-primary/10 font-medium text-foreground'
                              : 'hover:bg-surface-2',
                          )}
                        >
                          <span className={cn('size-2 rounded-full', STATUS_DOT[st])} />
                          <span>{st}</span>
                        </button>
                      ))}
                    </PopoverContent>
                  </Popover>
                )}

                <Button
                  size="sm"
                  data-testid="toolbar-new-project-btn"
                  onClick={() => setCreatingProject((v) => !v)}
                  className="h-8 gap-1 rounded-lg px-2.5 text-xs"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>New project</span>
                </Button>
              </div>
            </header>

            {/* Main Project Body */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 lg:p-6">
                {/* Inline Create Project Card */}
                {creatingProject && (
                  <form
                    data-testid="create-project-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCreateProject();
                    }}
                    className="space-y-3 rounded-xl border border-primary/40 bg-surface/60 p-4 text-xs"
                  >
                    <div className="font-semibold text-foreground">New Project</div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <Input
                        autoFocus
                        required
                        data-testid="new-project-name-input"
                        value={newProjectName}
                        onChange={(e) => setNewProjectName(e.target.value)}
                        placeholder="Project name…"
                        className="h-8 bg-background text-xs"
                      />
                      <Input
                        value={newProjectOutcome}
                        onChange={(e) => setNewProjectOutcome(e.target.value)}
                        placeholder="Goal or outcome (optional)…"
                        className="h-8 bg-background text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setCreatingProject(false)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" data-testid="submit-new-project-btn">
                        Create project
                      </Button>
                    </div>
                  </form>
                )}

                {!selectedProject ? (
                  /* Clean Empty State (zero fake demo data) */
                  <div
                    data-testid="work-empty-state"
                    className="mx-auto my-10 flex max-w-lg flex-col items-center gap-4 rounded-2xl border border-border bg-surface/40 p-8 text-center"
                  >
                    <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <FolderKanban className="size-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-lg font-semibold text-foreground">
                        Start a project workspace
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Keep each project&apos;s tasks, notes, and workbenches together in one calm
                        place. Tasks you add here automatically stay in sync with Time &amp; Tasks.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => setCreatingProject(true)}
                      className="gap-1.5"
                    >
                      <Plus className="size-3.5" />
                      <span>Create your first project</span>
                    </Button>
                    {allWorkbenches.length > 0 && (
                      <div className="w-full border-t border-border/70 pt-4">
                        <div className="mb-2 text-xxs font-medium text-muted-foreground">
                          Or jump straight into a workbench
                        </div>
                        <div className="flex flex-wrap justify-center gap-1.5">
                          {allWorkbenches.slice(0, 6).map((wb) => (
                            <button
                              key={wb.id}
                              type="button"
                              onClick={() => onSelectTab(wb.id)}
                              className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                            >
                              {wb.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Calm Project Hero */}
                    <div className="space-y-1">
                      <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                        {selectedProject.name}
                      </h1>
                      {selectedProject.outcome && (
                        <p className="text-sm text-muted-foreground">{selectedProject.outcome}</p>
                      )}
                    </div>

                    {/* TAB 1: OVERVIEW (2 Clean Cards: Tasks + Workspace Summary) */}
                    {projectTab === 'overview' && (
                      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
                        {/* Left: Real PARA Tasks for this Project */}
                        <section
                          aria-label="Project tasks"
                          className="space-y-3 rounded-xl border border-border bg-surface/40 p-4"
                        >
                          <div className="flex items-center justify-between">
                            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Tasks ({openTasks.length})
                            </h2>
                            <button
                              type="button"
                              onClick={() => viewProps.navigateView('para-tasks')}
                              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                            >
                              <span>All tasks</span>
                              <ExternalLink className="size-3" />
                            </button>
                          </div>

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddTask();
                            }}
                            className="flex items-center gap-2"
                          >
                            <Input
                              data-testid="project-add-task-input"
                              value={newTaskTitle}
                              onChange={(e) => setNewTaskTitle(e.target.value)}
                              placeholder={`Add a task to ${selectedProject.name}…`}
                              className="h-9 flex-1 bg-background text-xs"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              variant="outline"
                              data-testid="project-add-task-btn"
                              className="h-9 px-3 text-xs"
                            >
                              Add
                            </Button>
                          </form>

                          {openTasks.length === 0 ? (
                            <p className="py-6 text-center text-xs text-muted-foreground">
                              No open tasks yet.
                            </p>
                          ) : (
                            <div className="divide-y divide-border/70 rounded-lg border border-border/80 bg-background">
                              {openTasks.map((task) => (
                                <div
                                  key={task.id}
                                  className="group flex items-center gap-3 px-3 py-2.5 text-sm"
                                >
                                  <Checkbox
                                    checked={false}
                                    aria-label={`Complete ${task.title}`}
                                    onCheckedChange={() => handleToggleTask(task.id)}
                                  />
                                  <span className="min-w-0 flex-1 truncate text-foreground">
                                    {task.title}
                                  </span>
                                  {task.deadline && (
                                    <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">
                                      {task.deadline}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    aria-label={`Delete ${task.title}`}
                                    onClick={() => handleDeleteTask(task.id)}
                                    className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          {completedTasks.length > 0 && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => setShowCompletedTasks((v) => !v)}
                                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              >
                                {showCompletedTasks ? (
                                  <ChevronDown className="size-3.5" />
                                ) : (
                                  <ChevronRight className="size-3.5" />
                                )}
                                <span>Completed ({completedTasks.length})</span>
                              </button>
                              {showCompletedTasks && (
                                <div className="mt-2 divide-y divide-border/60 rounded-lg border border-border/60 bg-background/60">
                                  {completedTasks.map((task) => (
                                    <div
                                      key={task.id}
                                      className="flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground"
                                    >
                                      <Checkbox
                                        checked
                                        aria-label={`Reopen ${task.title}`}
                                        onCheckedChange={() => handleToggleTask(task.id)}
                                      />
                                      <span className="min-w-0 flex-1 truncate line-through">
                                        {task.title}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </section>

                        {/* Right: Clean Project Summary, Notes & Pinned Tools */}
                        <aside className="flex flex-col gap-4">
                          {/* Pinned Tools */}
                          <div className="space-y-2.5 rounded-xl border border-border bg-surface/40 p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-foreground">Tools</span>
                              <button
                                type="button"
                                onClick={() => setProjectTab('tools')}
                                className="text-xxs text-muted-foreground hover:text-foreground"
                              >
                                Customize
                              </button>
                            </div>
                            {pinnedWorkbenches.length === 0 ? (
                              <p className="text-muted-foreground">
                                No tools pinned yet. Open the Tools tab to pin workbenches here.
                              </p>
                            ) : (
                              <div className="flex flex-col gap-1">
                                {pinnedWorkbenches.map((wb) => {
                                  const Icon = wb.icon;
                                  return (
                                    <button
                                      key={wb.id}
                                      type="button"
                                      onClick={() => onSelectTab(wb.id)}
                                      className="flex h-8 w-full items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 text-left text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-surface"
                                    >
                                      <Icon className="size-3.5 text-primary" />
                                      <span className="truncate">{wb.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* Linked Notes */}
                          <div className="space-y-2.5 rounded-xl border border-border bg-surface/40 p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-foreground">Notes</span>
                              <button
                                type="button"
                                onClick={() => void handleCreateProjectNote()}
                                className="inline-flex items-center gap-1 text-xxs text-primary hover:underline"
                              >
                                <Plus className="size-3" />
                                <span>New note</span>
                              </button>
                            </div>
                            {projectNotes.length === 0 ? (
                              <p className="text-muted-foreground">
                                No notes linked to this project yet.
                              </p>
                            ) : (
                              <div className="flex flex-col gap-1">
                                {projectNotes.slice(0, 4).map((note) => (
                                  <button
                                    key={note.id}
                                    type="button"
                                    onClick={() => viewProps.onOpenNote(note.id)}
                                    className="flex h-8 w-full items-center gap-2 rounded-lg bg-background px-2.5 text-left text-xs text-foreground hover:bg-surface"
                                  >
                                    <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{note.title}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Optional Project Details (Repo / Client / Goal) */}
                          <div className="space-y-2.5 rounded-xl border border-border bg-surface/40 p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-foreground">Details</span>
                              <ProjectDetailsEditor
                                project={selectedProject}
                                meta={currentMeta}
                                onSaveProject={(patch) =>
                                  handleUpdateProject(selectedProject.id, patch)
                                }
                                onSaveMeta={(patch) =>
                                  updateProjectMeta(selectedProject.id, patch)
                                }
                              />
                            </div>
                            <dl className="space-y-1.5 text-xs">
                              {currentMeta.repo && (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="flex items-center gap-1 text-muted-foreground">
                                    <GitBranch className="size-3" />
                                    <span>Repo</span>
                                  </dt>
                                  <dd className="truncate font-mono text-xxs text-foreground">
                                    {currentMeta.repo}
                                    {currentMeta.branch ? ` (${currentMeta.branch})` : ''}
                                  </dd>
                                </div>
                              )}
                              {currentMeta.client && (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="flex items-center gap-1 text-muted-foreground">
                                    <Link2 className="size-3" />
                                    <span>Client</span>
                                  </dt>
                                  <dd className="truncate text-foreground">{currentMeta.client}</dd>
                                </div>
                              )}
                              {selectedProject.deadline && (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-muted-foreground">Target date</dt>
                                  <dd className="tabular-nums text-foreground">
                                    {selectedProject.deadline}
                                  </dd>
                                </div>
                              )}
                              {!currentMeta.repo &&
                                !currentMeta.client &&
                                !selectedProject.deadline && (
                                  <p className="text-muted-foreground">
                                    Add a repo, client, or target date in Edit.
                                  </p>
                                )}
                            </dl>
                          </div>
                        </aside>
                      </div>
                    )}

                    {/* TAB 2: NOTES */}
                    {projectTab === 'notes' && (
                      <section className="space-y-3 rounded-xl border border-border bg-surface/40 p-4 text-xs">
                        <div className="flex items-center justify-between">
                          <h2 className="font-semibold text-foreground">
                            Notes for {selectedProject.name}
                          </h2>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleCreateProjectNote()}
                            className="h-7 gap-1 text-xs"
                          >
                            <Plus className="size-3.5" />
                            <span>New note</span>
                          </Button>
                        </div>
                        {projectNotes.length === 0 ? (
                          <p className="py-8 text-center text-muted-foreground">
                            No notes linked yet. Click <strong>New note</strong> to start writing.
                          </p>
                        ) : (
                          <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                            {projectNotes.map((note) => (
                              <button
                                key={note.id}
                                type="button"
                                onClick={() => viewProps.onOpenNote(note.id)}
                                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                                  <span className="truncate text-sm font-medium text-foreground">
                                    {note.title}
                                  </span>
                                </div>
                                <span className="shrink-0 text-xxs text-muted-foreground">
                                  Open
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </section>
                    )}

                    {/* TAB 3: TOOLS */}
                    {projectTab === 'tools' && (
                      <section className="space-y-4">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Wrench className="size-3.5" />
                          <span>
                            Pin the workbenches you use for <strong>{selectedProject.name}</strong>{' '}
                            so they appear on Overview.
                          </span>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {allWorkbenches.map((wb) => {
                            const Icon = wb.icon;
                            const pinned = currentMeta.pinnedToolIds.includes(wb.id);
                            return (
                              <div
                                key={wb.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface/40 p-3.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => onSelectTab(wb.id)}
                                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                >
                                  <Icon className="size-4 shrink-0 text-primary" />
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium text-foreground">
                                      {wb.label}
                                    </div>
                                    <div className="truncate text-xxs text-muted-foreground">
                                      {viewSectionLabel(wb) ?? 'Workbench'}
                                    </div>
                                  </div>
                                </button>
                                <Button
                                  size="icon-sm"
                                  variant={pinned ? 'secondary' : 'ghost'}
                                  title={pinned ? 'Unpin from project' : 'Pin to project'}
                                  aria-label={pinned ? `Unpin ${wb.label}` : `Pin ${wb.label}`}
                                  onClick={() => handleTogglePinWorkbench(wb.id)}
                                >
                                  {pinned ? (
                                    <PinOff className="size-3.5" />
                                  ) : (
                                    <Pin className="size-3.5" />
                                  )}
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ProjectDetailsEditor({
  project,
  meta,
  onSaveProject,
  onSaveMeta,
}: {
  project: ParaProject;
  meta: ProjectWorkspaceMeta;
  onSaveProject: (patch: Partial<ParaProject>) => void;
  onSaveMeta: (patch: Partial<ProjectWorkspaceMeta>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState(project.outcome);
  const [deadline, setDeadline] = useState(project.deadline ?? '');
  const [repo, setRepo] = useState(meta.repo ?? '');
  const [branch, setBranch] = useState(meta.branch ?? '');
  const [client, setClient] = useState(meta.client ?? '');

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setOutcome(project.outcome);
          setDeadline(project.deadline ?? '');
          setRepo(meta.repo ?? '');
          setBranch(meta.branch ?? '');
          setClient(meta.client ?? '');
        }
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className="text-xxs text-primary hover:underline">
          Edit
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2.5 p-3 text-xs">
        <div className="font-semibold text-foreground">Project Details</div>
        <label className="block space-y-1">
          <span className="text-xxs text-muted-foreground">Goal / Outcome</span>
          <Textarea
            rows={2}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            className="resize-none text-xs"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xxs text-muted-foreground">Repository</span>
          <Input
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="owner/repo"
            className="h-7 font-mono text-xs"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-xxs text-muted-foreground">Branch</span>
            <Input
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className="h-7 font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xxs text-muted-foreground">Target date</span>
            <Input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="h-7 text-xs"
            />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-xxs text-muted-foreground">Client / Team</span>
          <Input
            value={client}
            onChange={(e) => setClient(e.target.value)}
            placeholder="Optional"
            className="h-7 text-xs"
          />
        </label>
        <div className="flex justify-end gap-1.5 pt-1">
          <Button size="sm" variant="ghost" className="h-7" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="h-7"
            onClick={() => {
              onSaveProject({
                outcome: outcome.trim(),
                deadline: deadline.trim() || undefined,
              });
              onSaveMeta({
                repo: repo.trim() || undefined,
                branch: branch.trim() || undefined,
                client: client.trim() || undefined,
              });
              setOpen(false);
            }}
          >
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
