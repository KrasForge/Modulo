import { useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  FolderKanban,
  ListTodo,
  Plus,
  Sun,
  Tag,
  Timer,
  X,
} from 'lucide-react';
import { Badge, Button, Checkbox, Combobox, Input, Textarea, cn } from '@/ui';
import { ArchivedPanel } from './ParaCoreViews';
import {
  Choice,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  RecordSheet,
  SearchInput,
  StatusBadge,
  ViewShell,
  type StatusVariant,
} from '../../features/workspace/viewkit';
import { TaskAgentButton } from '../../features/praxis/TaskAgentButton';
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import { PlanTaskControl, PlannerFocusBar, type FocusTarget } from '../../features/workspace/PlannerParaPanels';
import { FOCUS_PLUGIN_ID, focusMinutesFor, formatMinutes, useFocusSessions } from '../../features/workspace/focusSessions';
import { usePlugins } from '../../features/workspace/plugins/pluginsContext';
import type { WorkspaceViewProps } from '../../features/workspace/plugins/types';
import {
  ENERGIES,
  PRIORITIES,
  TASK_STATUSES,
  isoDay,
  newParaId,
  type ParaArea,
  type ParaProject,
  type ParaTask,
} from '../../features/workspace/para';
import { DAY_BLOCKS, type DayBlockId } from '../../features/workspace/dayBlocks';
import { useParaStore } from '../../features/workspace/useParaStore';
import {
  DEVICE_TAG_OPTIONS,
  deviceTagLabel,
  parseTaskTags,
  serializeTaskTags,
  taskTagsInclude,
} from '../../features/taskTags';

type Filter = 'open' | 'today' | 'overdue' | 'waiting' | 'done';
type GroupBy = 'smart' | 'priority' | 'project' | 'flat';

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'today', label: 'Today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'done', label: 'Done' },
];

const GROUP_OPTIONS = [
  { value: 'smart', label: 'Group: Timeline' },
  { value: 'priority', label: 'Group: Priority' },
  { value: 'project', label: 'Group: Project' },
  { value: 'flat', label: 'Group: None' },
] as const;

const TASK_TONE: Record<string, StatusVariant> = {
  inbox: 'outline',
  next: 'info',
  waiting: 'warning',
  scheduled: 'info',
  done: 'success',
};

const PRIORITY_TONE: Record<string, StatusVariant> = {
  p1: 'destructive',
  p2: 'warning',
  p3: 'outline',
  p4: 'outline',
};

const PRIORITY_TEXT: Record<ParaTask['priority'], string> = {
  P1: 'text-destructive font-semibold',
  P2: 'text-warning font-medium',
  P3: 'text-muted-foreground',
  P4: 'text-muted-foreground/70',
};

const PRIORITY_CHECKBOX: Record<ParaTask['priority'], string> = {
  P1: 'border-destructive data-[state=checked]:border-primary',
  P2: 'border-warning data-[state=checked]:border-primary',
  P3: '',
  P4: '',
};

const MAX_INLINE_TAGS = 2;

const ESTIMATE_PRESETS = [
  { value: '', label: 'Est.' },
  { value: '15', label: '15m' },
  { value: '30', label: '30m' },
  { value: '45', label: '45m' },
  { value: '60', label: '1h' },
  { value: '90', label: '1.5h' },
  { value: '120', label: '2h' },
  { value: '180', label: '3h' },
] as const;

const FIELD_ESTIMATE_CHIPS = [15, 30, 45, 60, 120] as const;

const emptyTask = (): ParaTask => ({
  id: newParaId('task'),
  title: '',
  status: 'Next',
  priority: 'P3',
  energy: 'Medium',
});

const matchesFilter = (task: ParaTask, filter: Filter, today: string): boolean => {
  if (filter === 'open') return task.status !== 'Done';
  if (filter === 'today') return task.status !== 'Done' && task.doDate === today;
  if (filter === 'overdue') return task.status !== 'Done' && Boolean(task.deadline && task.deadline < today);
  if (filter === 'waiting') return task.status === 'Waiting';
  return task.status === 'Done';
};

