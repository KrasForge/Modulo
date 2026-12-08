// PARA inside Planner & Calendar (2026-11-23): quick capture, the next tasks to plan, focus sessions on
// tasks, the day's journal and the arcs strip. Each panel reads the shared PARA record directly.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Box, CalendarPlus, FolderKanban, Inbox, ListTodo, Map as MapIcon, Pause, Play, Plus, Square, Timer, X } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Popover, PopoverContent, PopoverTrigger, Progress, ToastAction, useToast } from '@/ui';
import { ChoiceInline, FilterChips } from './viewkit';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { newParaId, type InboxKind, type ParaData, type ParaInboxItem, type ParaTask, type Priority } from './para';
import { routeCapture, type ParaDestination } from '../../packs/para/paraRouting';
import { useParaStore } from './useParaStore';
import { addFocusSession, focusMinutesOn, formatMinutes, useFocusSessions } from './focusSessions';

const KINDS: InboxKind[] = ['Thought', 'Task', 'Idea', 'Link'];
const DESTINATIONS: { value: ParaDestination; label: string; icon: typeof ListTodo; key: keyof Pick<ParaData, 'tasks' | 'projects' | 'areas' | 'resources'> }[] = [
  { value: 'task', label: 'Task', icon: ListTodo, key: 'tasks' },
  { value: 'project', label: 'Project', icon: FolderKanban, key: 'projects' },
  { value: 'area', label: 'Area', icon: MapIcon, key: 'areas' },
  { value: 'resource', label: 'Resource', icon: Box, key: 'resources' },
];

