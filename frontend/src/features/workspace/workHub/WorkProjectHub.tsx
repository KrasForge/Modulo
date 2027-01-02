import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  ExternalLink,
  FileCode2,
  FileText,
  FolderKanban,
  GitBranch,
  Layers3,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Package,
  Plus,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import {
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Progress,
  Textarea,
  cn,
} from '@/ui';
import {
  PROJECT_STATUSES,
  newParaId,
  type ParaProject,
  type ParaTask,
  type ProjectStatus,
} from '../para';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { useParaStore } from '../useParaStore';
import { useServerWorkspaceStore } from '../useWorkspaceStore';
import { subTabOf, viewSectionLabel, type Lens, type ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import { HubViewPicker } from '../mobile/HubViewPicker';
import { usePhoneScreen } from '../mobile/phoneScreen';

export type ProjectLinkKind =
  | 'plan'
  | 'spec'
  | 'design'
  | 'artifact'
  | 'repo'
  | 'doc'
  | 'dashboard';

export interface ProjectLink {
  id: string;
  title: string;
  kind: ProjectLinkKind;
  viewId?: string;
  noteId?: number;
  url?: string;
  subtitle?: string;
}

export interface ProjectWorkspaceMeta {
  repo?: string;
  branch?: string;
  client?: string;
  pinnedToolIds: string[];
  links: ProjectLink[];
}

export interface WorkHubMetaStore {
  version: 1;
  byProjectId: Record<string, ProjectWorkspaceMeta>;
}

const EMPTY_META: WorkHubMetaStore = { version: 1, byProjectId: {} };

const VALID_LINK_KINDS = new Set<ProjectLinkKind>([
  'plan',
  'spec',
  'design',
  'artifact',
  'repo',
  'doc',
  'dashboard',
]);

const PROJECT_LINK_META: ReadonlyArray<{
  kind: ProjectLinkKind;
  label: string;
  icon: typeof FileText;
}> = [
  { kind: 'plan', label: 'Plan', icon: Compass },
  { kind: 'spec', label: 'Spec', icon: FileCode2 },
  { kind: 'design', label: 'Design', icon: Layers3 },
  { kind: 'artifact', label: 'Artifact', icon: Package },
  { kind: 'repo', label: 'Repo', icon: GitBranch },
  { kind: 'doc', label: 'Doc', icon: BookOpen },
  { kind: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
];

function linkMetaFor(kind: ProjectLinkKind) {
  return PROJECT_LINK_META.find((item) => item.kind === kind) ?? PROJECT_LINK_META[3];
}

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Allow shorthand owner/repo for repos handled separately
  }
  return null;
}

