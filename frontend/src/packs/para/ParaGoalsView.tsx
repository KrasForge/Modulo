import { useMemo, useState, type FormEvent } from 'react';
import { Archive, Check, ChevronsUpDown, Minus, Plus, Target } from 'lucide-react';
import {
  Button,
  Combobox,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Progress,
  Textarea,
  cn,
} from '@/ui';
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
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import {
  GOAL_LEVELS,
  GOAL_STATUSES,
  newParaId,
  type ParaArea,
  type ParaGoal,
} from '../../features/workspace/para';
import { useParaStore } from '../../features/workspace/useParaStore';

const GOAL_TONE: Record<string, StatusVariant> = {
  emerging: 'outline',
  active: 'info',
  closing: 'warning',
  archived: 'secondary',
};

const emptyGoal = (): ParaGoal => ({
  id: newParaId('goal'),
  title: '',
  level: 'Goal',
  status: 'Active',
  progress: 0,
  areaIds: [],
});

const arcLevelLabel = (level: ParaGoal['level']): string => (level === 'Goal' ? 'Arc' : level);

function SubareaPicker({
  id,
  value,
  onChange,
  areas,
  areaNames,
}: {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  areas: ParaArea[];
  areaNames: ReadonlyMap<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const selected = areas.filter((area) => value.includes(area.id));
  const summary =
    selected.length === 0
      ? 'Select subareas…'
      : selected.length === 1
        ? selected[0].name
        : `${selected.length} subareas selected`;
  const toggle = (areaId: string) =>
    onChange(value.includes(areaId) ? value.filter((existing) => existing !== areaId) : [...value, areaId]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span className={cn('truncate', selected.length === 0 && 'text-muted-foreground')}>{summary}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(92vw,28rem)] p-0">
        <Command>
          <CommandInput placeholder="Search subareas…" />
          <CommandList>
            <CommandEmpty>No matching subareas.</CommandEmpty>
            <CommandGroup>
              {areas.map((area) => {
                const checked = value.includes(area.id);
                return (
                  <CommandItem
                    key={area.id}
                    value={`${area.name} ${area.parentId ? areaNames.get(area.parentId) ?? '' : ''}`}
                    onSelect={() => toggle(area.id)}
                  >
                    <Check className={cn('size-4', checked ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{area.name}</span>
                    {area.parentId && areaNames.get(area.parentId) && (
                      <span className="truncate text-xs text-muted-foreground">{areaNames.get(area.parentId)}</span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function GoalFields({
  draft,
  setDraft,
  areas,
  areaNames,
}: {
  draft: ParaGoal;
  setDraft: (next: ParaGoal) => void;
  areas: ParaArea[];
  areaNames: ReadonlyMap<string, string>;
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <FieldGroup legend="Direction" columns={2} contentClassName="gap-y-4">
        <Field label="Title" hint="An outcome or direction, not a task." className="sm:col-span-2" layout="stacked">
          <Textarea
            rows={2}
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
        </Field>
        <Choice
          label="Level"
          value={draft.level}
          options={GOAL_LEVELS.map((level) => ({ value: level, label: arcLevelLabel(level) }))}
          onChange={(level) => setDraft({ ...draft, level: level as ParaGoal['level'] })}
          layout="stacked"
        />
        <Choice
          label="Status"
          value={draft.status}
          options={GOAL_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as ParaGoal['status'] })}
          layout="stacked"
        />
        <Field label="Horizon" hint="The quarter this arc lives in, e.g. “2026 Q4”." layout="stacked">
          <Input
            value={draft.horizon ?? ''}
            onChange={(event) => setDraft({ ...draft, horizon: event.target.value || undefined })}
          />
        </Field>
        <Field label="Progress" hint="Percent complete, 0–100." layout="stacked">
          <Input
            type="number"
            min={0}
            max={100}
            value={draft.progress}
            onChange={(event) =>
              setDraft({ ...draft, progress: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })
            }
          />
        </Field>
      </FieldGroup>
      <FieldGroup legend="Scope" columns={1} contentClassName="gap-y-4">
        <Field label="Subareas" hint="Choose every responsibility this Arc should guide." layout="stacked">
          <SubareaPicker
            value={draft.areaIds}
            onChange={(areaIds) => setDraft({ ...draft, areaIds })}
            areas={areas}
            areaNames={areaNames}
          />
        </Field>
      </FieldGroup>
    </div>
  );
}

export function ParaGoalsView() {
  const [data, persist] = useParaStore();
  const [draft, setDraft] = useState(emptyGoal);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickHorizon, setQuickHorizon] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [horizonFilter, setHorizonFilter] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const areas = useMemo(
    () => data.areas.filter((area) => !area.archivedAt && area.parentId).sort((a, b) => a.name.localeCompare(b.name)),
    [data.areas],
  );
  const areaNamesById = useMemo(
    () => new Map(data.areas.map((area) => [area.id, area.name])),
    [data.areas],
  );
  const goals = useMemo(() => data.goals.filter((goal) => !goal.archivedAt), [data.goals]);

  const horizons = useMemo(
    () => [...new Set(goals.map((g) => g.horizon).filter((h): h is string => Boolean(h)))].sort(),
    [goals],
  );

  const add = () => {
    if (!draft.title.trim()) return;
    persist((current) => ({ ...current, goals: [{ ...draft, title: draft.title.trim() }, ...current.goals] }));
    setDraft(emptyGoal());
  };

  const quickAdd = (event: FormEvent) => {
    event.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    persist((current) => ({
      ...current,
      goals: [
        {
          id: newParaId('goal'),
          title,
          level: 'Goal',
          status: status !== 'all' && status !== 'Archived' ? (status as ParaGoal['status']) : 'Active',
          horizon: quickHorizon.trim() || horizonFilter || undefined,
          progress: 0,
          areaIds: [],
        },
        ...current.goals,
      ],
    }));
    setQuickTitle('');
  };

  const save = (next: ParaGoal) =>
    persist((current) => ({
      ...current,
      goals: current.goals.map((goal) => (goal.id === next.id ? next : goal)),
    }));

  const nudgeProgress = (goal: ParaGoal, delta: number) => {
    const next = Math.max(0, Math.min(100, goal.progress + delta));
    save({ ...goal, progress: next });
  };

  const archive = (id: string) => {
    persist((current) => ({
      ...current,
      goals: current.goals.map((goal) =>
        goal.id === id ? { ...goal, archivedAt: new Date().toISOString(), status: 'Archived' } : goal,
      ),
    }));
    setOpenId(null);
  };

  const scoped = useMemo(
    () => (horizonFilter ? goals.filter((g) => g.horizon === horizonFilter) : goals),
    [goals, horizonFilter],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scoped
      .filter((goal) => {
        if (status !== 'all' && goal.status !== status) return false;
        if (!needle) return true;
        const subText = goal.areaIds.map((id) => areaNamesById.get(id) ?? '').join(' ');
        return `${goal.title} ${goal.level} ${goal.horizon ?? ''} ${subText}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => b.progress - a.progress);
  }, [scoped, query, status, areaNamesById]);

  const open = goals.find((goal) => goal.id === openId) ?? null;
  const selectedAreaNames = (ids: string[]) =>
    ids.map((id) => areaNamesById.get(id)).filter((name): name is string => Boolean(name));

  return (
    <ViewShell
      title="Arcs"
      icon={Target}
      actions={
        <PopoverEditor title="Add arc">
          <GoalFields draft={draft} setDraft={setDraft} areas={areas} areaNames={areaNamesById} />
          <Button onClick={add} disabled={!draft.title.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add arc
          </Button>
        </PopoverEditor>
      }
    >
      <div className="mx-auto max-w-5xl space-y-4">
        {/* Inline Quick-Add */}
        <form onSubmit={quickAdd} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
          <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Quick add arc"
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            placeholder="Define a quarterly arc or direction and press Enter…"
            className="h-8 min-w-48 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
          />
          <Input
            aria-label="Quick add arc horizon"
            value={quickHorizon}
            onChange={(e) => setQuickHorizon(e.target.value)}
            placeholder="2026 Q4"
            className="h-7 w-24 text-xs"
          />
          <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!quickTitle.trim()}>
            Add
          </Button>
        </form>

        {/* Compact Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter arcs by status" className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/60 p-0.5">
            {[{ value: 'all', label: 'All' }, ...GOAL_STATUSES.map((s) => ({ value: s, label: s }))].map((item) => {
              const count = item.value === 'all' ? scoped.length : scoped.filter((g) => g.status === item.value).length;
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
            <SearchInput value={query} onChange={setQuery} placeholder="Search…" label="Search arcs" className="w-40 sm:w-48" />
            {horizons.length > 0 && (
              <Combobox
                aria-label="Filter arcs by horizon"
                value={horizonFilter}
                onValueChange={setHorizonFilter}
                options={[{ value: '', label: 'All horizons' }, ...horizons.map((h) => ({ value: h, label: h }))]}
                searchable={false}
                className="h-8 min-w-32 px-2.5 text-xs"
              />
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={Target}
              title={goals.length === 0 ? 'No arcs' : 'No arcs match'}
              description={
                goals.length === 0
                  ? 'Add an arc above, then connect the subareas it guides.'
                  : 'Try another search, horizon, or status filter.'
              }
            />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {filtered.map((goal) => {
              const names = selectedAreaNames(goal.areaIds);
              const shownNames = names.slice(0, 3);
              const extra = names.length - shownNames.length;
              return (
                <article
                  key={goal.id}
                  className="group flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/45"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setOpenId(goal.id)}
                      className="min-w-0 flex-1 text-left text-sm font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {goal.title}
                    </button>
                    <StatusBadge status={goal.status} overrides={GOAL_TONE} />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xxs text-muted-foreground">
                    <span className="rounded bg-muted/70 px-1.5 py-0.5">{arcLevelLabel(goal.level)}</span>
                    {goal.horizon && <span>{goal.horizon}</span>}
                    {shownNames.map((name) => (
                      <span key={name} className="rounded bg-muted/50 px-1.5 py-0.5 text-muted-foreground">
                        {name}
                      </span>
                    ))}
                    {extra > 0 && <span className="tabular-nums text-muted-foreground/80">+{extra}</span>}
                  </div>

                  <div className="mt-auto flex items-center gap-2 pt-1">
                    <Progress value={goal.progress} className="h-1.5 flex-1" />
                    <span className="w-9 text-right text-xs font-medium tabular-nums text-foreground">{goal.progress}%</span>
                    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100">
                      <button
                        type="button"
                        aria-label={`Decrease ${goal.title} progress`}
                        disabled={goal.progress <= 0}
                        onClick={() => nudgeProgress(goal, -10)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      >
                        <Minus className="size-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Increase ${goal.title} progress`}
                        disabled={goal.progress >= 100}
                        onClick={() => nudgeProgress(goal, 10)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      >
                        <Plus className="size-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <ArchivedPanel type="Goal" />
      </div>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.title ?? ''}
        subtitle={open ? `${arcLevelLabel(open.level)} · ${open.status}` : undefined}
        badges={open && <StatusBadge status={open.status} overrides={GOAL_TONE} />}
        renderEdit={(current, setCurrent) => (
          <GoalFields draft={current} setDraft={setCurrent} areas={areas} areaNames={areaNamesById} />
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
              label="Progress"
              wide
              emphasis
              value={
                <span className="flex items-center gap-2">
                  <Progress value={open.progress} className="h-1.5 flex-1" />
                  <span className="tabular-nums">{open.progress}%</span>
                </span>
              }
            />
            <Fact label="Level" value={arcLevelLabel(open.level)} />
            <Fact label="Horizon" value={open.horizon} placeholder="No horizon set" />
            <Fact
              label="Subareas"
              wide
              value={selectedAreaNames(open.areaIds).join(', ')}
              placeholder="No subareas connected"
            />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}