/** Toolbar capture box: drops thoughts, tasks, ideas and links into the PARA inbox and files them inline. */
export function PlannerCapture() {
  const [para, persist, ready] = useParaStore();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<InboxKind>('Thought');
  const capture = () => {
    const text = title.trim();
    if (!text) return;
    // A link typed into the box keeps its URL as the detail, which is what routing reads.
    const detail = kind === 'Link' && /^https?:\/\//i.test(text) ? text : undefined;
    const item: ParaInboxItem = { id: newParaId('capture'), title: text, kind, detail, capturedAt: new Date().toISOString() };
    if (persist((current) => ({ ...current, inbox: [item, ...current.inbox] }))) setTitle('');
  };
  const route = (item: ParaInboxItem, destination: (typeof DESTINATIONS)[number]) => {
    let createdId: string | undefined;
    const filed = persist((current) => {
      const next = routeCapture(current, item, destination.value);
      createdId = (next[destination.key] as Array<{ id: string }>)[0]?.id;
      return next;
    });
    if (!filed) return;
    // Undo reverses only this filing, so edits made meanwhile (for example a day-note sync) are kept.
    const undo = () => persist((current) => ({
      ...current,
      inbox: [item, ...current.inbox.filter((entry) => entry.id !== item.id)],
      [destination.key]: (current[destination.key] as Array<{ id: string }>).filter((entry) => entry.id !== createdId),
    }));
    toast({
      title: `Filed as ${destination.label.toLowerCase()}`,
      description: `“${item.title}” left the inbox.`,
      action: <ToastAction altText={`Undo filing ${item.title}`} onClick={undo}>Undo</ToastAction>,
    });
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-8 text-xs">
          <Inbox aria-hidden="true" />
          Capture
          {para.inbox.length > 0 && <span className="tabular-nums text-muted-foreground">{para.inbox.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-96 flex-col gap-3 p-3">
        <div className="flex gap-2">
          <Input
            autoFocus
            value={title}
            disabled={!ready}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') capture(); }}
            placeholder="Capture a thought, task, idea or link…"
            aria-label="Capture"
            className="h-8 text-sm"
          />
          <Button size="sm" className="h-8" disabled={!ready || !title.trim()} onClick={capture} aria-label="Add to inbox"><Plus /></Button>
        </div>
        <FilterChips label="Capture kind" value={kind} onChange={setKind} options={KINDS.map((value) => ({ value, label: value }))} />
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {para.inbox.length === 0 && <p className="text-xs text-muted-foreground">Inbox is empty.</p>}
          {para.inbox.map((item) => (
            <div key={item.id} className="flex flex-col gap-1 rounded-md border border-border p-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="shrink-0">{item.kind}</Badge>
                <span className="truncate text-sm">{item.title}</span>
              </div>
              <div className="flex flex-wrap gap-1" role="group" aria-label={`File ${item.title}`}>
                {DESTINATIONS.map((destination) => (
                  <Button key={destination.value} size="sm" variant={destination.value === 'task' ? 'primary' : 'outline'} className="h-7 px-2 text-xs" onClick={() => route(item, destination)}>
                    <destination.icon aria-hidden="true" />{destination.label}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}


const BLOCK_OPTIONS = DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }));

/** "Plan" button: pick the do date and day block of a task. Used by Next up and the Tasks sheet. */
export function PlanTaskControl({ task, defaultDate, onPlan }: { task: ParaTask; defaultDate: string; onPlan: (doDate: string | undefined, blockId: DayBlockId | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(task.doDate ?? defaultDate);
  const [block, setBlock] = useState<string>(task.blockId ?? '');
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setDate(task.doDate ?? defaultDate); setBlock(task.blockId ?? ''); } }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" aria-label={`Plan ${task.title}`}><CalendarPlus aria-hidden="true" />Plan</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-2 p-3">
        <label className="flex flex-col gap-1 text-xs">Do date
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-8 text-sm" />
        </label>
        <ChoiceInline label="Day block" value={block} onChange={setBlock} options={BLOCK_OPTIONS} clearable clearLabel="No block" placeholder="No block" className="w-full" />
        <div className="flex justify-between gap-2">
          {task.doDate && <Button size="sm" variant="ghost" onClick={() => { onPlan(undefined, undefined); setOpen(false); }}>Unplan</Button>}
          <Button size="sm" className="ml-auto" disabled={!date} onClick={() => { onPlan(date, (block || undefined) as DayBlockId | undefined); setOpen(false); }}>Plan</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const PRIORITY_RANK: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const PLANNABLE = new Set<ParaTask['status']>(['Inbox', 'Next', 'Scheduled']);

/** Open tasks worth planning on `date`: overdue ones first, then by project and task priority. */
export function nextUpTasks(para: ParaData, date: string, limit = 8): ParaTask[] {
  const projects = new Map(para.projects.map((project) => [project.id, project]));
  const projectRank = (task: ParaTask) => {
    const project = task.projectId ? projects.get(task.projectId) : undefined;
    if (!project) return 4;
    return project.status === 'Active' ? PRIORITY_RANK[project.priority] : 4 + PRIORITY_RANK[project.priority];
  };
  return para.tasks
    .filter((task) => !task.archivedAt && PLANNABLE.has(task.status) && (!task.doDate || task.doDate < date))
    .filter((task) => !task.projectId || !projects.get(task.projectId)?.archivedAt)
    .sort((a, b) => Number(!(a.doDate && a.doDate < date)) - Number(!(b.doDate && b.doDate < date))
      || projectRank(a) - projectRank(b)
      || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'))
    .slice(0, limit);
}

/** Day sidebar card: the next open tasks, each one click from today or a day block. */
export function PlannerNextUp({ date, onOpenTasks }: { date: string; onOpenTasks: () => void }) {
  const [para, persist] = useParaStore();
  const tasks = useMemo(() => nextUpTasks(para, date), [para, date]);
  const projectName = (id?: string) => para.projects.find((project) => project.id === id)?.name;
  const plan = (id: string, doDate: string | undefined, blockId: DayBlockId | undefined) =>
    persist((current) => ({ ...current, tasks: current.tasks.map((task) => task.id === id ? { ...task, doDate, blockId, status: doDate && task.status === 'Inbox' ? 'Scheduled' : task.status } : task) }));
  if (tasks.length === 0) return null;
  return (
    <Card>
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm">Next up</CardTitle>
        <CardDescription className="text-xs">Open tasks without a date, overdue first.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 p-4 pt-0">
        {tasks.map((task) => (
          <div key={task.id} className="flex flex-col gap-1">
            <span className="truncate text-sm" title={task.title}>{task.title}</span>
            <span className="truncate text-xxs text-muted-foreground">
              {task.priority}{projectName(task.projectId) ? ` · ${projectName(task.projectId)}` : ''}{task.doDate ? ` · was ${task.doDate}` : ''}
            </span>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => plan(task.id, date, undefined)}>Today</Button>
              <ChoiceInline
                label={`Put ${task.title} in a day block`}
                value=""
                placeholder="Block…"
                options={BLOCK_OPTIONS}
                onChange={(blockId) => plan(task.id, date, blockId as DayBlockId)}
                className="min-w-0 flex-1"
              />
            </div>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="self-start px-0 text-xs" onClick={onOpenTasks}>All tasks <ArrowRight aria-hidden="true" /></Button>
      </CardContent>
    </Card>
  );
}

export interface FocusTarget { taskId?: string; title?: string; projectId?: string }

/** Focus bar under the Planner toolbar: a countdown for one task (or none) that logs its minutes. */
export function PlannerFocusBar({ target, onClose }: { target: FocusTarget; onClose: () => void }) {
  const sessions = useFocusSessions();
  const { toast } = useToast();
  const [length, setLength] = useState(25);
  const [startedAt, setStartedAt] = useState<number | null>(() => Date.now());
  const [banked, setBanked] = useState(0); // seconds run before the latest pause
  const [now, setNow] = useState(() => Date.now());
  const logged = useRef(false);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = banked + (startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000)));
  const remaining = Math.max(0, length * 60 - elapsed);
  const log = (minutes: number) => {
    if (logged.current || minutes < 1) return;
    logged.current = true;
    sessions.set(addFocusSession(sessions.value, { taskId: target.taskId, taskTitle: target.title, projectId: target.projectId, minutes }));
    toast({ title: `${formatMinutes(minutes)} of focus logged`, description: target.title });
  };
  // Completes once when the countdown reaches zero; `log` guards against a second entry.
  useEffect(() => {
    if (remaining === 0 && startedAt !== null) { log(length); setStartedAt(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log and length are read at completion time
  }, [remaining, startedAt]);
  const display = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const pause = () => { setBanked(elapsed); setStartedAt(null); };
  const resume = () => { setNow(Date.now()); setStartedAt(Date.now()); };
  const stop = () => { log(Math.floor(elapsed / 60)); onClose(); };
  const done = remaining === 0;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-2/60 px-4 py-2" role="region" aria-label="Focus session">
      <Timer className="size-4 text-primary" aria-hidden="true" />
      <span className="min-w-0 truncate text-sm font-medium">{target.title ?? 'Focus'}</span>
      <span className="font-mono text-lg font-semibold tabular-nums" aria-live="polite">{display}</span>
      {elapsed === 0 && [25, 50, 90].map((value) => (
        <Button key={value} size="sm" variant={length === value ? 'primary' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setLength(value)}>{value}m</Button>
      ))}
      <div className="ml-auto flex gap-1">
        {!done && (startedAt === null
          ? <Button size="sm" variant="outline" className="h-7" onClick={resume}><Play aria-hidden="true" />Resume</Button>
          : <Button size="sm" variant="outline" className="h-7" onClick={pause}><Pause aria-hidden="true" />Pause</Button>)}
        {done
          ? <Button size="sm" variant="ghost" className="h-7" onClick={onClose} aria-label="Close focus bar"><X /></Button>
          : <Button size="sm" variant="outline" className="h-7" onClick={stop}><Square aria-hidden="true" />Stop &amp; log</Button>}
      </div>
    </div>
  );
}

/** Day sidebar card: focus time on this day, by task. */
export function PlannerFocusToday({ date }: { date: string }) {
  const sessions = useFocusSessions().value;
  const total = focusMinutesOn(sessions, date);
  const byTask = useMemo(() => {
    const totals = new Map<string, number>();
    for (const session of sessions) {
      const day = new Date(session.completedAt);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      if (key !== date) continue;
      const label = session.taskTitle ?? session.noteTitle ?? 'Unlinked';
      totals.set(label, (totals.get(label) ?? 0) + session.minutes);
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [sessions, date]);
  if (total === 0) return null;
  return (
    <Card>
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm">Focus · {formatMinutes(total)}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 p-4 pt-0">
        {byTask.map(([label, minutes]) => (
          <div key={label} className="flex justify-between gap-2 text-xs"><span className="truncate">{label}</span><span className="tabular-nums text-muted-foreground">{formatMinutes(minutes)}</span></div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Active and closing arcs, highest level first. */
export function activeArcs(para: ParaData) {
  const rank = { 'Core Arc': 0, Goal: 1, Milestone: 2 } as const;
  return para.goals.filter((goal) => !goal.archivedAt && (goal.status === 'Active' || goal.status === 'Closing'))
    .sort((a, b) => rank[a.level] - rank[b.level] || b.progress - a.progress);
}

/** Strip above Week, Month and Year: where the active arcs stand. */
export function PlannerArcsStrip({ onOpenArcs }: { onOpenArcs: () => void }) {
  const [para] = useParaStore();
  const arcs = activeArcs(para);
  if (arcs.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto border-b border-border px-4 py-2" role="list" aria-label="Active arcs">
      {arcs.map((arc) => (
        <button key={arc.id} type="button" role="listitem" onClick={onOpenArcs} title={arc.horizon ? `${arc.title} · ${arc.horizon}` : arc.title}
          className="flex w-48 shrink-0 flex-col gap-1 rounded-md border border-border px-2.5 py-1.5 text-left hover:bg-surface-2">
          <span className="flex items-center gap-1.5 text-xs"><span className="truncate font-medium">{arc.title}</span><span className="ml-auto tabular-nums text-muted-foreground">{Math.round(arc.progress)}%</span></span>
          <Progress value={arc.progress} className="h-1.5" aria-label={`${arc.title} progress`} />
          <span className="truncate text-xxs text-muted-foreground">{arc.level}{arc.status === 'Closing' ? ' · closing' : ''}</span>
        </button>
      ))}
    </div>
  );
}