function repoExternalUrl(repo?: string): string | null {
  if (!repo) return null;
  const direct = safeExternalUrl(repo);
  if (direct) return direct;
  const trimmed = repo.trim().replace(/^\/+|\/+$/g, '');
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`;
  }
  return null;
}

function parseProjectLinks(raw: unknown): ProjectLink[] {
  if (!Array.isArray(raw)) return [];
  const out: ProjectLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<ProjectLink>;
    if (typeof rec.id !== 'string' || typeof rec.title !== 'string' || !rec.title.trim()) {
      continue;
    }
    const kind: ProjectLinkKind =
      typeof rec.kind === 'string' && VALID_LINK_KINDS.has(rec.kind as ProjectLinkKind)
        ? (rec.kind as ProjectLinkKind)
        : 'artifact';
    out.push({
      id: rec.id,
      title: rec.title.trim(),
      kind,
      viewId: typeof rec.viewId === 'string' && rec.viewId.trim() ? rec.viewId.trim() : undefined,
      noteId: typeof rec.noteId === 'number' && Number.isFinite(rec.noteId) ? rec.noteId : undefined,
      url: typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined,
      subtitle:
        typeof rec.subtitle === 'string' && rec.subtitle.trim() ? rec.subtitle.trim() : undefined,
    });
  }
  return out;
}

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
      links: parseProjectLinks(rec.links),
    };
  }
  return { version: 1, byProjectId: clean };
}

type ProjectTabId = 'overview' | 'artifacts' | 'notes';
type LinkTargetMode = 'url' | 'note' | 'view';

export interface WorkProjectHubProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
  drilledContent?: ReactNode;
}

const STATUS_DOT: Record<ProjectStatus, string> = {
  Active: 'bg-primary',
  Planning: 'bg-warning',
  Idea: 'bg-muted-foreground/60',
  'On Hold': 'bg-muted-foreground/50',
  Done: 'bg-success',
};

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

/**
 * Calm Work & Missions Hub:
 * - `Workspaces` dashboard at the top (Work Projects overview, Quick Workbenches, and Kit Workspaces)
 * - `Agent Runs` directly below `Workspaces` (`Missions | Live Runs | Triggers | Schedule`)
 * - `Projects` sidebar showing ONLY projects explicitly added to Work (`project.inWorkHub === true`)
 *   from Time & Tasks → Projects (or created directly here)
 * - Clean `Workbenches` sections underneath
 */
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
  const [showKitWorkspaces, setShowKitWorkspaces] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [addingLinkInline, setAddingLinkInline] = useState(false);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkKind, setLinkKind] = useState<ProjectLinkKind>('plan');
  const [linkTargetMode, setLinkTargetMode] = useState<LinkTargetMode>('url');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNoteId, setLinkNoteId] = useState<string>('');
  const [linkViewId, setLinkViewId] = useState<string>('');
  const [artifactKindFilter, setArtifactKindFilter] = useState<ProjectLinkKind | 'all'>('all');

  const isOnDashboard =
    activeTab.id === 'workspaces' || (activeTab.id === 'flight-deck' && !selectedProjectId);
  const isOnProject = activeTab.id === 'flight-deck' && Boolean(selectedProjectId);
  const isOnAgentRuns = AGENT_RUN_VIEW_IDS.has(activeTab.id);
  const ModeIcon = mode.icon ?? BriefcaseBusiness;

  // All non-archived PARA projects vs. projects explicitly pinned to Work & Missions
  const allParaProjects = useMemo(
    () => para.projects.filter((p) => !p.archivedAt),
    [para.projects],
  );
  const workProjects = useMemo(
    () => allParaProjects.filter((p) => p.inWorkHub === true),
    [allParaProjects],
  );
  const unpinnedParaProjects = useMemo(
    () => allParaProjects.filter((p) => !p.inWorkHub && p.status !== 'Done'),
    [allParaProjects],
  );
  const activeWorkProjects = useMemo(
    () => workProjects.filter((p) => p.status !== 'Done'),
    [workProjects],
  );
  const doneWorkProjects = useMemo(
    () => workProjects.filter((p) => p.status === 'Done'),
    [workProjects],
  );

  const selectedProject = useMemo(
    () => (selectedProjectId ? workProjects.find((p) => p.id === selectedProjectId) ?? null : null),
    [workProjects, selectedProjectId],
  );

  const availableAgentRunTabs = useMemo(
    () => AGENT_RUN_TABS.filter((item) => tabs.some((t) => t.id === item.id)),
    [tabs],
  );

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
    if (isOnDashboard || isOnProject || isOnAgentRuns) return null;
    for (const [sec, items] of workbenchSections) {
      if (items.some((t) => t.id === activeTab.id)) return sec;
    }
    return null;
  }, [isOnDashboard, isOnProject, isOnAgentRuns, workbenchSections, activeTab.id]);

  // Tasks for selected project (live from useParaStore)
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

  // Notes linked to selected project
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
    if (!selectedProject) return { pinnedToolIds: [], links: [] };
    const stored = metaStore.byProjectId[selectedProject.id];
    if (stored) return stored;
    return { pinnedToolIds: [], links: [] };
  }, [selectedProject, metaStore.byProjectId]);

  // Flat catalog of concrete studios/views for direct linking (unwraps TabGroups)
  const linkableViews = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ id: string; label: string; groupLabel?: string }> = [];
    for (const wb of allWorkbenches) {
      if (wb.groupMembers && wb.groupMembers.length > 0) {
        for (const member of [...wb.groupMembers, ...(wb.groupRecords ?? [])]) {
          if (seen.has(member.id)) continue;
          seen.add(member.id);
          out.push({ id: member.id, label: member.label, groupLabel: wb.label });
        }
      } else if (!seen.has(wb.id)) {
        seen.add(wb.id);
        out.push({ id: wb.id, label: wb.label, groupLabel: viewSectionLabel(wb) });
      }
    }
    return out;
  }, [allWorkbenches]);

  // Combined direct links: explicit project links + linked PARA resource URLs + repo shortcut
  const projectDirectLinks = useMemo(() => {
    if (!selectedProject) {
      return [] as Array<ProjectLink & { removable: boolean }>;
    }
    const items: Array<ProjectLink & { removable: boolean }> = currentMeta.links.map((l) => ({
      ...l,
      removable: true,
    }));
    const existingUrls = new Set(items.map((i) => i.url?.trim().toLowerCase()).filter(Boolean));
    const existingNoteIds = new Set(items.map((i) => i.noteId).filter((id): id is number => id !== undefined));

    for (const res of para.resources) {
      if (res.archivedAt || !res.projectIds.includes(selectedProject.id)) continue;
      if (res.url && !existingUrls.has(res.url.trim().toLowerCase())) {
        existingUrls.add(res.url.trim().toLowerCase());
        items.push({
          id: `para-res-${res.id}`,
          title: res.title,
          kind: /\b(plan|roadmap)\b/i.test(res.title)
            ? 'plan'
            : /\b(spec|rfc)\b/i.test(res.title)
              ? 'spec'
              : res.type === 'Reference'
                ? 'doc'
                : 'artifact',
          url: res.url,
          subtitle: res.type,
          removable: false,
        });
      } else if (
        res.noteId !== undefined &&
        !existingNoteIds.has(res.noteId) &&
        /\b(plan|roadmap|spec|rfc|architecture|design)\b/i.test(res.title)
      ) {
        existingNoteIds.add(res.noteId);
        items.push({
          id: `para-note-${res.id}`,
          title: res.title,
          kind: /\b(spec|rfc)\b/i.test(res.title)
            ? 'spec'
            : /\bdesign\b/i.test(res.title)
              ? 'design'
              : 'plan',
          noteId: res.noteId,
          subtitle: 'Note',
          removable: false,
        });
      }
    }

    const repoUrl = repoExternalUrl(currentMeta.repo);
    if (
      currentMeta.repo &&
      !items.some((i) => i.kind === 'repo') &&
      (!repoUrl || !existingUrls.has(repoUrl.toLowerCase()))
    ) {
      items.push({
        id: 'project-meta-repo',
        title: currentMeta.repo,
        kind: 'repo',
        url: repoUrl ?? currentMeta.repo,
        subtitle: currentMeta.branch ? `branch ${currentMeta.branch}` : 'Repository',
        removable: false,
      });
    }

    return items;
  }, [selectedProject, currentMeta, para.resources]);

  // Task stats map for Workspaces Dashboard cards
  const taskStatsByProject = useMemo(() => {
    const map = new Map<string, { total: number; done: number; open: number }>();
    for (const t of para.tasks) {
      if (t.archivedAt || !t.projectId) continue;
      const cur = map.get(t.projectId) ?? { total: 0, done: 0, open: 0 };
      cur.total += 1;
      if (t.status === 'Done') cur.done += 1;
      else cur.open += 1;
      map.set(t.projectId, cur);
    }
    return map;
  }, [para.tasks]);

  // --- Mutations ---

  const updateProjectMeta = (projectId: string, patch: Partial<ProjectWorkspaceMeta>) => {
    setMetaStore((prev) => {
      const existing = prev.byProjectId[projectId] ?? {
        pinnedToolIds: [],
        links: [],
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

  const openDashboard = () => {
    setSelectedProjectId(null);
    if (tabs.some((t) => t.id === 'workspaces')) onSelectTab('workspaces');
    else onSelectTab('flight-deck');
  };

  const openProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setProjectTab('overview');
    setAddingLinkInline(false);
    setArtifactKindFilter('all');
    resetLinkDraft();
    if (activeTab.id !== 'flight-deck') onSelectTab('flight-deck');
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
      inWorkHub: true,
    };
    setPara((prev) => ({ ...prev, projects: [project, ...prev.projects] }));
    setNewProjectName('');
    setNewProjectOutcome('');
    setCreatingProject(false);
    openProject(project.id);
  };

  const handleUpdateProject = (projectId: string, patch: Partial<ParaProject>) => {
    setPara((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, ...patch } : p)),
    }));
  };

  const handleRemoveFromWork = (projectId: string) => {
    handleUpdateProject(projectId, { inWorkHub: undefined });
    if (selectedProjectId === projectId) {
      setSelectedProjectId(null);
    }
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

  const handleCreateProjectPlanNote = async () => {
    if (!selectedProject) return;
    const created = await viewProps.data.createNote();
    if (!created) return;
    const title = `${selectedProject.name} — Plan`;
    await viewProps.data.updateNote(created.id, {
      title,
      content: `# ${title}\n\n${selectedProject.outcome ? `> ${selectedProject.outcome}\n\n` : ''}## Milestones\n\n- [ ] \n\n## Specs & Artifacts\n\n`,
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
    const newLink: ProjectLink = {
      id: newParaId('lnk'),
      title,
      kind: 'plan',
      noteId: created.id,
      subtitle: 'Project plan note',
    };
    updateProjectMeta(selectedProject.id, {
      links: [newLink, ...currentMeta.links],
    });
    viewProps.onOpenNote(created.id);
  };

  const resetLinkDraft = () => {
    setLinkTitle('');
    setLinkUrl('');
    setLinkNoteId('');
    setLinkViewId('');
  };

  const handleAddProjectLink = () => {
    if (!selectedProject) return;
    let title = linkTitle.trim();
    let nextLink: ProjectLink | null = null;

    if (linkTargetMode === 'url') {
      const url = linkUrl.trim();
      if (!url) return;
      if (!title) title = url.replace(/^https?:\/\//i, '').slice(0, 60);
      nextLink = {
        id: newParaId('lnk'),
        title,
        kind: linkKind,
        url,
      };
    } else if (linkTargetMode === 'note') {
      const noteNum = Number(linkNoteId);
      const note = viewProps.data.notes.find((n) => n.id === noteNum);
      if (!note) return;
      if (!title) title = note.title || 'Untitled note';
      nextLink = {
        id: newParaId('lnk'),
        title,
        kind: linkKind,
        noteId: note.id,
        subtitle: 'Note',
      };
    } else if (linkTargetMode === 'view') {
      const target = linkableViews.find((v) => v.id === linkViewId);
      if (!target) return;
      if (!title) title = target.label;
      nextLink = {
        id: newParaId('lnk'),
        title,
        kind: linkKind,
        viewId: target.id,
        subtitle: target.groupLabel ?? 'Workbench',
      };
    }

    if (!nextLink) return;
    updateProjectMeta(selectedProject.id, {
      links: [nextLink, ...currentMeta.links],
    });
    resetLinkDraft();
    setAddingLinkInline(false);
  };

  const handleRemoveProjectLink = (linkId: string) => {
    if (!selectedProject) return;
    updateProjectMeta(selectedProject.id, {
      links: currentMeta.links.filter((l) => l.id !== linkId),
    });
  };

  const openProjectLink = (link: ProjectLink) => {
    if (link.noteId !== undefined) {
      viewProps.onOpenNote(link.noteId);
      return;
    }
    if (link.viewId) {
      if (tabs.some((t) => t.id === link.viewId)) {
        onSelectTab(link.viewId);
      } else {
        viewProps.navigateView(link.viewId);
      }
    }
  };

  const canSubmitLinkDraft =
    (linkTargetMode === 'url' && linkUrl.trim().length > 0) ||
    (linkTargetMode === 'note' && linkNoteId.length > 0) ||
    (linkTargetMode === 'view' && linkViewId.length > 0);

  const totalOpenWorkTasks = useMemo(
    () =>
      activeWorkProjects.reduce(
        (sum, p) => sum + (taskStatsByProject.get(p.id)?.open ?? 0),
        0,
      ),
    [activeWorkProjects, taskStatsByProject],
  );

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

      {/* Calm Standard w-52 Left Sidebar */}
      <aside
        aria-label="Work & Missions navigation"
        className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex"
      >
        <button
          type="button"
          onClick={openDashboard}
          className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/50"
        >
          <ModeIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{mode.label}</span>
        </button>

        <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
          {/* Top-level Workspaces Dashboard & Agent Runs */}
          <div className="flex flex-col gap-0.5 border-b border-border pb-2">
            <button
              type="button"
              aria-current={isOnDashboard ? 'page' : undefined}
              data-testid="sidebar-top-workspaces-btn"
              onClick={openDashboard}
              className={cn(
                'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
                isOnDashboard
                  ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <LayoutGrid className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Workspaces</span>
            </button>

            {lens !== 'off-hours' && availableAgentRunTabs.length > 0 && (
              <button
                type="button"
                data-testid="sidebar-agent-runs-btn"
                aria-current={isOnAgentRuns ? 'page' : undefined}
                onClick={() => onSelectTab(availableAgentRunTabs[0].id)}
                className={cn(
                  'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
                  isOnAgentRuns
                    ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Workflow className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Agent Runs</span>
              </button>
            )}
          </div>

          {/* Section 1: Curated Work Projects (ONLY projects explicitly added to Work) */}
          <div>
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Projects
              </span>
              <button
                type="button"
                aria-label="New project"
                title="New work project"
                data-testid="sidebar-new-project-btn"
                onClick={() => {
                  setCreatingProject(true);
                  if (!isOnDashboard && !isOnProject) openDashboard();
                }}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            {activeWorkProjects.length === 0 ? (
              <button
                type="button"
                onClick={() => viewProps.navigateView('para-projects')}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3 shrink-0" />
                <span className="truncate">Add from Projects…</span>
              </button>
            ) : (
              <div className="flex flex-col gap-0.5" data-testid="sidebar-work-projects-list">
                {activeWorkProjects.map((project) => {
                  const selected = isOnProject && selectedProject?.id === project.id;
                  const count = taskStatsByProject.get(project.id)?.open ?? 0;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      aria-current={selected ? 'page' : undefined}
                      onClick={() => openProject(project.id)}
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

            {doneWorkProjects.length > 0 && (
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
                  <span>Completed ({doneWorkProjects.length})</span>
                </button>
                {showDoneProjects && (
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {doneWorkProjects.map((project) => {
                      const selected = isOnProject && selectedProject?.id === project.id;
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => openProject(project.id)}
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

          {/* Section 2: Clean Workbenches */}
          {workbenchSections.length > 0 && (
            <div className="border-t border-border pt-2.5">
              <div className="mb-1 px-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Workbenches
              </div>
              <div className="flex flex-col gap-1">
                {workbenchSections.map(([section, items]) => {
                  const defaultExpanded =
                    section === activeWorkbenchSection ||
                    section === 'Engineering & Lab' ||
                    section === 'Infrastructure & Ops' ||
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
                            const active =
                              !isOnDashboard && !isOnProject && activeTab.id === tab.id;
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
              </div>
            </div>
          )}
        </nav>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {isOnDashboard ? (
          /* WORKSPACES DASHBOARD */
          <div
            data-testid="workspaces-dashboard"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-foreground">Workspaces</span>
                <span className="rounded-full bg-surface-2 px-2 py-px text-xxs tabular-nums text-muted-foreground">
                  {activeWorkProjects.length} active · {totalOpenWorkTasks} open tasks
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => viewProps.navigateView('para-projects')}
                  className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
                >
                  <span>Browse all projects</span>
                  <ExternalLink className="size-3" />
                </Button>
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

            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 lg:p-6">
                {creatingProject && (
                  <form
                    data-testid="create-project-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCreateProject();
                    }}
                    className="space-y-3 rounded-xl border border-primary/40 bg-surface/60 p-4 text-xs"
                  >
                    <div className="font-semibold text-foreground">New Work Project</div>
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

                {/* Dashboard Section 1: Active Work Projects */}
                <section aria-label="Work projects" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Work Projects ({activeWorkProjects.length})
                    </h2>
                    {unpinnedParaProjects.length > 0 && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            data-testid="dashboard-pin-existing-btn"
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            <Plus className="size-3.5" />
                            <span>Add existing project ({unpinnedParaProjects.length})</span>
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-64 p-1.5 text-xs">
                          <div className="px-2 py-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                            From Time &amp; Tasks
                          </div>
                          <div className="max-h-56 overflow-y-auto">
                            {unpinnedParaProjects.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => handleUpdateProject(p.id, { inWorkHub: true })}
                                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2"
                              >
                                <span className="truncate font-medium text-foreground">
                                  {p.name}
                                </span>
                                <span className="shrink-0 text-xxs text-primary">Add</span>
                              </button>
                            ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                    )}
                  </div>

                  {activeWorkProjects.length === 0 ? (
                    <div
                      data-testid="work-empty-state"
                      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-surface/30 p-8 text-center"
                    >
                      <FolderKanban className="size-6 text-muted-foreground" />
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-foreground">
                          No projects pinned to Work yet
                        </div>
                        <p className="max-w-md text-xs text-muted-foreground">
                          Create a work project here, or click <strong>Add to Work</strong> on any
                          project in <strong>Time &amp; Tasks → Projects</strong> to put it in your
                          Work sidebar.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2 pt-1">
                        <Button
                          size="sm"
                          onClick={() => setCreatingProject(true)}
                          className="gap-1.5"
                        >
                          <Plus className="size-3.5" />
                          <span>New project</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => viewProps.navigateView('para-projects')}
                        >
                          Open Time &amp; Tasks Projects
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {activeWorkProjects.map((project) => {
                        const stats = taskStatsByProject.get(project.id) ?? {
                          total: 0,
                          done: 0,
                          open: 0,
                        };
                        const pct =
                          stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
                        return (
                          <button
                            key={project.id}
                            type="button"
                            data-testid={`dashboard-project-card-${project.id}`}
                            onClick={() => openProject(project.id)}
                            className="group flex flex-col gap-2.5 rounded-xl border border-border bg-surface/40 p-4 text-left transition-colors hover:border-primary/45 hover:bg-surface/70"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                                {project.name}
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface-2 px-2 py-px text-xxs text-muted-foreground">
                                <span
                                  className={cn(
                                    'size-1.5 rounded-full',
                                    STATUS_DOT[project.status],
                                  )}
                                />
                                {project.status}
                              </span>
                            </div>
                            {project.outcome && (
                              <p className="line-clamp-2 text-xs text-muted-foreground">
                                {project.outcome}
                              </p>
                            )}
                            <div className="mt-auto space-y-1 pt-1">
                              <div className="flex justify-between text-xxs text-muted-foreground">
                                <span>
                                  {stats.open} open · {stats.done} done
                                </span>
                                {stats.total > 0 && <span className="tabular-nums">{pct}%</span>}
                              </div>
                              {stats.total > 0 && <Progress value={pct} className="h-1" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Dashboard Section 2: Quick Workbenches */}
                {allWorkbenches.length > 0 && (
                  <section aria-label="Quick workbenches" className="space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Workbenches
                    </h2>
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {lens !== 'off-hours' && availableAgentRunTabs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSelectTab(availableAgentRunTabs[0].id)}
                          className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 p-3.5 text-left transition-colors hover:border-primary/45 hover:bg-surface/70"
                        >
                          <Workflow className="size-4 shrink-0 text-primary" />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-foreground">
                              Agent Runs
                            </div>
                            <div className="truncate text-xxs text-muted-foreground">
                              Missions, live runs, triggers &amp; schedule
                            </div>
                          </div>
                        </button>
                      )}
                      {allWorkbenches.map((wb) => {
                        const Icon = wb.icon;
                        return (
                          <button
                            key={wb.id}
                            type="button"
                            onClick={() => onSelectTab(wb.id)}
                            className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 p-3.5 text-left transition-colors hover:border-primary/45 hover:bg-surface/70"
                          >
                            <Icon className="size-4 shrink-0 text-primary" />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-foreground">
                                {wb.label}
                              </div>
                              <div className="truncate text-xxs text-muted-foreground">
                                {viewSectionLabel(wb) ?? 'Workbench'}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Dashboard Section 3: Collapsible Kit Workspaces (when drilled on `workspaces`) */}
                {activeTab.id === 'workspaces' && drilledContent && (
                  <section className="border-t border-border pt-4">
                    <button
                      type="button"
                      aria-expanded={showKitWorkspaces}
                      onClick={() => setShowKitWorkspaces((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                    >
                      {showKitWorkspaces ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                      <span>Workspace Templates &amp; Kits</span>
                    </button>
                    {showKitWorkspaces && (
                      <div className="mt-3 overflow-hidden rounded-xl border border-border bg-surface/30">
                        {drilledContent}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>
          </div>
        ) : !isOnProject ? (
          /* DRILLED WORKBENCH OR AGENT RUNS */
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
                    onClick={() => openProject(selectedProject.id)}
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
                    onClick={() => openProject(selectedProject.id)}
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
        ) : selectedProject ? (
          /* SELECTED WORK PROJECT VIEW */
          <>
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4">
              <div
                role="tablist"
                aria-label="Project sections"
                className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
              >
                {(
                  [
                    { id: 'overview', label: 'Overview' },
                    {
                      id: 'artifacts',
                      label: `Plans & Artifacts${projectDirectLinks.length ? ` (${projectDirectLinks.length})` : ''}`,
                    },
                    {
                      id: 'notes',
                      label: `Notes${projectNotes.length ? ` (${projectNotes.length})` : ''}`,
                    },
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

              <div className="flex items-center gap-2">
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

                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="remove-from-work-btn"
                  title="Remove from Work & Missions sidebar (keeps project in Time & Tasks)"
                  onClick={() => handleRemoveFromWork(selectedProject.id)}
                  className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                  <span className="hidden sm:inline">Remove from Work</span>
                </Button>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 lg:p-6">
                <div className="space-y-1">
                  <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                    {selectedProject.name}
                  </h1>
                  {selectedProject.outcome && (
                    <p className="text-sm text-muted-foreground">{selectedProject.outcome}</p>
                  )}
                </div>

                {projectTab === 'overview' && (
                  <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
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
                              <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} />
                              <button
                                type="button"
                                aria-label={`Delete ${task.title}`}
                                onClick={() => handleDeleteTask(task.id)}
                                className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 coarse:opacity-100"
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
                                  <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} done />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </section>

                    <aside className="flex flex-col gap-4">
                      <div
                        data-testid="project-overview-artifacts"
                        className="space-y-2.5 rounded-xl border border-border bg-surface/40 p-4 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            Plans &amp; Artifacts
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              data-testid="overview-add-artifact-toggle"
                              onClick={() => setAddingLinkInline((v) => !v)}
                              className="inline-flex items-center gap-0.5 text-xxs text-primary hover:underline"
                            >
                              <Plus className="size-3" />
                              <span>{addingLinkInline ? 'Close' : 'Add'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setProjectTab('artifacts')}
                              className="text-xxs text-muted-foreground hover:text-foreground"
                            >
                              Manage
                            </button>
                          </div>
                        </div>

                        {addingLinkInline && (
                          <form
                            data-testid="overview-add-artifact-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddProjectLink();
                            }}
                            className="space-y-2 rounded-lg border border-border bg-background p-2.5"
                          >
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label="Link kind"
                                value={linkKind}
                                onChange={(e) => setLinkKind(e.target.value as ProjectLinkKind)}
                                className="h-7 rounded-md border border-border bg-surface px-1.5 text-xs text-foreground"
                              >
                                {PROJECT_LINK_META.map((m) => (
                                  <option key={m.kind} value={m.kind}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                              <div
                                role="group"
                                aria-label="Link destination type"
                                className="inline-flex flex-1 rounded-md border border-border bg-surface/50 p-0.5 text-[11px]"
                              >
                                {(
                                  [
                                    { id: 'url', label: 'URL' },
                                    { id: 'note', label: 'Note' },
                                    { id: 'view', label: 'Studio' },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setLinkTargetMode(opt.id)}
                                    className={cn(
                                      'flex-1 rounded px-1.5 py-0.5 font-medium transition-colors',
                                      linkTargetMode === opt.id
                                        ? 'bg-background text-foreground shadow-xs'
                                        : 'text-muted-foreground hover:text-foreground',
                                    )}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <Input
                              aria-label="Artifact title"
                              value={linkTitle}
                              onChange={(e) => setLinkTitle(e.target.value)}
                              placeholder="Label (e.g. Architecture Plan, CAD Rev B)…"
                              className="h-7 bg-background text-xs"
                            />

                            {linkTargetMode === 'url' && (
                              <Input
                                aria-label="Artifact URL or path"
                                value={linkUrl}
                                onChange={(e) => setLinkUrl(e.target.value)}
                                placeholder="https://… or artifact path"
                                className="h-7 bg-background font-mono text-xs"
                              />
                            )}
                            {linkTargetMode === 'note' && (
                              <select
                                aria-label="Target note"
                                value={linkNoteId}
                                onChange={(e) => setLinkNoteId(e.target.value)}
                                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                              >
                                <option value="">Select a note…</option>
                                {viewProps.data.notes.map((n) => (
                                  <option key={n.id} value={String(n.id)}>
                                    {n.title || `Note #${n.id}`}
                                  </option>
                                ))}
                              </select>
                            )}
                            {linkTargetMode === 'view' && (
                              <select
                                aria-label="Target studio or workbench"
                                value={linkViewId}
                                onChange={(e) => setLinkViewId(e.target.value)}
                                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                              >
                                <option value="">Select a studio…</option>
                                {linkableViews.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.groupLabel ? `${v.groupLabel} — ${v.label}` : v.label}
                                  </option>
                                ))}
                              </select>
                            )}

                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => {
                                  resetLinkDraft();
                                  setAddingLinkInline(false);
                                }}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="submit"
                                size="sm"
                                disabled={!canSubmitLinkDraft}
                                data-testid="overview-submit-artifact-btn"
                                className="h-7 px-2.5 text-xs"
                              >
                                Add link
                              </Button>
                            </div>
                          </form>
                        )}

                        {projectDirectLinks.length === 0 ? (
                          <div className="space-y-2.5">
                            <p className="text-muted-foreground">
                              Link this project&apos;s plan, specs, designs, or artifacts for
                              one-click access.
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-testid="overview-new-plan-note-btn"
                                onClick={() => void handleCreateProjectPlanNote()}
                                className="h-7 gap-1 px-2 text-xs"
                              >
                                <Compass className="size-3" />
                                <span>New plan note</span>
                              </Button>
                              {!addingLinkInline && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setAddingLinkInline(true)}
                                  className="h-7 gap-1 px-2 text-xs"
                                >
                                  <Plus className="size-3" />
                                  <span>Add link</span>
                                </Button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1" data-testid="overview-artifacts-list">
                            {projectDirectLinks.map((link) => {
                              const meta = linkMetaFor(link.kind);
                              const Icon = meta.icon;
                              const extHref = safeExternalUrl(link.url);
                              const rowClass =
                                'group flex min-h-8 w-full items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/40 hover:bg-surface';

                              const content = (
                                <>
                                  <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate font-medium text-foreground">
                                      {link.title}
                                    </div>
                                    {link.subtitle && (
                                      <div className="truncate text-[10px] text-muted-foreground">
                                        {link.subtitle}
                                      </div>
                                    )}
                                  </div>
                                  <span className="shrink-0 rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                                    {meta.label}
                                  </span>
                                  {extHref && (
                                    <ExternalLink
                                      className="size-3 shrink-0 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                  )}
                                </>
                              );

                              return (
                                <div key={link.id} className="group/item flex items-center gap-1">
                                  {extHref ? (
                                    <a
                                      href={extHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={rowClass}
                                    >
                                      {content}
                                    </a>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openProjectLink(link)}
                                      className={rowClass}
                                    >
                                      {content}
                                    </button>
                                  )}
                                  {link.removable && (
                                    <button
                                      type="button"
                                      aria-label={`Remove ${link.title}`}
                                      onClick={() => handleRemoveProjectLink(link.id)}
                                      className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/item:opacity-100 coarse:opacity-100"
                                    >
                                      <Trash2 className="size-3" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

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
                            <span className="shrink-0 text-xxs text-muted-foreground">Open</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {projectTab === 'artifacts' && (
                  <section
                    data-testid="project-artifacts-tab"
                    className="space-y-4 rounded-xl border border-border bg-surface/40 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-semibold text-foreground">
                          Plans &amp; Artifacts for {selectedProject.name}
                        </h2>
                        <p className="text-muted-foreground">
                          Direct links to the project plan, specs, CAD/design files, notes, studios,
                          and live dashboards shown on Overview.
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleCreateProjectPlanNote()}
                        className="h-8 gap-1.5 text-xs"
                      >
                        <Compass className="size-3.5" />
                        <span>New plan note</span>
                      </Button>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleAddProjectLink();
                      }}
                      className="grid gap-2 rounded-xl border border-border bg-background p-3 md:grid-cols-[120px_165px_minmax(0,1fr)_minmax(0,1.2fr)_auto]"
                    >
                      <select
                        aria-label="Artifact kind"
                        value={linkKind}
                        onChange={(e) => setLinkKind(e.target.value as ProjectLinkKind)}
                        className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                      >
                        {PROJECT_LINK_META.map((m) => (
                          <option key={m.kind} value={m.kind}>
                            {m.label}
                          </option>
                        ))}
                      </select>

                      <div
                        role="group"
                        aria-label="Artifact target type"
                        className="inline-flex h-8 rounded-md border border-border bg-surface/50 p-0.5 text-xs"
                      >
                        {(
                          [
                            { id: 'url', label: 'URL' },
                            { id: 'note', label: 'Note' },
                            { id: 'view', label: 'Studio' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setLinkTargetMode(opt.id)}
                            className={cn(
                              'flex-1 rounded px-2 font-medium transition-colors',
                              linkTargetMode === opt.id
                                ? 'bg-background text-foreground shadow-xs'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <Input
                        aria-label="New link title"
                        value={linkTitle}
                        onChange={(e) => setLinkTitle(e.target.value)}
                        placeholder="Title (e.g. v2 Architecture Spec)…"
                        className="h-8 bg-background text-xs"
                      />

                      {linkTargetMode === 'url' && (
                        <Input
                          aria-label="New link URL"
                          value={linkUrl}
                          onChange={(e) => setLinkUrl(e.target.value)}
                          placeholder="https://… or artifact path"
                          className="h-8 bg-background font-mono text-xs"
                        />
                      )}
                      {linkTargetMode === 'note' && (
                        <select
                          aria-label="Select workspace note"
                          value={linkNoteId}
                          onChange={(e) => setLinkNoteId(e.target.value)}
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">Select a note…</option>
                          {viewProps.data.notes.map((n) => (
                            <option key={n.id} value={String(n.id)}>
                              {n.title || `Note #${n.id}`}
                            </option>
                          ))}
                        </select>
                      )}
                      {linkTargetMode === 'view' && (
                        <select
                          aria-label="Select workbench studio"
                          value={linkViewId}
                          onChange={(e) => setLinkViewId(e.target.value)}
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">Select a studio…</option>
                          {linkableViews.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.groupLabel ? `${v.groupLabel} — ${v.label}` : v.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <Button
                        type="submit"
                        size="sm"
                        disabled={!canSubmitLinkDraft}
                        className="h-8 gap-1 px-3 text-xs"
                      >
                        <Plus className="size-3.5" />
                        <span>Add</span>
                      </Button>
                    </form>

                    {projectDirectLinks.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {(['all', ...PROJECT_LINK_META.map((m) => m.kind)] as const).map((k) => {
                          const count =
                            k === 'all'
                              ? projectDirectLinks.length
                              : projectDirectLinks.filter((l) => l.kind === k).length;
                          if (k !== 'all' && count === 0) return null;
                          const label = k === 'all' ? 'All' : linkMetaFor(k).label;
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setArtifactKindFilter(k)}
                              className={cn(
                                'rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                                artifactKindFilter === k
                                  ? 'bg-primary/15 text-primary'
                                  : 'bg-background text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {label} ({count})
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {projectDirectLinks.length === 0 ? (
                      <p className="py-8 text-center text-muted-foreground">
                        No plans or artifacts linked yet. Add a URL, Modulo note, or workbench
                        studio above.
                      </p>
                    ) : (
                      <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                        {projectDirectLinks
                          .filter(
                            (l) => artifactKindFilter === 'all' || l.kind === artifactKindFilter,
                          )
                          .map((link) => {
                            const meta = linkMetaFor(link.kind);
                            const Icon = meta.icon;
                            const extHref = safeExternalUrl(link.url);
                            const destination =
                              link.url ??
                              (link.noteId !== undefined
                                ? 'Modulo Note'
                                : link.subtitle ?? 'Studio');
                            return (
                              <div
                                key={link.id}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                {extHref ? (
                                  <a
                                    href={extHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex min-w-0 flex-1 items-center gap-3 text-left hover:text-primary"
                                  >
                                    <Icon className="size-4 shrink-0 text-primary" />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-sm font-medium text-foreground">
                                        {link.title}
                                      </div>
                                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                                        {destination}
                                      </div>
                                    </div>
                                    <span className="shrink-0 rounded bg-surface-2 px-2 py-0.5 text-[11px] text-muted-foreground">
                                      {meta.label}
                                    </span>
                                    <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openProjectLink(link)}
                                    className="flex min-w-0 flex-1 items-center gap-3 text-left hover:text-primary"
                                  >
                                    <Icon className="size-4 shrink-0 text-primary" />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-sm font-medium text-foreground">
                                        {link.title}
                                      </div>
                                      <div className="truncate text-[11px] text-muted-foreground">
                                        {destination}
                                      </div>
                                    </div>
                                    <span className="shrink-0 rounded bg-surface-2 px-2 py-0.5 text-[11px] text-muted-foreground">
                                      {meta.label}
                                    </span>
                                  </button>
                                )}
                                {link.removable && (
                                  <button
                                    type="button"
                                    aria-label={`Delete link ${link.title}`}
                                    onClick={() => handleRemoveProjectLink(link.id)}
                                    className="rounded p-1.5 text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>
          </>
        ) : null}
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
