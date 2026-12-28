import { useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Box,
  BriefcaseBusiness,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  LayoutGrid,
  Link2,
  List,
  Map as MapIcon,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Badge, Button, Checkbox, Combobox, Input, Progress, Textarea, cn } from '@/ui';
import {
  Choice,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  LinkOut,
  ListRow,
  ListRows,
  Panel,
  RecordSheet,
  SearchInput,
  StatusBadge,
  ViewShell,
  type StatusVariant,
} from '../../features/workspace/viewkit';
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import {
  AREA_FOCUS,
  AREA_HEALTH,
  PRIORITIES,
  PROJECT_STATUSES,
  RESOURCE_STATUSES,
  RESOURCE_TYPES,
  isoDay,
  newParaId,
  projectsForArea,
  type ParaArea,
  type ParaData,
  type ParaProject,
  type ParaResource,
} from '../../features/workspace/para';
import { AREA_CHECKLIST_HEALTH, newRequirement, requirementsFor, withRequirements } from './areaRequirements';
import { focusMinutesFor, formatMinutes, useFocusSessions } from '../../features/workspace/focusSessions';
import { useParaStore } from '../../features/workspace/useParaStore';
import { AREA_ICON_OPTIONS } from './paraAreaIcons';
import { AreaIcon } from './AreaIcon';
import { NoteMarkdown } from '../../features/notes/rendering/NoteMarkdown';
import { restoreArchived, type ArchiveKind } from './paraArchive';

const archiveNow = () => new Date().toISOString();

const PROJECT_TONE: Record<string, StatusVariant> = {
  idea: 'outline',
  planning: 'warning',
  active: 'info',
  'on hold': 'warning',
  done: 'success',
};

const PROJECT_STATUS_DOT: Record<ParaProject['status'], string> = {
  Active: 'bg-primary',
  Planning: 'bg-warning',
  Idea: 'bg-muted-foreground/60',
  'On Hold': 'bg-muted-foreground/50',
  Done: 'bg-success',
};

const AREA_TONE: Record<string, StatusVariant> = {
  'on fire': 'destructive',
  rebuilding: 'warning',
  messy: 'warning',
  growing: 'info',
  'under control': 'success',
  optimal: 'success',
};

const RESOURCE_TONE: Record<string, StatusVariant> = {
  inbox: 'warning',
  queued: 'info',
  'in progress': 'info',
  evergreen: 'success',
};

const PRIORITY_TEXT: Record<ParaProject['priority'], string> = {
  P1: 'text-destructive font-semibold',
  P2: 'text-warning font-medium',
  P3: 'text-muted-foreground',
  P4: 'text-muted-foreground/70',
};

const emptyProject = (): ParaProject => ({
  id: newParaId('project'),
  name: '',
  outcome: '',
  status: 'Active',
  areaIds: [],
  priority: 'P3',
});

const emptyArea = (): ParaArea => ({
  id: newParaId('area'),
  name: '',
  category: 'Uncategorized',
  focus: 'Maintain',
  health: 'Growing',
  vision: '',
});

const emptyResource = (): ParaResource => ({
  id: newParaId('resource'),
  title: '',
  type: 'Note',
  status: 'Inbox',
  projectIds: [],
  areaIds: [],
});

const areaOptions = (areas: ParaArea[]) =>
  areas.map((area) => ({ value: area.id, label: area.name || 'Untitled area' }));

const projectOptions = (projects: ParaProject[]) =>
  projects.map((project) => ({ value: project.id, label: project.name || 'Untitled project' }));

function shortDate(iso: string): string {
  const parsed = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

// ── Projects ─────────────────────────────────────────────────────────────────

function ProjectFields({
  draft,
  setDraft,
  areas,
}: {
  draft: ParaProject;
  setDraft: (next: ParaProject) => void;
  areas: ParaArea[];
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <FieldGroup legend="Outcome" columns={1} contentClassName="gap-y-4">
        <Field label="Name" layout="stacked">
          <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Field label="Definition of done" hint="What must be true for this project to be finished?" layout="stacked">
          <Textarea
            rows={3}
            value={draft.outcome}
            onChange={(event) => setDraft({ ...draft, outcome: event.target.value })}
          />
        </Field>
        <Field label="Notes" hint="Context, plans, specs and reference material." layout="stacked">
          <Textarea
            rows={6}
            value={draft.notes ?? ''}
            onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })}
            className="font-mono text-xs"
          />
        </Field>
      </FieldGroup>
      <FieldGroup legend="Commitment" columns={2} contentClassName="gap-y-4">
        <Choice
          label="Status"
          value={draft.status}
          options={PROJECT_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as ParaProject['status'] })}
          layout="stacked"
        />
        <Choice
          label="Priority"
          value={draft.priority}
          options={PRIORITIES}
          onChange={(priority) => setDraft({ ...draft, priority: priority as ParaProject['priority'] })}
          layout="stacked"
        />
        <Choice
          label="Area"
          value={draft.areaIds[0] ?? ''}
          clearable
          clearLabel="No area"
          placeholder="No area"
          options={areaOptions(areas)}
          onChange={(areaId) => setDraft({ ...draft, areaIds: areaId ? [areaId] : [] })}
          layout="stacked"
        />
        <Field label="Deadline" hint="A consequence date, not a wish." layout="stacked">
          <Input
            type="date"
            value={draft.deadline ?? ''}
            onChange={(event) => setDraft({ ...draft, deadline: event.target.value || undefined })}
          />
        </Field>
      </FieldGroup>
    </div>
  );
}