const formatTag = (tag: string): string =>
  tag.toLocaleLowerCase().startsWith('device:') ? deviceTagLabel(tag.toLocaleLowerCase()) : tag;

function shortDay(iso: string, today: string): string {
  if (iso === today) return 'Today';
  const parsed = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Task fields shared by the create popover and the edit sheet. */
function TaskFields({
  draft,
  setDraft,
  projects,
  areas,
}: {
  draft: ParaTask;
  setDraft: (next: ParaTask) => void;
  projects: ParaProject[];
  areas: ParaArea[];
}) {
  const tags = parseTaskTags(draft.tags);
  const toggleDeviceTag = (tag: string) => {
    setDraft({
      ...draft,
      tags: tags.some((candidate) => candidate.toLocaleLowerCase() === tag)
        ? tags.filter((candidate) => candidate.toLocaleLowerCase() !== tag)
        : [...tags, tag],
    });
  };

  return (
    <div className="grid min-w-0 gap-4">
      <FieldGroup legend="Action" columns={2} contentClassName="gap-y-4">
        <Field label="Next action" hint="Concrete enough to start without deciding anything." className="sm:col-span-2" layout="stacked">
          <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </Field>
        <Choice
          label="Status"
          value={draft.status}
          options={TASK_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as ParaTask['status'] })}
          layout="stacked"
        />
        <Choice
          label="Priority"
          value={draft.priority}
          options={PRIORITIES}
          onChange={(priority) => setDraft({ ...draft, priority: priority as ParaTask['priority'] })}
          layout="stacked"
        />
        <Choice
          label="Energy"
          value={draft.energy}
          options={ENERGIES}
          onChange={(energy) => setDraft({ ...draft, energy: energy as ParaTask['energy'] })}
          layout="stacked"
        />
        <Field label="Est. time needed" hint="Minutes expected to complete." layout="stacked">
          <div className="grid gap-1.5">
            <Input
              type="number"
              min={1}
              step={5}
              placeholder="e.g. 30"
              value={draft.estimatedMinutes ?? ''}
              onChange={(event) => {
                const raw = event.target.value.trim();
                const parsed = raw ? Math.round(Number(raw)) : undefined;
                setDraft({
                  ...draft,
                  estimatedMinutes: parsed && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
                });
              }}
            />
            <div className="flex flex-wrap gap-1" aria-label="Estimate presets">
              {FIELD_ESTIMATE_CHIPS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={draft.estimatedMinutes === mins}
                  onClick={() => setDraft({ ...draft, estimatedMinutes: draft.estimatedMinutes === mins ? undefined : mins })}
                  className={cn(
                    'rounded border px-1.5 py-0.5 font-mono text-xxs tabular-nums transition-colors',
                    draft.estimatedMinutes === mins
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  {formatMinutes(mins)}
                </button>
              ))}
            </div>
          </div>
        </Field>
        <Field label="Context" hint="Where or with what this can be done." className="sm:col-span-2" layout="stacked">
          <Textarea
            rows={3}
            value={draft.context ?? ''}
            onChange={(event) => setDraft({ ...draft, context: event.target.value || undefined })}
          />
        </Field>
        <Field label="Tags" hint="Comma-separated tags, or toggle a device below." className="sm:col-span-2" layout="stacked">
          <div className="grid gap-2">
            <Input
              value={serializeTaskTags(draft.tags)}
              onChange={(event) => setDraft({ ...draft, tags: parseTaskTags(event.target.value) })}
              placeholder="device:netcup, build"
            />
            <div className="flex flex-wrap gap-1.5" aria-label="Device tags">
              {DEVICE_TAG_OPTIONS.map((option) => {
                const selected = tags.some((t) => t.toLocaleLowerCase() === option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleDeviceTag(option.value)}
                    className={cn(
                      'rounded border px-2 py-0.5 text-xxs transition-colors',
                      selected
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </Field>
      </FieldGroup>
      <FieldGroup legend="When" columns={2} contentClassName="gap-y-4">
        <Field label="Do date" hint="When you plan to work on it." layout="stacked">
          <Input
            type="date"
            value={draft.doDate ?? ''}
            onChange={(event) => setDraft({ ...draft, doDate: event.target.value || undefined })}
          />
        </Field>
        <Field label="Deadline" hint="Hard due date." layout="stacked">
          <Input
            type="date"
            value={draft.deadline ?? ''}
            onChange={(event) => setDraft({ ...draft, deadline: event.target.value || undefined })}
          />
        </Field>
        <Choice
          label="Day block"
          value={draft.blockId ?? ''}
          clearable
          clearLabel="No block"
          placeholder="No block"
          options={DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }))}
          onChange={(blockId) => setDraft({ ...draft, blockId: (blockId || undefined) as DayBlockId | undefined })}
          className="sm:col-span-2"
          layout="stacked"
        />
      </FieldGroup>
      <FieldGroup legend="Belongs to" columns={2} contentClassName="gap-y-4">
        <Choice
          label="Project"
          value={draft.projectId ?? ''}
          clearable
          clearLabel="No project"
          placeholder="No project"
          options={projects.map((project) => ({ value: project.id, label: project.name || 'Untitled project' }))}
          onChange={(projectId) => setDraft({ ...draft, projectId: projectId || undefined })}
          layout="stacked"
        />
        <Choice
          label="Area"
          value={draft.areaId ?? ''}
          clearable
          clearLabel="No area"
          placeholder="No area"
          options={areas.map((area) => ({ value: area.id, label: area.name || 'Untitled area' }))}
          onChange={(areaId) => setDraft({ ...draft, areaId: areaId || undefined })}
          layout="stacked"
        />
      </FieldGroup>
    </div>
  );
}

interface TaskSection {
  key: string;
  label: string;
  tone?: 'destructive' | 'primary' | 'warning' | 'muted';
  items: ParaTask[];
}

export function ParaTasksView(props?: Partial<WorkspaceViewProps>) {
  const navigateView = props?.navigateView;
  const { isEnabled } = usePlugins();
  const focusEnabled = isEnabled(FOCUS_PLUGIN_ID);
  const [data, persist] = useParaStore();
  const [draft, setDraft] = useState(emptyTask);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPriority, setQuickPriority] = useState<ParaTask['priority']>('P3');
  const [quickEstimate, setQuickEstimate] = useState('');
  const [quickToday, setQuickToday] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [tagFilter, setTagFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>('smart');
  const [openId, setOpenId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const today = isoDay();
  const focusSessions = useFocusSessions().value;

  const projects = useMemo(() => data.projects.filter((project) => !project.archivedAt), [data.projects]);
  const areas = useMemo(() => data.areas.filter((area) => !area.archivedAt), [data.areas]);
  const live = useMemo(() => data.tasks.filter((task) => !task.archivedAt), [data.tasks]);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name || 'Untitled project'])), [projects]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name || 'Untitled area'])), [areas]);
  const blockLabel = (id: DayBlockId | undefined) => DAY_BLOCKS.find((block) => block.id === id)?.label;

  const tagOptions = useMemo(() => {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const task of live) {
      for (const tag of parseTaskTags(task.tags)) {
        const key = tag.toLocaleLowerCase();
        const current = counts.get(key);
        if (current) current.count += 1;
        else counts.set(key, { tag, count: 1 });
      }
    }
    const deviceOrder = new Map(DEVICE_TAG_OPTIONS.map((option, index) => [option.value, index]));
    const sorted = [...counts.values()].sort((left, right) => {
      const leftDevice = deviceOrder.get(left.tag.toLocaleLowerCase());
      const rightDevice = deviceOrder.get(right.tag.toLocaleLowerCase());
      if (leftDevice !== undefined || rightDevice !== undefined) {
        if (leftDevice === undefined) return 1;
        if (rightDevice === undefined) return -1;
        return leftDevice - rightDevice;
      }
      return right.count - left.count || left.tag.localeCompare(right.tag);
    });
    return [
      { value: '', label: `All tags (${live.length})` },
      ...sorted.map(({ tag, count }) => ({
        value: tag,
        label: `${formatTag(tag)} (${count})`,
        keywords: [tag, formatTag(tag)],
      })),
    ];
  }, [live]);

  const projectOptions = useMemo(
    () => [
      { value: '', label: 'All projects' },
      ...projects.map((project) => ({ value: project.id, label: project.name || 'Untitled project' })),
    ],
    [projects],
  );

  const scopedLive = useMemo(
    () =>
      live.filter((task) => {
        if (tagFilter && !taskTagsInclude(task.tags, tagFilter)) return false;
        if (projectFilter && task.projectId !== projectFilter) return false;
        return true;
      }),
    [live, tagFilter, projectFilter],
  );

  const tasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scopedLive
      .filter((task) => {
        if (!matchesFilter(task, filter, today)) return false;
        if (!needle) return true;
        const proj = task.projectId ? projectById.get(task.projectId) ?? '' : '';
        return `${task.title} ${task.context ?? ''} ${task.tags?.join(' ') ?? ''} ${proj} ${task.status} ${task.priority}`
          .toLowerCase()
          .includes(needle);
      })
      .sort(
        (a, b) =>
          a.priority.localeCompare(b.priority) ||
          (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
          (a.doDate ?? '9999').localeCompare(b.doDate ?? '9999'),
      );
  }, [scopedLive, filter, query, today, projectById]);

  const sections = useMemo<TaskSection[]>(() => {
    if (tasks.length === 0) return [];
    if (groupBy === 'flat' || filter === 'done' || filter === 'overdue' || filter === 'waiting') {
      return [{ key: 'all', label: '', items: tasks }];
    }
    if (groupBy === 'priority') {
      const order: ParaTask['priority'][] = ['P1', 'P2', 'P3', 'P4'];
      const names: Record<ParaTask['priority'], string> = {
        P1: 'P1 · Urgent',
        P2: 'P2 · High',
        P3: 'P3 · Normal',
        P4: 'P4 · Low',
      };
      const tones: Record<ParaTask['priority'], TaskSection['tone']> = {
        P1: 'destructive',
        P2: 'warning',
        P3: 'muted',
        P4: 'muted',
      };
      return order
        .map((p) => ({ key: p, label: names[p], tone: tones[p], items: tasks.filter((t) => t.priority === p) }))
        .filter((s) => s.items.length > 0);
    }
    if (groupBy === 'project') {
      const buckets = new Map<string, ParaTask[]>();
      for (const t of tasks) {
        const key = t.projectId && projectById.has(t.projectId) ? t.projectId : '__none__';
        const list = buckets.get(key) ?? [];
        list.push(t);
        buckets.set(key, list);
      }
      return [...buckets.entries()]
        .sort(([a], [b]) => (a === '__none__' ? 1 : b === '__none__' ? -1 : (projectById.get(a) ?? '').localeCompare(projectById.get(b) ?? '')))
        .map(([key, items]) => ({
          key,
          label: key === '__none__' ? 'No project' : projectById.get(key) ?? 'Project',
          tone: 'muted' as const,
          items,
        }));
    }
    // Smart timeline grouping for Open / Today
    const overdue: ParaTask[] = [];
    const doToday: ParaTask[] = [];
    const next: ParaTask[] = [];
    const waiting: ParaTask[] = [];
    for (const t of tasks) {
      if (t.deadline && t.deadline < today) overdue.push(t);
      else if (t.doDate === today) doToday.push(t);
      else if (t.status === 'Waiting') waiting.push(t);
      else next.push(t);
    }
    const result: TaskSection[] = [
      { key: 'overdue', label: 'Overdue', tone: 'destructive', items: overdue },
      { key: 'today', label: 'Today', tone: 'primary', items: doToday },
      { key: 'next', label: 'Next & Upcoming', tone: 'muted', items: next },
      { key: 'waiting', label: 'Waiting', tone: 'warning', items: waiting },
    ];
    const nonEmpty = result.filter((s) => s.items.length > 0);
    // Skip redundant single heading when everything falls in one bucket
    return nonEmpty.length === 1 && nonEmpty[0].key === 'next' ? [{ ...nonEmpty[0], label: '' }] : nonEmpty;
  }, [tasks, groupBy, filter, today, projectById]);

  const add = () => {
    if (!draft.title.trim()) return;
    persist((current) => ({ ...current, tasks: [{ ...draft, title: draft.title.trim() }, ...current.tasks] }));
    setDraft(emptyTask());
  };

  const quickAdd = (event: FormEvent) => {
    event.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    const estimatedMinutes = quickEstimate ? Number(quickEstimate) : undefined;
    const task: ParaTask = {
      id: newParaId('task'),
      title,
      status: quickToday ? 'Scheduled' : 'Next',
      priority: quickPriority,
      energy: 'Medium',
      estimatedMinutes: estimatedMinutes && Number.isFinite(estimatedMinutes) && estimatedMinutes > 0 ? estimatedMinutes : undefined,
      doDate: quickToday || filter === 'today' ? today : undefined,
      projectId: projectFilter || undefined,
      tags: tagFilter ? [tagFilter] : undefined,
    };
    persist((current) => ({ ...current, tasks: [task, ...current.tasks] }));
    setQuickTitle('');
    setQuickEstimate('');
  };

  const patch = (id: string, update: Partial<ParaTask>) =>
    persist((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? { ...task, ...update } : task)),
    }));

  const save = (next: ParaTask) =>
    persist((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === next.id ? next : task)),
    }));

  const archive = (id: string) => {
    patch(id, { archivedAt: new Date().toISOString() });
    setOpenId(null);
  };

  const open = live.find((task) => task.id === openId) ?? null;
  const hasSecondaryFilters = Boolean(tagFilter || projectFilter || query.trim());

  return (
    <ViewShell
      title="Tasks"
      icon={ListTodo}
      actions={
        <PopoverEditor title="Add task">
          <TaskFields draft={draft} setDraft={setDraft} projects={projects} areas={areas} />
          <Button onClick={add} disabled={!draft.title.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add task
          </Button>
        </PopoverEditor>
      }
    >
      <div className="mx-auto max-w-5xl space-y-4">
        {focusEnabled && focusTarget && (
          <div className="overflow-hidden rounded-xl border border-primary/30">
            <PlannerFocusBar
              key={focusTarget.taskId ?? 'free'}
              target={focusTarget}
              onClose={() => setFocusTarget(null)}
              onExpand={navigateView && focusTarget.taskId ? () => navigateView(`focus?task=${encodeURIComponent(focusTarget.taskId!)}`) : undefined}
            />
          </div>
        )}

        {/* Inline Quick-Add */}
        <form onSubmit={quickAdd} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
          <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Quick add task"
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            placeholder="Add a next action and press Enter…"
            className="h-8 min-w-48 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
          />
          <button
            type="button"
            aria-pressed={quickToday}
            onClick={() => setQuickToday((v) => !v)}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors',
              quickToday
                ? 'bg-primary/15 font-medium text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Sun className="size-3.5" aria-hidden="true" />
            Today
          </button>
          <Combobox
            aria-label="Quick add estimate"
            value={quickEstimate}
            onValueChange={setQuickEstimate}
            options={ESTIMATE_PRESETS.map((opt) => ({ value: opt.value, label: opt.label }))}
            searchable={false}
            className="h-7 w-16 px-2 text-xs"
            contentClassName="min-w-[6.5rem]"
          />
          <Combobox
            aria-label="Quick add priority"
            value={quickPriority}
            onValueChange={(next) => setQuickPriority(next as ParaTask['priority'])}
            options={PRIORITIES.map((p) => ({ value: p, label: p }))}
            searchable={false}
            className="h-7 w-16 px-2 text-xs"
            contentClassName="min-w-[6rem]"
          />
          <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!quickTitle.trim()}>
            Add
          </Button>
        </form>

        {/* Compact Single-Row Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter tasks" className="inline-flex items-center rounded-md border border-border bg-surface/60 p-0.5">
            {FILTERS.map((item) => {
              const count = scopedLive.filter((task) => matchesFilter(task, item.value, today)).length;
              const active = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(item.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors',
                    active
                      ? 'bg-background font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn('tabular-nums text-xxs', active ? 'text-primary' : 'text-muted-foreground/80')}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Search…" label="Search tasks" className="w-40 sm:w-48" />
            {tagOptions.length > 1 && (
              <Combobox
                aria-label="Filter by tag"
                value={tagFilter}
                onValueChange={setTagFilter}
                options={tagOptions}
                placeholder="All tags"
                searchPlaceholder="Filter tags…"
                searchable
                className="h-8 min-w-32 max-w-48 px-2.5 text-xs"
              />
            )}
            {projects.length > 0 && (
              <Combobox
                aria-label="Filter by project"
                value={projectFilter}
                onValueChange={setProjectFilter}
                options={projectOptions}
                placeholder="All projects"
                searchPlaceholder="Filter projects…"
                searchable
                className="h-8 min-w-32 max-w-48 px-2.5 text-xs"
              />
            )}
            <Combobox
              aria-label="Group tasks by"
              value={groupBy}
              onValueChange={(next) => setGroupBy(next as GroupBy)}
              options={GROUP_OPTIONS}
              searchable={false}
              className="h-8 min-w-32 px-2.5 text-xs"
              contentClassName="min-w-[10rem]"
            />
          </div>
        </div>

        {/* Active filter pills (only shown when filtering by tag/project) */}
        {(tagFilter || projectFilter) && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {tagFilter && (
              <button
                type="button"
                onClick={() => setTagFilter('')}
                className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary hover:bg-primary/15"
              >
                <Tag className="size-3" aria-hidden="true" />
                {formatTag(tagFilter)}
                <X className="size-3" aria-hidden="true" />
              </button>
            )}
            {projectFilter && (
              <button
                type="button"
                onClick={() => setProjectFilter('')}
                className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary hover:bg-primary/15"
              >
                <FolderKanban className="size-3" aria-hidden="true" />
                {projectById.get(projectFilter)}
                <X className="size-3" aria-hidden="true" />
              </button>
            )}
            {hasSecondaryFilters && (
              <button
                type="button"
                onClick={() => {
                  setTagFilter('');
                  setProjectFilter('');
                  setQuery('');
                }}
                className="ml-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {/* Grouped Task List */}
        {tasks.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={filter === 'done' ? CheckCircle2 : ListTodo}
              title={live.length === 0 ? 'No tasks yet' : 'Nothing in this view'}
              description={
                live.length === 0
                  ? 'Type a next action above and press Enter to get started.'
                  : 'Try clearing a filter or switching tabs.'
              }
            />
          </div>
        ) : (
          <div className="space-y-5">
            {sections.map((section) => (
              <section key={section.key} aria-label={section.label || 'Tasks'} className="space-y-1.5">
                {section.label && (
                  <header className="flex items-center gap-2 px-1">
                    <h3
                      className={cn(
                        'text-xxs font-semibold uppercase tracking-wider',
                        section.tone === 'destructive'
                          ? 'text-destructive'
                          : section.tone === 'primary'
                            ? 'text-primary'
                            : section.tone === 'warning'
                              ? 'text-warning'
                              : 'text-muted-foreground',
                      )}
                    >
                      {section.label}
                    </h3>
                    <span className="text-xxs tabular-nums text-muted-foreground/70">{section.items.length}</span>
                  </header>
                )}

                <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-card">
                  {section.items.map((task) => {
                    const done = task.status === 'Done';
                    const overdue = Boolean(task.deadline && task.deadline < today && !done);
                    const tags = parseTaskTags(task.tags);
                    const shownTags = tags.slice(0, MAX_INLINE_TAGS);
                    const extraTags = tags.length - shownTags.length;
                    const proj = task.projectId ? projectById.get(task.projectId) : undefined;
                    const block = blockLabel(task.blockId);
                    const loggedFocus = focusMinutesFor(focusSessions, { taskId: task.id });

                    return (
                      <li
                        key={task.id}
                        className="group flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35"
                      >
                        <Checkbox
                          checked={done}
                          onCheckedChange={(checked) => patch(task.id, { status: checked ? 'Done' : 'Next' })}
                          aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                          className={cn('shrink-0', !done && PRIORITY_CHECKBOX[task.priority])}
                        />

                        <button
                          type="button"
                          onClick={() => setOpenId(task.id)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-none"
                        >
                          <p
                            className={cn(
                              'truncate text-sm font-medium leading-snug',
                              done ? 'text-muted-foreground line-through' : 'text-foreground',
                            )}
                          >
                            {task.title}
                          </p>
                          {(proj || block || (task.doDate && task.doDate !== today)) && (
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xxs text-muted-foreground">
                              {proj && <span className="truncate">{proj}</span>}
                              {block && <span>{block}</span>}
                              {task.doDate && task.doDate !== today && <span>do {shortDay(task.doDate, today)}</span>}
                            </p>
                          )}
                        </button>

                        {/* Compact right-side metadata — max 2 quiet tags + date + priority */}
                        <div className="flex shrink-0 items-center gap-1.5">
                          {shownTags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setTagFilter(tagFilter.toLocaleLowerCase() === tag.toLocaleLowerCase() ? '' : tag)}
                              className="hidden max-w-28 truncate rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:inline-block"
                              title={`Filter by ${formatTag(tag)}`}
                            >
                              {formatTag(tag)}
                            </button>
                          ))}
                          {extraTags > 0 && (
                            <span
                              className="hidden rounded bg-muted/50 px-1.5 py-0.5 text-xxs tabular-nums text-muted-foreground sm:inline-block"
                              title={tags.map(formatTag).join(', ')}
                            >
                              +{extraTags}
                            </span>
                          )}

                          {task.status === 'Waiting' && filter !== 'waiting' && (
                            <span className="inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-xxs font-medium text-warning">
                              <Clock className="size-3" aria-hidden="true" />
                              Waiting
                            </span>
                          )}

                          {task.deadline && (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 whitespace-nowrap text-xxs tabular-nums',
                                overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
                              )}
                            >
                              <Calendar className="size-3" aria-hidden="true" />
                              {shortDay(task.deadline, today)}
                            </span>
                          )}

                          {task.doDate === today && !task.deadline && !done && (
                            <span className="whitespace-nowrap text-xxs font-medium text-primary">Today</span>
                          )}

                          {(loggedFocus > 0 || task.estimatedMinutes) && (
                            <span
                              className="hidden items-center gap-1 whitespace-nowrap font-mono text-xxs tabular-nums text-muted-foreground sm:inline-flex"
                              title={
                                loggedFocus > 0 && task.estimatedMinutes
                                  ? `${formatMinutes(loggedFocus)} focused of ${formatMinutes(task.estimatedMinutes)} estimated`
                                  : loggedFocus > 0
                                    ? `${formatMinutes(loggedFocus)} focused`
                                    : `Estimated ${formatMinutes(task.estimatedMinutes!)}`
                              }
                            >
                              <Timer className={cn('size-3', loggedFocus > 0 ? 'text-primary/80' : 'text-muted-foreground/70')} aria-hidden="true" />
                              {loggedFocus > 0 && task.estimatedMinutes
                                ? `${formatMinutes(loggedFocus)} / ${formatMinutes(task.estimatedMinutes)}`
                                : loggedFocus > 0
                                  ? formatMinutes(loggedFocus)
                                  : `~${formatMinutes(task.estimatedMinutes!)}`}
                            </span>
                          )}

                          <span className={cn('w-6 text-right text-xxs tabular-nums', PRIORITY_TEXT[task.priority])}>
                            {task.priority}
                          </span>

                          <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} done={done} />

                          {!done && focusEnabled && (
                            <button
                              type="button"
                              aria-label={`Focus on ${task.title}`}
                              title="Start focus session"
                              onClick={() => setFocusTarget({ taskId: task.id, title: task.title, projectId: task.projectId })}
                              className="hidden rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-primary group-hover:opacity-100 focus-visible:opacity-100 sm:inline-flex coarse:inline-flex coarse:opacity-100"
                            >
                              <Timer className="size-3.5" aria-hidden="true" />
                            </button>
                          )}

                          {!done && task.doDate !== today && (
                            <button
                              type="button"
                              aria-label={`Schedule ${task.title} for today`}
                              title="Do today"
                              onClick={() => patch(task.id, { doDate: today })}
                              className="hidden rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-primary group-hover:opacity-100 focus-visible:opacity-100 sm:inline-flex coarse:inline-flex coarse:opacity-100"
                            >
                              <Sun className="size-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}

        <ArchivedPanel type="Task" />
      </div>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        contentClassName="sm:w-[min(94vw,760px)]"
        title={open?.title ?? ''}
        editTitle="Edit task"
        subtitle={open ? `${open.status} · ${open.priority} · ${open.energy} energy` : undefined}
        badges={
          open && (
            <>
              <StatusBadge status={open.status} overrides={TASK_TONE} />
              <StatusBadge status={open.priority} overrides={PRIORITY_TONE} />
            </>
          )
        }
        renderEdit={(current, setCurrent) => (
          <TaskFields draft={current} setDraft={setCurrent} projects={projects} areas={areas} />
        )}
        onSave={save}
        actions={
          open && (
            <>
              {focusEnabled && open.status !== 'Done' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setFocusTarget({ taskId: open.id, title: open.title, projectId: open.projectId });
                    setOpenId(null);
                  }}
                >
                  <Timer className="size-4" aria-hidden="true" />
                  Focus
                </Button>
              )}
              <PlanTaskControl
                task={open}
                defaultDate={today}
                onPlan={(doDate, blockId) =>
                  patch(open.id, {
                    doDate,
                    blockId,
                    ...(doDate && open.status === 'Inbox' ? { status: 'Scheduled' as const } : {}),
                  })
                }
              />
              <Button size="sm" variant="outline" onClick={() => archive(open.id)}>
                <Archive className="size-4" aria-hidden="true" />
                Archive
              </Button>
            </>
          )
        }
      >
        {open && (
          <FactGrid>
            <Fact label="Do date" value={open.doDate} placeholder="No do date" emphasis />
            <Fact
              label="Deadline"
              value={open.deadline}
              placeholder="No deadline"
              emphasis={Boolean(open.deadline && open.deadline < today)}
            />
            <Fact label="Energy" value={`${open.energy} energy`} />
            <Fact
              label="Est. time needed"
              value={open.estimatedMinutes ? formatMinutes(open.estimatedMinutes) : undefined}
              placeholder="No estimate"
            />
            <Fact label="Day block" value={blockLabel(open.blockId)} placeholder="Unblocked" />
            <Fact
              label="Focus time"
              value={
                focusMinutesFor(focusSessions, { taskId: open.id })
                  ? formatMinutes(focusMinutesFor(focusSessions, { taskId: open.id }))
                  : undefined
              }
              placeholder="No focus logged"
            />
            <Fact label="Project" value={open.projectId ? projectById.get(open.projectId) : undefined} placeholder="No project" />
            <Fact label="Area" value={open.areaId ? areaById.get(open.areaId) : undefined} placeholder="No area" />
            <Fact
              label="Tags"
              value={
                parseTaskTags(open.tags).length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {parseTaskTags(open.tags).map((t) => (
                      <Badge key={t} variant="secondary" className="text-xxs font-normal">
                        {formatTag(t)}
                      </Badge>
                    ))}
                  </div>
                ) : undefined
              }
              placeholder="No tags"
              wide
            />
            <Fact label="Context" value={open.context} wide placeholder="No context recorded" />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}