export function ParaProjectsView() {
  const [data, persist] = useParaStore();
  const focusSessions = useFocusSessions().value;
  const [draft, setDraft] = useState(emptyProject);
  const [quickName, setQuickName] = useState('');
  const [quickArea, setQuickArea] = useState('');
  const [quickPriority, setQuickPriority] = useState<ParaProject['priority']>('P3');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [areaFilter, setAreaFilter] = useState('');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [openId, setOpenId] = useState<string | null>(null);
  const today = isoDay();

  const areas = useMemo(() => data.areas.filter((area) => !area.archivedAt), [data.areas]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name || 'Untitled area'])), [areas]);
  const projects = useMemo(() => data.projects.filter((project) => !project.archivedAt), [data.projects]);
  const liveTasks = useMemo(() => data.tasks.filter((task) => !task.archivedAt), [data.tasks]);

  const taskStatsByProject = useMemo(() => {
    const map = new Map<string, { total: number; done: number; next: number }>();
    for (const t of liveTasks) {
      if (!t.projectId) continue;
      const cur = map.get(t.projectId) ?? { total: 0, done: 0, next: 0 };
      cur.total += 1;
      if (t.status === 'Done') cur.done += 1;
      if (t.status === 'Next') cur.next += 1;
      map.set(t.projectId, cur);
    }
    return map;
  }, [liveTasks]);

  const scopedProjects = useMemo(
    () => (areaFilter ? projects.filter((p) => p.areaIds.includes(areaFilter)) : projects),
    [projects, areaFilter],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scopedProjects
      .filter((project) => {
        if (status !== 'all' && project.status !== status) return false;
        if (!needle) return true;
        const areaText = project.areaIds.map((id) => areaById.get(id) ?? '').join(' ');
        return `${project.name} ${project.outcome} ${project.priority} ${areaText}`.toLowerCase().includes(needle);
      })
      .sort(
        (a, b) =>
          (a.status === 'Done' ? 1 : 0) - (b.status === 'Done' ? 1 : 0) ||
          a.priority.localeCompare(b.priority) ||
          (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'),
      );
  }, [scopedProjects, query, status, areaById]);

  const add = () => {
    if (!draft.name.trim()) return;
    persist((current) => ({ ...current, projects: [{ ...draft, name: draft.name.trim() }, ...current.projects] }));
    setDraft(emptyProject());
  };

  const quickAdd = (event: FormEvent) => {
    event.preventDefault();
    const name = quickName.trim();
    if (!name) return;
    const areaId = quickArea || areaFilter;
    persist((current) => ({
      ...current,
      projects: [
        {
          id: newParaId('project'),
          name,
          outcome: '',
          status: status !== 'all' && status !== 'Done' ? (status as ParaProject['status']) : 'Active',
          areaIds: areaId ? [areaId] : [],
          priority: quickPriority,
        },
        ...current.projects,
      ],
    }));
    setQuickName('');
  };

  const save = (next: ParaProject) =>
    persist((current) => ({
      ...current,
      projects: current.projects.map((project) => (project.id === next.id ? next : project)),
    }));

  const toggleWorkHub = (project: ParaProject) =>
    save({ ...project, inWorkHub: project.inWorkHub ? undefined : true });

  const archive = (id: string) => {
    persist((current) => ({
      ...current,
      projects: current.projects.map((project) =>
        project.id === id ? { ...project, archivedAt: archiveNow() } : project,
      ),
    }));
    setOpenId(null);
  };

  const open = projects.find((project) => project.id === openId) ?? null;
  const openTasks = useMemo(
    () => (open ? liveTasks.filter((t) => t.projectId === open.id) : []),
    [open, liveTasks],
  );

  return (
    <ViewShell
      title="Projects"
      icon={FolderKanban}
      actions={
        <PopoverEditor title="Add project">
          <ProjectFields draft={draft} setDraft={setDraft} areas={areas} />
          <Button onClick={add} disabled={!draft.name.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add project
          </Button>
        </PopoverEditor>
      }
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Inline Quick-Add */}
        <form onSubmit={quickAdd} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
          <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Quick add project"
            value={quickName}
            onChange={(e) => setQuickName(e.target.value)}
            placeholder="Start a project outcome and press Enter…"
            className="h-8 min-w-48 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
          />
          {areas.length > 0 && (
            <Combobox
              aria-label="Quick add project area"
              value={quickArea}
              onValueChange={setQuickArea}
              options={[{ value: '', label: 'No area' }, ...areaOptions(areas)]}
              placeholder="Area"
              searchPlaceholder="Search areas…"
              className="h-7 min-w-28 max-w-44 px-2 text-xs"
            />
          )}
          <Combobox
            aria-label="Quick add project priority"
            value={quickPriority}
            onValueChange={(next) => setQuickPriority(next as ParaProject['priority'])}
            options={PRIORITIES.map((p) => ({ value: p, label: p }))}
            searchable={false}
            className="h-7 w-16 px-2 text-xs"
            contentClassName="min-w-[6rem]"
          />
          <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!quickName.trim()}>
            Add
          </Button>
        </form>

        {/* Single-Row Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter projects by status" className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/60 p-0.5">
            {[{ value: 'all', label: 'All' }, ...PROJECT_STATUSES.map((s) => ({ value: s, label: s }))].map((item) => {
              const count = item.value === 'all' ? scopedProjects.length : scopedProjects.filter((p) => p.status === item.value).length;
              const active = status === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatus(item.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors',
                    active ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn('tabular-nums text-xxs', active ? 'text-primary' : 'text-muted-foreground/80')}>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Search…" label="Search projects" className="w-40 sm:w-48" />
            {areas.length > 0 && (
              <Combobox
                aria-label="Filter projects by area"
                value={areaFilter}
                onValueChange={setAreaFilter}
                options={[{ value: '', label: 'All areas' }, ...areaOptions(areas)]}
                placeholder="All areas"
                searchPlaceholder="Search areas…"
                className="h-8 min-w-32 max-w-44 px-2.5 text-xs"
              />
            )}
            <div role="group" aria-label="Project layout" className="inline-flex rounded-md border border-border bg-surface/60 p-0.5">
              <button
                type="button"
                aria-label="Grid layout"
                aria-pressed={layout === 'grid'}
                onClick={() => setLayout('grid')}
                className={cn('rounded p-1.5 transition-colors', layout === 'grid' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
              >
                <LayoutGrid className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="List layout"
                aria-pressed={layout === 'list'}
                onClick={() => setLayout('list')}
                className={cn('rounded p-1.5 transition-colors', layout === 'list' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
              >
                <List className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {areaFilter && (
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setAreaFilter('')}
              className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary hover:bg-primary/15"
            >
              {areaById.get(areaFilter)}
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={FolderKanban}
              title={projects.length === 0 ? 'No active projects' : 'No projects match'}
              description={
                projects.length === 0
                  ? 'Type a finite project outcome above and press Enter.'
                  : 'Try another search, area, or status filter.'
              }
            />
          </div>
        ) : layout === 'grid' ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((project) => {
              const stats = taskStatsByProject.get(project.id) ?? { total: 0, done: 0, next: 0 };
              const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
              const stalled = project.status === 'Active' && stats.next === 0;
              const overdue = Boolean(project.deadline && project.deadline < today && project.status !== 'Done');
              const focusMin = focusMinutesFor(focusSessions, { projectId: project.id });
              const areaLabel = project.areaIds[0] ? areaById.get(project.areaIds[0]) : undefined;
              return (
                <div
                  key={project.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setOpenId(project.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setOpenId(project.id);
                    }
                  }}
                  className="group flex min-w-0 cursor-pointer flex-col gap-3.5 rounded-xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/45 hover:bg-card/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-snug text-foreground group-hover:text-primary">
                      {project.name}
                    </h3>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className={cn('text-xxs tabular-nums', PRIORITY_TEXT[project.priority])}>
                        {project.priority}
                      </span>
                      <button
                        type="button"
                        data-testid={`project-work-toggle-${project.id}`}
                        aria-pressed={Boolean(project.inWorkHub)}
                        aria-label={project.inWorkHub ? `Remove ${project.name} from Work & Missions` : `Add ${project.name} to Work & Missions`}
                        title={project.inWorkHub ? 'In Work & Missions — click to remove' : 'Add to Work & Missions'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleWorkHub(project);
                        }}
                        className={cn(
                          'inline-flex size-7 items-center justify-center rounded-md transition-all',
                          project.inWorkHub
                            ? 'bg-primary/10 text-primary hover:bg-primary/15'
                            : 'text-muted-foreground/50 hover:bg-muted hover:text-foreground group-hover:text-muted-foreground',
                        )}
                      >
                        <BriefcaseBusiness className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {project.outcome && (
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {project.outcome}
                    </p>
                  )}

                  {stats.total > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xxs text-muted-foreground">
                        <span className="tabular-nums">{stats.done}/{stats.total} tasks</span>
                        <span className="tabular-nums">{pct}%</span>
                      </div>
                      <Progress value={pct} className="h-1" />
                    </div>
                  )}

                  <div className="mt-auto flex items-center justify-between gap-3 border-t border-border/50 pt-3 text-xxs text-muted-foreground">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn('size-1.5 shrink-0 rounded-full', PROJECT_STATUS_DOT[project.status])}
                        aria-hidden="true"
                      />
                      <span className="font-medium text-foreground/80">{project.status}</span>
                      {stalled && (
                        <span className="text-warning" title="Active project with no next action">
                          · Stalled
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {areaLabel && <span className="max-w-28 truncate">{areaLabel}</span>}
                      {project.deadline && (
                        <span className={cn('inline-flex items-center gap-1 tabular-nums', overdue && 'font-medium text-destructive')}>
                          <Calendar className="size-3" aria-hidden="true" />
                          {shortDate(project.deadline)}
                        </span>
                      )}
                      {focusMin > 0 && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="size-3" aria-hidden="true" />
                          {formatMinutes(focusMin)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
            {filtered.map((project) => {
              const stats = taskStatsByProject.get(project.id) ?? { total: 0, done: 0, next: 0 };
              const stalled = project.status === 'Active' && stats.next === 0;
              const overdue = Boolean(project.deadline && project.deadline < today && project.status !== 'Done');
              const areaLabel = project.areaIds[0] ? areaById.get(project.areaIds[0]) : undefined;
              return (
                <li key={project.id} className="group flex items-center gap-2 px-4 py-3 transition-colors hover:bg-muted/35">
                  <button
                    type="button"
                    onClick={() => setOpenId(project.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      className={cn('size-2 shrink-0 rounded-full', PROJECT_STATUS_DOT[project.status])}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{project.name}</p>
                      {(project.outcome || areaLabel) && (
                        <p className="mt-0.5 truncate text-xxs text-muted-foreground">
                          {[areaLabel, project.outcome].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-xxs text-muted-foreground">
                      {stats.total > 0 && (
                        <span className="tabular-nums">{stats.done}/{stats.total}</span>
                      )}
                      {stalled && <span className="text-warning">Stalled</span>}
                      {project.deadline && (
                        <span className={cn('tabular-nums', overdue && 'font-medium text-destructive')}>
                          {shortDate(project.deadline)}
                        </span>
                      )}
                      <span className="hidden sm:inline">{project.status}</span>
                      <span className={cn('w-6 text-right tabular-nums', PRIORITY_TEXT[project.priority])}>{project.priority}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    data-testid={`project-work-toggle-list-${project.id}`}
                    aria-pressed={Boolean(project.inWorkHub)}
                    aria-label={project.inWorkHub ? `Remove ${project.name} from Work & Missions` : `Add ${project.name} to Work & Missions`}
                    title={project.inWorkHub ? 'In Work & Missions — click to remove' : 'Add to Work & Missions'}
                    onClick={() => toggleWorkHub(project)}
                    className={cn(
                      'inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-all',
                      project.inWorkHub
                        ? 'bg-primary/10 text-primary hover:bg-primary/15'
                        : 'text-muted-foreground/50 hover:bg-muted hover:text-foreground group-hover:text-muted-foreground',
                    )}
                  >
                    <BriefcaseBusiness className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <ArchivedPanel type="Project" />
      </div>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        contentClassName="sm:w-[min(94vw,760px)]"
        title={open?.name ?? ''}
        subtitle={open ? `${open.status} · ${open.priority}` : undefined}
        badges={open && <StatusBadge status={open.status} overrides={PROJECT_TONE} />}
        renderEdit={(current, setCurrent) => (
          <ProjectFields draft={current} setDraft={setCurrent} areas={areas} />
        )}
        onSave={save}
        actions={
          open && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={open.inWorkHub ? 'secondary' : 'outline'}
                onClick={() => toggleWorkHub(open)}
              >
                <BriefcaseBusiness className="size-4" aria-hidden="true" />
                {open.inWorkHub ? 'In Work' : 'Add to Work'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => archive(open.id)}>
                <Archive className="size-4" aria-hidden="true" />
                Archive
              </Button>
            </div>
          )
        }
      >
        {open && (
          <div className="space-y-5">
            <FactGrid>
              <Fact label="Definition of done" value={open.outcome} wide emphasis />
              <Fact label="Priority" value={open.priority} />
              <Fact label="Deadline" value={open.deadline} placeholder="No deadline" />
              <Fact
                label="Focus time"
                value={
                  focusMinutesFor(focusSessions, { projectId: open.id })
                    ? formatMinutes(focusMinutesFor(focusSessions, { projectId: open.id }))
                    : undefined
                }
                placeholder="No focus logged"
              />
              <Fact label="Area" value={open.areaIds[0] ? areaById.get(open.areaIds[0]) : undefined} placeholder="No area" />
              <Fact
                label="Next action"
                value={openTasks.some((t) => t.status === 'Next') ? 'Ready' : undefined}
                placeholder="None — this project is stalled"
              />
            </FactGrid>

            {openTasks.length > 0 && (
              <section className="space-y-2 border-t border-border pt-4" aria-label="Project tasks">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Tasks ({openTasks.filter((t) => t.status === 'Done').length}/{openTasks.length})
                </h3>
                <ul className="divide-y divide-border/70 overflow-hidden rounded-md border border-border">
                  {openTasks.slice(0, 12).map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                      <span className={cn('truncate', t.status === 'Done' && 'text-muted-foreground line-through')}>{t.title}</span>
                      <span className="shrink-0 text-xxs text-muted-foreground">{t.status}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {open.notes && (
              <section className="border-t border-border pt-4" aria-label="Project notes">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</h3>
                <NoteMarkdown content={open.notes} className="mt-2 break-words" />
              </section>
            )}
          </div>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

// ── Areas ────────────────────────────────────────────────────────────────────

function AreaFields({
  draft,
  setDraft,
  areas,
}: {
  draft: ParaArea;
  setDraft: (next: ParaArea) => void;
  areas: ParaArea[];
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <FieldGroup legend="Responsibility" columns={2} contentClassName="gap-y-4">
        <Field label="Name" className="sm:col-span-2" layout="stacked">
          <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Choice
          label="Icon"
          value={draft.icon ?? ''}
          clearable
          clearLabel="Automatic"
          placeholder="Automatic"
          options={AREA_ICON_OPTIONS}
          onChange={(icon) => setDraft({ ...draft, icon: icon ? (icon as ParaArea['icon']) : undefined })}
          layout="stacked"
        />
        <Field label="Category" hint="Health, Career, Money, Home…" layout="stacked">
          <Input value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
        </Field>
        <Choice
          label="Main area"
          value={draft.parentId ?? ''}
          clearable
          clearLabel="No main area"
          placeholder="No main area"
          hint="Leave blank to make this a main area."
          options={areaOptions(areas.filter((area) => !area.parentId && area.id !== draft.id))}
          disabled={areas.some((area) => area.parentId === draft.id)}
          onChange={(parentId) => setDraft({ ...draft, parentId: parentId || undefined })}
          className="sm:col-span-2"
          layout="stacked"
        />
      </FieldGroup>
      <FieldGroup legend="Standard" columns={2} contentClassName="gap-y-4">
        <Choice
          label="Focus"
          value={draft.focus}
          options={AREA_FOCUS}
          onChange={(focus) => setDraft({ ...draft, focus: focus as ParaArea['focus'] })}
          layout="stacked"
        />
        <Choice
          label="Health"
          value={draft.health}
          options={AREA_HEALTH}
          onChange={(health) => setDraft({ ...draft, health: health as ParaArea['health'] })}
          layout="stacked"
        />
        <Field label="Vision" hint="What does “under control” look like?" className="sm:col-span-2" layout="stacked">
          <Textarea
            rows={4}
            value={draft.vision}
            onChange={(event) => setDraft({ ...draft, vision: event.target.value })}
          />
        </Field>
      </FieldGroup>
    </div>
  );
}

function AreaRequirements({ area, onChange }: { area: ParaArea; onChange: (next: ParaArea) => void }) {
  const [newText, setNewText] = useState<Record<string, string>>({});
  return (
    <section className="border-t border-border pt-4" aria-label="Health requirements">
      <h3 className="text-sm font-medium">Health requirements</h3>
      <p className="mt-1 text-xs text-muted-foreground">Check what is true for this area. Set its health separately with Edit.</p>
      <div className="mt-3 divide-y divide-border border-y border-border">
        {AREA_CHECKLIST_HEALTH.map((health) => {
          const items = requirementsFor(area, health);
          const done = items.filter((item) => item.done).length;
          const update = (next: typeof items) => onChange(withRequirements(area, health, next));
          return (
            <div key={health} className="py-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-sm font-medium">{health}</h4>
                <span className="text-xs tabular-nums text-muted-foreground">{done}/{items.length}</span>
              </div>
              <div className="space-y-1.5">
                {items.map((item) => (
                  <div key={item.id} className="flex items-start gap-2.5 text-[13px]">
                    <Checkbox
                      checked={item.done}
                      onCheckedChange={(checked) =>
                        update(items.map((current) => (current.id === item.id ? { ...current, done: checked === true } : current)))
                      }
                      aria-label={`${health}: ${item.text}`}
                      className="mt-0.5 shrink-0"
                    />
                    <span className={cn('min-w-0 flex-1', item.done && 'text-muted-foreground line-through')}>{item.text}</span>
                    <button
                      type="button"
                      className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Remove ${health} requirement: ${item.text}`}
                      onClick={() => update(items.filter((current) => current.id !== item.id))}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <Input
                  value={newText[health] ?? ''}
                  onChange={(event) => setNewText((current) => ({ ...current, [health]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    const text = newText[health]?.trim();
                    if (!text) return;
                    update([...items, newRequirement(text)]);
                    setNewText((current) => ({ ...current, [health]: '' }));
                  }}
                  placeholder="Add a requirement"
                  aria-label={`New ${health} requirement`}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!newText[health]?.trim()}
                  onClick={() => {
                    const text = newText[health]?.trim();
                    if (!text) return;
                    update([...items, newRequirement(text)]);
                    setNewText((current) => ({ ...current, [health]: '' }));
                  }}
                >
                  Add
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ParaAreasView() {
  const [data, persist] = useParaStore();
  const [draft, setDraft] = useState(emptyArea);
  const [query, setQuery] = useState('');
  const [health, setHealth] = useState<string>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [expandedById, setExpandedById] = useState<Record<string, boolean>>({});

  const areas = useMemo(() => data.areas.filter((area) => !area.archivedAt), [data.areas]);

  const add = () => {
    if (!draft.name.trim()) return;
    persist((current) => ({ ...current, areas: [...current.areas, { ...draft, name: draft.name.trim() }] }));
    setDraft(emptyArea());
  };

  const save = (next: ParaArea) =>
    persist((current) => ({
      ...current,
      areas: current.areas.map((area) => (area.id === next.id ? next : area)),
    }));

  const saveRequirements = (next: ParaArea) =>
    persist((current) => ({
      ...current,
      areas: current.areas.map((area) =>
        area.id === next.id ? { ...area, requirements: next.requirements, requirementsRevision: next.requirementsRevision } : area,
      ),
    }));

  const archive = (id: string) => {
    persist((current) => ({
      ...current,
      areas: current.areas.map((area) => (area.id === id ? { ...area, archivedAt: archiveNow() } : area)),
    }));
    setOpenId(null);
  };

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return new Set(
      areas
        .filter((area) => {
          if (health !== 'all' && area.health !== health) return false;
          if (!needle) return true;
          return `${area.name} ${area.category} ${area.focus} ${area.vision}`.toLowerCase().includes(needle);
        })
        .map((area) => area.id),
    );
  }, [areas, query, health]);

  const groups = useMemo(() => {
    const byId = new Map(areas.map((area) => [area.id, area]));
    const rootOf = (area: ParaArea): ParaArea => {
      let current = area;
      const seen = new Set([area.id]);
      while (current.parentId && byId.has(current.parentId) && !seen.has(current.parentId)) {
        seen.add(current.parentId);
        current = byId.get(current.parentId)!;
      }
      return current;
    };
    const grouped = new Map<string, { main: ParaArea; subareas: ParaArea[] }>();
    for (const area of areas) {
      const main = rootOf(area);
      if (!grouped.has(main.id)) grouped.set(main.id, { main, subareas: [] });
      if (area.id !== main.id) grouped.get(main.id)!.subareas.push(area);
    }
    return [...grouped.values()]
      .map((group) => {
        const mainMatches = matches.has(group.main.id);
        const showAll = health === 'all' && Boolean(query.trim()) && mainMatches;
        const visibleSubareas = showAll ? group.subareas : group.subareas.filter((area) => matches.has(area.id));
        return { ...group, visibleSubareas, visible: mainMatches || visibleSubareas.length > 0 };
      })
      .filter((group) => group.visible);
  }, [areas, matches, query, health]);

  const filtering = Boolean(query.trim()) || health !== 'all';
  const toggleExpanded = (id: string, expanded: boolean) =>
    setExpandedById((current) => ({ ...current, [id]: !expanded }));

  const anyExpandable = groups.some((g) => g.subareas.length > 0);
  const allExpanded = anyExpandable && groups.every((g) => g.subareas.length === 0 || (expandedById[g.main.id] ?? filtering));
  const toggleAll = () => {
    const next = !allExpanded;
    setExpandedById(Object.fromEntries(groups.map((g) => [g.main.id, next])));
  };

  const open = areas.find((area) => area.id === openId) ?? null;
  const areaName = (id: string | undefined) => areas.find((area) => area.id === id)?.name;
  const assignedProjects = open ? projectsForArea(data, open.id) : [];

  const healthOptions = useMemo(
    () => [
      { value: 'all', label: `All health (${areas.length})` },
      ...AREA_HEALTH.map((h) => ({
        value: h,
        label: `${h} (${areas.filter((a) => a.health === h).length})`,
      })),
    ],
    [areas],
  );

  return (
    <ViewShell
      title="Areas"
      icon={MapIcon}
      actions={
        <PopoverEditor title="Add main area or subarea">
          <AreaFields draft={draft} setDraft={setDraft} areas={areas} />
          <Button onClick={add} disabled={!draft.name.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add area
          </Button>
        </PopoverEditor>
      }
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Compact Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setExpandedById({});
            }}
            placeholder="Search areas…"
            label="Search areas"
            className="w-48 sm:w-64"
          />
          <Combobox
            aria-label="Filter areas by health"
            value={health}
            onValueChange={(value) => {
              setHealth(value);
              setExpandedById({});
            }}
            options={healthOptions}
            searchable={false}
            className="h-8 min-w-40 px-2.5 text-xs"
          />
          {health !== 'all' && (
            <button
              type="button"
              onClick={() => {
                setHealth('all');
                setExpandedById({});
              }}
              className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary"
            >
              {health}
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
          {anyExpandable && (
            <Button type="button" size="sm" variant="ghost" className="ml-auto h-8 text-xs text-muted-foreground" onClick={toggleAll}>
              {allExpanded ? 'Collapse all' : 'Expand all'}
            </Button>
          )}
        </div>

        {groups.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={MapIcon}
              title={areas.length === 0 ? 'No areas yet' : 'No areas match'}
              description={
                areas.length === 0
                  ? 'Start with responsibilities such as Health, Career, Relationships, Money, or Home.'
                  : 'Try another search or health filter.'
              }
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {groups.map(({ main, subareas, visibleSubareas }) => {
              const expanded = expandedById[main.id] ?? filtering;
              const projCount = projectsForArea(data, main.id).length;
              return (
                <section key={main.id} className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
                  <div className="flex min-w-0 items-center gap-2.5 px-3.5 py-3 transition-colors hover:bg-muted/25">
                    {subareas.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(main.id, expanded)}
                        aria-label={`${expanded ? 'Collapse' : 'Expand'} subareas of ${main.name}`}
                        aria-expanded={expanded}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      </button>
                    ) : (
                      <span className="w-6 shrink-0" aria-hidden="true" />
                    )}
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
                      <AreaIcon area={main} className="size-4" />
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenId(main.id)}
                      className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">{main.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {main.category} · {subareas.length} subarea{subareas.length === 1 ? '' : 's'}
                        {projCount > 0 ? ` · ${projCount} project${projCount === 1 ? '' : 's'}` : ''}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <StatusBadge status={main.health} overrides={AREA_TONE} />
                      <span className="hidden rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground sm:inline-block">
                        {main.focus}
                      </span>
                    </div>
                  </div>
                  {expanded && visibleSubareas.length > 0 && (
                    <ul className="divide-y divide-border/60 border-t border-border bg-surface/30">
                      {visibleSubareas.map((area) => {
                        const subProjects = projectsForArea(data, area.id).length;
                        return (
                          <li key={area.id} className="flex items-center gap-2.5 py-2.5 pl-12 pr-3.5 transition-colors hover:bg-muted/35">
                            <AreaIcon area={area} className="size-4 shrink-0 text-muted-foreground" />
                            <button
                              type="button"
                              aria-label={`Open ${area.name}`}
                              onClick={() => setOpenId(area.id)}
                              className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <span className="block truncate text-sm font-medium text-foreground">{area.name}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {area.vision || area.category}
                                {subProjects > 0 ? ` · ${subProjects} project${subProjects === 1 ? '' : 's'}` : ''}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <StatusBadge status={area.health} overrides={AREA_TONE} />
                              <span className="hidden rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground sm:inline-block">
                                {area.focus}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}

        <ArchivedPanel type="Area" />
      </div>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        contentClassName="sm:w-[min(94vw,760px)]"
        title={open?.name ?? ''}
        subtitle={
          open && (
            <span className="inline-flex items-center gap-1.5">
              <AreaIcon area={open} className="size-4" />
              {open.category} · {open.focus}
            </span>
          )
        }
        badges={open && <StatusBadge status={open.health} overrides={AREA_TONE} />}
        renderEdit={(current, setCurrent) => <AreaFields draft={current} setDraft={setCurrent} areas={areas} />}
        onSave={save}
        actions={
          open && (
            <Button size="sm" variant="outline" onClick={() => archive(open.id)}>
              <Archive className="size-4" aria-hidden="true" />
              Archive
            </Button>
          )
        }
      >
        {open && (
          <div className="space-y-4">
            <FactGrid>
              <Fact label="Vision" value={open.vision} wide emphasis placeholder="Standard not defined yet" />
              <Fact label="Category" value={open.category} />
              <Fact label="Focus" value={open.focus} />
              <Fact label="Health" value={open.health} />
              <Fact label="Main area" value={areaName(open.parentId)} placeholder="This is a main area" />
            </FactGrid>
            <AreaRequirements key={open.id} area={open} onChange={saveRequirements} />
            <Panel title={`Projects (${assignedProjects.length})`} icon={FolderKanban} bodyClassName={assignedProjects.length ? 'p-0' : undefined}>
              {assignedProjects.length ? (
                <ListRows>
                  {assignedProjects.map((project) => {
                    const subareaNames = project.areaIds
                      .filter((id) => id !== open.id)
                      .map((id) => areaName(id))
                      .filter((name): name is string => Boolean(name));
                    return (
                      <ListRow
                        key={project.id}
                        title={project.name}
                        detail={`${subareaNames.length ? `${subareaNames.join(', ')} · ` : ''}${project.outcome || 'Outcome not defined yet.'}`}
                        meta={
                          <>
                            <StatusBadge status={project.status} overrides={PROJECT_TONE} />
                            <Badge variant="secondary">{project.priority}</Badge>
                          </>
                        }
                      />
                    );
                  })}
                </ListRows>
              ) : (
                <p className="text-xs text-muted-foreground">No projects assigned to this area.</p>
              )}
            </Panel>
          </div>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

// ── Resources ────────────────────────────────────────────────────────────────

function ResourceFields({
  draft,
  setDraft,
  projects,
  areas,
}: {
  draft: ParaResource;
  setDraft: (next: ParaResource) => void;
  projects: ParaProject[];
  areas: ParaArea[];
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <FieldGroup legend="Material" columns={2} contentClassName="gap-y-4">
        <Field label="Title" className="sm:col-span-2" layout="stacked">
          <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </Field>
        <Choice
          label="Type"
          value={draft.type}
          options={RESOURCE_TYPES}
          onChange={(type) => setDraft({ ...draft, type: type as ParaResource['type'] })}
          layout="stacked"
        />
        <Choice
          label="Status"
          value={draft.status}
          options={RESOURCE_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as ParaResource['status'] })}
          layout="stacked"
        />
        <Field label="Source URL" className="sm:col-span-2" layout="stacked">
          <Input
            type="url"
            inputMode="url"
            placeholder="https://…"
            value={draft.url ?? ''}
            onChange={(event) => setDraft({ ...draft, url: event.target.value || undefined })}
          />
        </Field>
      </FieldGroup>
      <FieldGroup legend="Attachment" columns={2} contentClassName="gap-y-4">
        <Choice
          label="Project"
          value={draft.projectIds[0] ?? ''}
          clearable
          clearLabel="No project"
          placeholder="No project"
          options={projectOptions(projects)}
          onChange={(projectId) => setDraft({ ...draft, projectIds: projectId ? [projectId] : [] })}
          layout="stacked"
        />
        <Choice
          label="Area"
          value={draft.areaIds[0] ?? ''}
          clearable
          clearLabel="No area"
          placeholder="No area"
          options={areaOptions(areas)}
          onChange={(areaId) => setDraft({ ...draft, areaIds: areaId ? [areaId] : [] })}
          layout="stacked"
        />
      </FieldGroup>
    </div>
  );
}

export function ParaResourcesView() {
  const [data, persist] = useParaStore();
  const [draft, setDraft] = useState(emptyResource);
  const [quickInput, setQuickInput] = useState('');
  const [quickType, setQuickType] = useState<ParaResource['type']>('Note');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const projects = useMemo(() => data.projects.filter((project) => !project.archivedAt), [data.projects]);
  const areas = useMemo(() => data.areas.filter((area) => !area.archivedAt), [data.areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name || 'Untitled project'])), [projects]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name || 'Untitled area'])), [areas]);
  const resources = useMemo(() => data.resources.filter((item) => !item.archivedAt), [data.resources]);

  const add = () => {
    if (!draft.title.trim()) return;
    persist((current) => ({
      ...current,
      resources: [{ ...draft, title: draft.title.trim() }, ...current.resources],
    }));
    setDraft(emptyResource());
  };

  const quickAdd = (event: FormEvent) => {
    event.preventDefault();
    const raw = quickInput.trim();
    if (!raw) return;
    const isUrl = /^https?:\/\//i.test(raw);
    const resource: ParaResource = {
      id: newParaId('resource'),
      title: isUrl ? hostOf(raw) : raw,
      url: isUrl ? raw : undefined,
      type: isUrl ? 'Source' : quickType,
      status: status !== 'all' ? (status as ParaResource['status']) : 'Inbox',
      projectIds: [],
      areaIds: [],
    };
    persist((current) => ({ ...current, resources: [resource, ...current.resources] }));
    setQuickInput('');
  };

  const save = (next: ParaResource) =>
    persist((current) => ({
      ...current,
      resources: current.resources.map((item) => (item.id === next.id ? next : item)),
    }));

  const archive = (id: string) => {
    persist((current) => ({
      ...current,
      resources: current.resources.map((item) => (item.id === id ? { ...item, archivedAt: archiveNow() } : item)),
    }));
    setOpenId(null);
  };

  const scoped = useMemo(
    () => (typeFilter ? resources.filter((r) => r.type === typeFilter) : resources),
    [resources, typeFilter],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scoped.filter((resource) => {
      if (status !== 'all' && resource.status !== status) return false;
      if (!needle) return true;
      return `${resource.title} ${resource.type} ${resource.url ?? ''}`.toLowerCase().includes(needle);
    });
  }, [scoped, query, status]);

  const open = resources.find((resource) => resource.id === openId) ?? null;

  return (
    <ViewShell
      title="Resources"
      icon={Box}
      actions={
        <PopoverEditor title="Add resource">
          <ResourceFields draft={draft} setDraft={setDraft} projects={projects} areas={areas} />
          <Button onClick={add} disabled={!draft.title.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add resource
          </Button>
        </PopoverEditor>
      }
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Inline Quick-Capture */}
        <form onSubmit={quickAdd} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
          <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Quick add resource"
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            placeholder="Add a reference title or paste https://… and press Enter…"
            className="h-8 min-w-48 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
          />
          <Combobox
            aria-label="Quick add resource type"
            value={quickType}
            onValueChange={(next) => setQuickType(next as ParaResource['type'])}
            options={RESOURCE_TYPES.map((t) => ({ value: t, label: t }))}
            searchable={false}
            className="h-7 min-w-24 px-2 text-xs"
          />
          <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!quickInput.trim()}>
            Save
          </Button>
        </form>

        {/* Compact Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter resources by status" className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/60 p-0.5">
            {[{ value: 'all', label: 'All' }, ...RESOURCE_STATUSES.map((s) => ({ value: s, label: s }))].map((item) => {
              const count = item.value === 'all' ? scoped.length : scoped.filter((r) => r.status === item.value).length;
              const active = status === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatus(item.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors',
                    active ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn('tabular-nums text-xxs', active ? 'text-primary' : 'text-muted-foreground/80')}>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Search…" label="Search resources" className="w-40 sm:w-48" />
            <Combobox
              aria-label="Filter resources by type"
              value={typeFilter}
              onValueChange={setTypeFilter}
              options={[{ value: '', label: 'All types' }, ...RESOURCE_TYPES.map((t) => ({ value: t, label: t }))]}
              searchable={false}
              className="h-8 min-w-28 px-2.5 text-xs"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={Box}
              title={resources.length === 0 ? 'No resources yet' : 'No resources match'}
              description={
                resources.length === 0
                  ? 'Save notes, articles, books, and references here.'
                  : 'Try another search, type, or status filter.'
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-card">
            {filtered.map((resource) => {
              const proj = resource.projectIds[0] ? projectById.get(resource.projectIds[0]) : undefined;
              const area = resource.areaIds[0] ? areaById.get(resource.areaIds[0]) : undefined;
              const Icon = resource.url ? Link2 : resource.type === 'Reference' ? BookOpen : FileText;
              return (
                <li key={resource.id} className="group flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => setOpenId(resource.id)}
                    className="min-w-0 flex-1 text-left focus-visible:outline-none"
                  >
                    <p className="truncate text-sm font-medium text-foreground group-hover:text-primary">{resource.title}</p>
                    {(proj || area || resource.url) && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xxs text-muted-foreground">
                        {resource.url && <span className="truncate">{hostOf(resource.url)}</span>}
                        {proj && <span className="truncate">{proj}</span>}
                        {area && <span className="truncate">{area}</span>}
                      </p>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {resource.url && (
                      <a
                        href={resource.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${resource.title} link`}
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </a>
                    )}
                    <span className="hidden rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground sm:inline-block">
                      {resource.type}
                    </span>
                    <StatusBadge status={resource.status} overrides={RESOURCE_TONE} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <ArchivedPanel type="Resource" />
      </div>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.title ?? ''}
        subtitle={open ? `${open.type} · ${open.status}` : undefined}
        badges={open && <StatusBadge status={open.status} overrides={RESOURCE_TONE} />}
        renderEdit={(current, setCurrent) => (
          <ResourceFields draft={current} setDraft={setCurrent} projects={projects} areas={areas} />
        )}
        onSave={save}
        actions={
          open && (
            <Button size="sm" variant="outline" onClick={() => archive(open.id)}>
              <Archive className="size-4" aria-hidden="true" />
              Archive
            </Button>
          )
        }
      >
        {open && (
          <FactGrid>
            <Fact
              label="Source"
              value={open.url ? <LinkOut url={open.url} /> : undefined}
              placeholder="No source URL"
              wide
            />
            <Fact label="Project" value={open.projectIds[0] ? projectById.get(open.projectIds[0]) : undefined} placeholder="Unattached" />
            <Fact label="Area" value={open.areaIds[0] ? areaById.get(open.areaIds[0]) : undefined} placeholder="Unattached" />
            <Fact label="Linked note" value={open.noteId ? `Note #${open.noteId}` : undefined} placeholder="No linked note" />
            <Fact label="Captured content" value={open.content} wide placeholder="No inline content" />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

// ── Archive Disclosure & Standalone View ─────────────────────────────────────

const archivedOf = (data: ParaData, type: ArchiveKind): Array<{ id: string; title: string; archivedAt: string }> => {
  const rows =
    type === 'Project'
      ? data.projects.map((row) => ({ id: row.id, title: row.name, archivedAt: row.archivedAt }))
      : type === 'Area'
        ? data.areas.map((row) => ({ id: row.id, title: row.name, archivedAt: row.archivedAt }))
        : type === 'Resource'
          ? data.resources.map((row) => ({ id: row.id, title: row.title, archivedAt: row.archivedAt }))
          : type === 'Task'
            ? data.tasks.map((row) => ({ id: row.id, title: row.title, archivedAt: row.archivedAt }))
            : data.goals.map((row) => ({ id: row.id, title: row.title, archivedAt: row.archivedAt }));
  return rows
    .filter((row): row is { id: string; title: string; archivedAt: string } => Boolean(row.archivedAt))
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
};

/** Subtle collapsible archived disclosure at the bottom of a PARA list. */
export function ArchivedPanel({ type }: { type: ArchiveKind }) {
  const [data, persist] = useParaStore();
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => archivedOf(data, type), [data, type]);
  if (rows.length === 0) return null;
  const noun = type === 'Goal' ? 'arc' : type.toLowerCase();
  return (
    <div className="pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        {open ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
        <span>Archived {noun}s</span>
        <span className="tabular-nums opacity-75">({rows.length})</span>
      </button>
      {open && (
        <ul className="mt-2 divide-y divide-border/70 overflow-hidden rounded-lg border border-border/80 bg-surface/30">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-muted-foreground">{row.title}</p>
                <p className="text-xxs text-muted-foreground/70">Archived {row.archivedAt.slice(0, 10)}</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => persist((current) => restoreArchived(current, type, row.id))}
              >
                <ArchiveRestore className="size-3.5" aria-hidden="true" />
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const ARCHIVE_KINDS: ArchiveKind[] = ['Project', 'Area', 'Resource', 'Task', 'Goal'];

export function ParaArchiveView() {
  const [data, persist] = useParaStore();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<string>('all');

  const rows = useMemo(() => {
    const archived = [
      ...data.projects.filter((row) => row.archivedAt).map((row) => ({ type: 'Project' as const, id: row.id, title: row.name, archivedAt: row.archivedAt! })),
      ...data.areas.filter((row) => row.archivedAt).map((row) => ({ type: 'Area' as const, id: row.id, title: row.name, archivedAt: row.archivedAt! })),
      ...data.resources.filter((row) => row.archivedAt).map((row) => ({ type: 'Resource' as const, id: row.id, title: row.title, archivedAt: row.archivedAt! })),
      ...data.tasks.filter((row) => row.archivedAt).map((row) => ({ type: 'Task' as const, id: row.id, title: row.title, archivedAt: row.archivedAt! })),
      ...data.goals.filter((row) => row.archivedAt).map((row) => ({ type: 'Goal' as const, id: row.id, title: row.title, archivedAt: row.archivedAt! })),
    ];
    return archived.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  }, [data]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (kind !== 'all' && row.type !== kind) return false;
      return !needle || row.title.toLowerCase().includes(needle);
    });
  }, [rows, query, kind]);

  const restore = (type: ArchiveKind, id: string) => persist((current) => restoreArchived(current, type, id));

  return (
    <ViewShell title="Archive" icon={ArchiveRestore}>
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter the archive by entity type" className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/60 p-0.5">
            {[{ value: 'all', label: 'All' }, ...ARCHIVE_KINDS.map((k) => ({ value: k, label: k === 'Goal' ? 'Arc' : k }))].map((item) => {
              const count = item.value === 'all' ? rows.length : rows.filter((r) => r.type === item.value).length;
              const active = kind === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKind(item.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors',
                    active ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn('tabular-nums text-xxs', active ? 'text-primary' : 'text-muted-foreground/80')}>{count}</span>
                </button>
              );
            })}
          </div>
          <div className="ml-auto">
            <SearchInput value={query} onChange={setQuery} placeholder="Search archive…" label="Search the archive" className="w-48" />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={CheckCircle2}
              title={rows.length === 0 ? 'Archive is empty' : 'Nothing matches'}
              description={rows.length === 0 ? 'Archived PARA records remain recoverable here.' : 'Try another filter.'}
            />
          </div>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-card">
            {filtered.map((row) => (
              <li key={`${row.type}-${row.id}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{row.title}</p>
                  <p className="text-xxs text-muted-foreground">Archived {row.archivedAt.slice(0, 10)}</p>
                </div>
                <span className="rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground">
                  {row.type === 'Goal' ? 'Arc' : row.type}
                </span>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => restore(row.type, row.id)}>
                  <ArchiveRestore className="size-3.5" aria-hidden="true" />
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ViewShell>
  );
}
