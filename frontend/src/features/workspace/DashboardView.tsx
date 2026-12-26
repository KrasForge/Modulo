import { useNavigate } from 'react-router-dom';
import { listRuns, getRunSummary, type WorkflowRun } from '../executions/runService';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BriefcaseBusiness,
  CalendarCheck,
  CheckCircle2,
  Clapperboard,
  Clock,
  FileText,
  Flame,
  HeartPulse,
  Inbox,
  Layers,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Timer,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { CoreNote } from '@modulo/core';
import { Badge, Button, Card, Separator, cn } from '@/ui';
import { isAnchored, relativeTime } from './workspaceUtils';
import { dayKey } from './noteDates';
import type { ParaData, ParaTask } from './para';
import { habitCount, habitsOn, routineDone, routinesOn, type RoutinesData } from './routines';
import type { FocusContexts } from './contexts/focusContexts';

export interface DashboardViewProps {
  notes: CoreNote[];
  /** Not all notes are here yet, so there is nothing to count. */
  loading?: boolean;
  installedPlugins: Set<string>;
  walletAddress?: string;
  userName?: string;
  inboxCount?: number;
  paraData?: ParaData;
  routinesData?: RoutinesData;
  mediaActiveCount?: number;
  focusContexts?: FocusContexts;
  onSelectContext?: (slot: number) => void;
  onOpenNote: (id: number) => void;
  onNewNote?: () => void;
  onQuickCapture?: () => void;
  onOpenSearch?: () => void;
  onOpenBlueprints: () => void;
  onOpenMarketplace: () => void;
  onNavigate?: (viewId: string) => void;
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function SectionRule({ label, right }: { label: string; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <span className="font-mono text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</span>
      <Separator className="flex-1" />
      {right}
    </div>
  );
}

interface HubLaunchSpec {
  id: string;
  label: string;
  subtitle: string;
  shortcut: string;
  icon: LucideIcon;
  badgeText?: string;
  badgeVariant?: 'secondary' | 'warning' | 'success' | 'info';
  quickLinks: { label: string; viewId: string }[];
}

interface ActivityEvent {
  at: number;
  kind: 'workflow' | 'note' | 'anchor';
  text: string;
  onClick?: () => void;
}

const PRIORITY_RANK: Record<ParaTask['priority'], number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

export function DashboardView({
  notes,
  loading,
  installedPlugins,
  walletAddress,
  userName,
  inboxCount,
  paraData,
  routinesData,
  mediaActiveCount,
  focusContexts,
  onSelectContext,
  onOpenNote,
  onNewNote,
  onQuickCapture,
  onOpenSearch,
  onOpenBlueprints,
  onOpenMarketplace,
  onNavigate,
}: DashboardViewProps) {
  const navigate = useNavigate();
  const goTo = (viewId: string) => {
    if (onNavigate) onNavigate(viewId);
    else navigate(`/app/${viewId}`);
  };

  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [runCount, setRunCount] = useState<number | null>(null);
  const [runError, setRunError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listRuns(new URLSearchParams({ size: '9' }), controller.signal), getRunSummary(controller.signal)])
      .then(([page, summary]) => {
        if (!controller.signal.aborted) {
          setRuns(page.items);
          setRunCount(summary.counts.reduce((sum, row) => sum + Number(row.count), 0));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setRunError(true);
      });
    return () => controller.abort();
  }, []);

  const todayIso = useMemo(() => dayKey(new Date()), []);
  const todayDisplay = useMemo(
    () => new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
    [],
  );
  const firstName = userName?.trim().split(/\s+/)[0];

  const anchoredCount = useMemo(() => notes.filter(isAnchored).length, [notes]);

  const openTasks = useMemo(() => {
    if (!paraData) return [];
    return paraData.tasks.filter((task) => !task.archivedAt && task.status !== 'Done');
  }, [paraData]);

  const dueTodayOrOverdue = useMemo(
    () =>
      openTasks.filter((task) => {
        const due = task.doDate || task.deadline;
        return Boolean(due && due <= todayIso);
      }),
    [openTasks, todayIso],
  );

  const focusTasks = useMemo(() => {
    const sorted = [...openTasks].sort((a, b) => {
      const aDue = a.doDate || a.deadline || '9999-99-99';
      const bDue = b.doDate || b.deadline || '9999-99-99';
      const aUrgent = aDue <= todayIso ? 0 : 1;
      const bUrgent = bDue <= todayIso ? 0 : 1;
      if (aUrgent !== bUrgent) return aUrgent - bUrgent;
      if (aUrgent === 0 && aDue !== bDue) return aDue.localeCompare(bDue);
      return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    });
    return sorted.slice(0, 6);
  }, [openTasks, todayIso]);

  const activeProjectsCount = useMemo(
    () => (paraData ? paraData.projects.filter((p) => !p.archivedAt && p.status === 'Active').length : 0),
    [paraData],
  );

  const paraCaptureCount = paraData?.inbox.length ?? 0;
  const totalInboxCount = (inboxCount ?? 0) + paraCaptureCount;

  const todayRoutinesSummary = useMemo(() => {
    if (!routinesData) return { done: 0, total: 0, routines: [] as { id: string; title: string; done: boolean }[] };
    const todaysRoutines = routinesOn(routinesData, todayIso);
    const todaysHabits = habitsOn(routinesData, todayIso);
    const rDone = todaysRoutines.filter((r) => routineDone(routinesData, r.id, todayIso)).length;
    const hDone = todaysHabits.filter((h) => habitCount(routinesData, h.id, todayIso) >= h.target).length;
    return {
      done: rDone + hDone,
      total: todaysRoutines.length + todaysHabits.length,
      routines: [
        ...todaysRoutines.map((r) => ({ id: r.id, title: r.title, done: routineDone(routinesData, r.id, todayIso) })),
        ...todaysHabits.map((h) => ({ id: h.id, title: h.title, done: habitCount(routinesData, h.id, todayIso) >= h.target })),
      ].slice(0, 5),
    };
  }, [routinesData, todayIso]);

  const activeContextsList = useMemo(
    () => (focusContexts?.contexts ?? []).filter((c) => !c.parked),
    [focusContexts],
  );
  const parkedContextsCount = useMemo(
    () => (focusContexts?.contexts ?? []).filter((c) => Boolean(c.parked)).length,
    [focusContexts],
  );

  const recentNotes = useMemo(
    () =>
      [...notes]
        .sort((a, b) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime())
        .slice(0, 6),
    [notes],
  );

  const activity = useMemo<ActivityEvent[]>(() => {
    const events: ActivityEvent[] = [];
    runs.forEach((run) => {
      events.push({
        at: new Date(run.created_at).getTime(),
        kind: 'workflow',
        text: `${run.state.toLowerCase()} · ${run.blueprint_name ?? 'Deleted Blueprint'}`,
        onClick: () => navigate(`/app/executions?run=${encodeURIComponent(run.id)}`),
      });
    });
    notes.forEach((n) => {
      const at = new Date(n.updatedAt ?? 0).getTime();
      events.push({ at, kind: 'note', text: `note saved · ${n.title}`, onClick: () => onOpenNote(n.id) });
      if (isAnchored(n)) {
        events.push({ at, kind: 'anchor', text: `anchored on-chain · ${n.title}`, onClick: () => onOpenNote(n.id) });
      }
    });
    return events
      .filter((e) => Number.isFinite(e.at) && e.at > 0)
      .sort((a, b) => b.at - a.at)
      .slice(0, 7);
  }, [runs, notes, navigate, onOpenNote]);

  const hubCards = useMemo<HubLaunchSpec[]>(
    () => [
      {
        id: 'time-tasks',
        label: 'Time & Tasks',
        subtitle: 'Calendar, PARA tasks, routines & focus',
        shortcut: 'Alt+1',
        icon: CalendarCheck,
        badgeText: dueTodayOrOverdue.length > 0 ? `${dueTodayOrOverdue.length} due today` : openTasks.length > 0 ? `${openTasks.length} open` : undefined,
        badgeVariant: dueTodayOrOverdue.length > 0 ? 'warning' : 'secondary',
        quickLinks: [
          { label: 'Planner', viewId: 'planner' },
          { label: 'Tasks', viewId: 'para-tasks' },
          { label: 'Routines', viewId: 'routines-habits' },
          { label: 'Focus', viewId: 'focus' },
        ],
      },
      {
        id: 'inbox',
        label: 'Inbox',
        subtitle: 'Personal capture triage & signed gates',
        shortcut: 'Alt+2',
        icon: Inbox,
        badgeText: totalInboxCount > 0 ? `${totalInboxCount} pending` : 'Clear',
        badgeVariant: totalInboxCount > 0 ? 'warning' : 'success',
        quickLinks: [
          { label: 'Triage', viewId: 'triage' },
          { label: 'Captures', viewId: 'para-capture' },
          { label: 'Approvals', viewId: 'approvals' },
        ],
      },
      {
        id: 'work',
        label: 'Work & Missions',
        subtitle: 'Workspaces, creative studio, audits & runs',
        shortcut: 'Alt+3',
        icon: BriefcaseBusiness,
        badgeText: activeContextsList.length > 0 ? `${activeContextsList.length} active` : activeProjectsCount > 0 ? `${activeProjectsCount} projects` : undefined,
        badgeVariant: 'info',
        quickLinks: [
          { label: 'Workspaces', viewId: 'workspaces' },
          { label: 'Missions', viewId: 'missions' },
          { label: 'Production', viewId: 'music-track-lab' },
          { label: 'Executions', viewId: 'executions' },
        ],
      },
      {
        id: 'knowledge',
        label: 'Knowledge',
        subtitle: 'Linked notes, dossiers, library & drills',
        shortcut: 'Alt+4',
        icon: BookMarked,
        badgeText: loading ? '…' : `${notes.length} notes`,
        badgeVariant: 'secondary',
        quickLinks: [
          { label: 'Notes', viewId: 'notes' },
          { label: 'Graph', viewId: 'graph' },
          { label: 'Dossiers', viewId: 'dossiers' },
          { label: 'Flashcards', viewId: 'flashcards-spaced-repetition' },
        ],
      },
      {
        id: 'media',
        label: 'Media',
        subtitle: 'All media across written, watched, audio & games',
        shortcut: 'Alt+5',
        icon: Clapperboard,
        badgeText: mediaActiveCount && mediaActiveCount > 0 ? `${mediaActiveCount} active` : '8 formats',
        badgeVariant: 'secondary',
        quickLinks: [
          { label: 'All media', viewId: 'media-library' },
          { label: 'Written', viewId: 'media-family-written' },
          { label: 'Watched', viewId: 'media-family-watched' },
          { label: 'Listened', viewId: 'media-family-listened' },
          { label: 'Played', viewId: 'media-family-played' },
        ],
      },
      {
        id: 'life',
        label: 'Life',
        subtitle: 'Health, finance, home inventory & journal',
        shortcut: 'Alt+6',
        icon: HeartPulse,
        badgeText: todayRoutinesSummary.total > 0 ? `${todayRoutinesSummary.done}/${todayRoutinesSummary.total} habits` : undefined,
        badgeVariant: todayRoutinesSummary.total > 0 && todayRoutinesSummary.done === todayRoutinesSummary.total ? 'success' : 'secondary',
        quickLinks: [
          { label: 'Health', viewId: 'health-tracker' },
          { label: 'Finance', viewId: 'finance-review' },
          { label: 'Inventory', viewId: 'home-inventory' },
          { label: 'Journal', viewId: 'journal-reflection' },
        ],
      },
    ],
    [
      dueTodayOrOverdue.length,
      openTasks.length,
      totalInboxCount,
      activeContextsList.length,
      activeProjectsCount,
      loading,
      notes.length,
      mediaActiveCount,
      todayRoutinesSummary.done,
      todayRoutinesSummary.total,
    ],
  );

  const DOT: Record<ActivityEvent['kind'], string> = {
    workflow: 'bg-primary',
    note: 'bg-info',
    anchor: 'bg-success',
  };

  const habitPct =
    todayRoutinesSummary.total > 0
      ? Math.round((todayRoutinesSummary.done / todayRoutinesSummary.total) * 100)
      : 0;

  return (
    <div className="flex-1 animate-fade-in overflow-y-auto">
      <div className="mx-auto max-w-6xl px-5 py-6 md:px-10 md:py-8">
        {/* Command Center Masthead */}
        <header className="mb-7 flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">{todayDisplay}</p>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
                {greeting()}
                {firstName ? `, ${firstName}` : ''}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1">
                <Workflow className="size-3.5 text-primary" aria-hidden="true" />
                <span className="font-semibold text-foreground">{runCount ?? '–'}</span>
                <span>runs</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1">
                <FileText className="size-3.5 text-info" aria-hidden="true" />
                <span className="font-semibold text-foreground">{loading ? '–' : notes.length}</span>
                <span>notes</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                <span className="font-semibold text-foreground">{installedPlugins.size}</span>
                <span>plugins</span>
              </span>
              {anchoredCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 text-success">
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  <span className="font-semibold">{anchoredCount}</span>
                  <span>anchored</span>
                </span>
              )}
            </div>
          </div>

          {/* Spotlight Search + Quick Actions Bar */}
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface/80 p-3 shadow-sm md:flex-row md:items-center">
            <button
              type="button"
              onClick={() => (onOpenSearch ? onOpenSearch() : goTo('semantic-search'))}
              className="flex min-h-10 flex-1 items-center gap-2.5 rounded-lg border border-border-strong bg-background px-3.5 text-left text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="flex-1 truncate">Search notes, plugins, hubs, or run a command…</span>
              <kbd className="hidden rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xxs text-muted-foreground sm:inline-block">
                Ctrl K
              </kbd>
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" onClick={() => (onNewNote ? onNewNote() : goTo('notes'))}>
                <Plus className="size-3.5" aria-hidden="true" />
                New Note
              </Button>
              <Button size="sm" variant="secondary" onClick={() => (onQuickCapture ? onQuickCapture() : goTo('para-capture'))}>
                <Inbox className="size-3.5" aria-hidden="true" />
                Capture
              </Button>
              <Button size="sm" variant="outline" onClick={() => goTo('focus')}>
                <Timer className="size-3.5" aria-hidden="true" />
                Focus
              </Button>
              <Button size="sm" variant="outline" onClick={onOpenBlueprints}>
                <Workflow className="size-3.5" aria-hidden="true" />
                Missions
              </Button>
              <Button size="sm" variant="ghost" onClick={onOpenMarketplace} aria-label="Marketplace">
                <Store className="size-3.5" aria-hidden="true" />
                Plugins
              </Button>
            </div>
          </div>
        </header>

        {/* 6-Hub Quick Launcher */}
        <section aria-label="Hub launcher" className="mb-8">
          <SectionRule
            label="Workspaces & Hubs"
            right={
              <button
                type="button"
                onClick={() => goTo('settings')}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <Settings className="size-3.5" aria-hidden="true" />
                Settings
              </button>
            }
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {hubCards.map((hub) => {
              const Icon = hub.icon;
              return (
                <Card
                  key={hub.id}
                  className="group flex flex-col justify-between gap-3 border-border bg-surface/70 p-4 transition-all hover:border-primary/40 hover:bg-surface"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => goTo(hub.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-primary transition-colors group-hover:border-primary/40 group-hover:bg-primary/10">
                          <Icon className="size-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                              {hub.label}
                            </span>
                            <span className="font-mono text-xxs text-muted-foreground">{hub.shortcut}</span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{hub.subtitle}</p>
                        </div>
                      </button>
                      {hub.badgeText && (
                        <Badge variant={hub.badgeVariant ?? 'secondary'} className="shrink-0">
                          {hub.badgeText}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {hub.quickLinks.map((link) => (
                      <button
                        key={link.viewId}
                        type="button"
                        onClick={() => goTo(link.viewId)}
                        className="rounded-md border border-border bg-background/70 px-2 py-0.5 text-xxs font-medium text-subtle-foreground transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {link.label}
                      </button>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Live Command Center 2-Column Workspace */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Today's Focus + Active Workspaces & Live Runs */}
          <div className="flex flex-col gap-6 lg:col-span-7">
            {/* Today's Tasks, Calendar & Habits */}
            <section aria-label="Today's focus">
              <SectionRule
                label="Today's Focus"
                right={
                  <div className="flex items-center gap-3 text-xs">
                    <button type="button" onClick={() => goTo('planner')} className="text-muted-foreground transition-colors hover:text-foreground">
                      Planner
                    </button>
                    <button type="button" onClick={() => goTo('para-tasks')} className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground">
                      All tasks <ArrowRight className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                }
              />
              <Card className="divide-y divide-border border-border bg-surface/60">
                <div className="p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      Priority & due tasks
                    </span>
                    <span className="font-mono text-xxs text-muted-foreground">
                      {dueTodayOrOverdue.length} due today · {openTasks.length} open
                    </span>
                  </div>
                  {focusTasks.length === 0 ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
                      <span>No open tasks queued right now.</span>
                      <Button size="sm" variant="outline" onClick={() => goTo('para-tasks')}>
                        Open Tasks
                      </Button>
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {focusTasks.map((task) => {
                        const due = task.doDate || task.deadline;
                        const overdue = Boolean(due && due < todayIso);
                        const isToday = due === todayIso;
                        return (
                          <li key={task.id}>
                            <button
                              type="button"
                              onClick={() => goTo('para-tasks')}
                              className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span className="min-w-0 flex-1 truncate text-foreground">{task.title}</span>
                              {due && (
                                <span
                                  className={cn(
                                    'shrink-0 font-mono text-xxs',
                                    overdue ? 'text-destructive' : isToday ? 'text-warning' : 'text-muted-foreground',
                                  )}
                                >
                                  {isToday ? 'Today' : due}
                                </span>
                              )}
                              <Badge variant={task.priority === 'P1' ? 'warning' : 'secondary'} className="shrink-0">
                                {task.priority}
                              </Badge>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Today's Routines & Habits Strip */}
                <div className="flex flex-col gap-2.5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Flame className="size-3.5 text-primary" aria-hidden="true" />
                      Routines & habits today
                    </span>
                    <button
                      type="button"
                      onClick={() => goTo('routines-habits')}
                      className="inline-flex items-center gap-1 font-mono text-xxs text-muted-foreground hover:text-foreground"
                    >
                      {todayRoutinesSummary.total > 0
                        ? `${todayRoutinesSummary.done}/${todayRoutinesSummary.total} (${habitPct}%)`
                        : 'Configure'}
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                  {todayRoutinesSummary.total > 0 && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${habitPct}%` }}
                      />
                    </div>
                  )}
                  {todayRoutinesSummary.routines.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {todayRoutinesSummary.routines.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => goTo('routines-habits')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xxs transition-colors',
                            item.done
                              ? 'border-success/30 bg-success/10 text-success'
                              : 'border-border bg-background/70 text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                          <span className="max-w-[160px] truncate">{item.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            </section>

            {/* Active Workspaces / Contexts & Live Runs */}
            <section aria-label="Active workspaces and runs">
              <SectionRule
                label="Active Workspaces & Live Runs"
                right={
                  <div className="flex items-center gap-3 text-xs">
                    <button type="button" onClick={() => goTo('contexts')} className="text-muted-foreground transition-colors hover:text-foreground">
                      Contexts
                    </button>
                    <button type="button" onClick={() => navigate('/app/executions')} className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground">
                      All executions <ArrowRight className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                }
              />
              <Card className="divide-y divide-border border-border bg-surface/60">
                <div className="p-4">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Layers className="size-3.5 text-info" aria-hidden="true" />
                      Focus contexts
                    </span>
                    <span className="font-mono text-xxs text-muted-foreground">
                      {activeContextsList.length} active · {parkedContextsCount} parked
                    </span>
                  </div>
                  {activeContextsList.length === 0 ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
                      <span>No active workspace slots yet. Launch a mission or workspace capsule.</span>
                      <Button size="sm" variant="outline" onClick={onOpenBlueprints}>
                        Open Missions
                      </Button>
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {activeContextsList.slice(0, 4).map((ctx) => {
                        const isActive = focusContexts?.active === ctx.slot;
                        return (
                          <li key={ctx.slot}>
                            <button
                              type="button"
                              onClick={() => (onSelectContext ? onSelectContext(ctx.slot) : goTo('contexts'))}
                              className="flex w-full items-center gap-2.5 rounded-md border border-border bg-background/60 px-2.5 py-2 text-left text-xs transition-colors hover:border-primary/40 hover:bg-surface-2"
                            >
                              <span className="flex size-5 shrink-0 items-center justify-center rounded border border-border-strong bg-surface-2 font-mono text-xxs font-semibold text-foreground">
                                {ctx.slot}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-foreground">{ctx.name}</p>
                                {ctx.nextStep && (
                                  <p className="truncate text-xxs text-muted-foreground">Next: {ctx.nextStep}</p>
                                )}
                              </div>
                              {isActive && <Badge variant="success">current</Badge>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Recent Activity & Workflow Runs */}
                <div className="p-4" aria-label="Recent activity">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      Recent runs & activity
                    </span>
                    {runError && (
                      <span role="alert" className="text-xxs text-muted-foreground">
                        Workflow activity is unavailable.
                      </span>
                    )}
                  </div>
                  {activity.length === 0 ? (
                    <p className="font-mono text-xs text-muted-foreground">— no recent activity</p>
                  ) : (
                    <ul className="flex flex-col">
                      {activity.map((e, i) => (
                        <li key={i}>
                          <button
                            type="button"
                            onClick={e.onClick}
                            className="flex w-full items-baseline gap-3 rounded-sm px-2 py-1.5 text-left font-mono text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <span className="w-14 shrink-0 text-right text-muted-foreground">
                              {relativeTime(new Date(e.at).toISOString())}
                            </span>
                            <span className={cn('mt-px size-1.5 shrink-0 self-center rounded-full', DOT[e.kind])} aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate text-subtle-foreground">{e.text}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            </section>
          </div>

          {/* Right Column: Inbox & Gates + Recent Notes + System */}
          <aside className="flex flex-col gap-6 lg:col-span-5">
            {/* Inbox & System Gates */}
            <section aria-label="Inbox and system gates">
              <SectionRule
                label="Inbox & System Gates"
                right={
                  <button type="button" onClick={() => goTo('triage')} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    Open inbox <ArrowRight className="size-3" aria-hidden="true" />
                  </button>
                }
              />
              <Card className="flex flex-col gap-3 border-border bg-surface/60 p-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => goTo('triage')}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-background/70 p-3 text-left transition-colors hover:border-primary/40 hover:bg-surface-2"
                  >
                    <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Personal Triage</span>
                    <span className="font-mono text-xl font-semibold text-foreground">{paraCaptureCount}</span>
                    <span className="text-xxs text-muted-foreground">captured items</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => goTo('approvals')}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-background/70 p-3 text-left transition-colors hover:border-primary/40 hover:bg-surface-2"
                  >
                    <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">System Gates</span>
                    <span className="font-mono text-xl font-semibold text-foreground">{inboxCount ?? 0}</span>
                    <span className="text-xxs text-muted-foreground">awaiting decision</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" className="flex-1" onClick={() => (onQuickCapture ? onQuickCapture() : goTo('para-capture'))}>
                    <Plus className="size-3.5" aria-hidden="true" />
                    Quick Capture
                  </Button>
                  <Button size="sm" variant="outline" className="flex-1" onClick={() => goTo('governance-cockpit')}>
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                    Governance
                  </Button>
                </div>
              </Card>
            </section>

            {/* Recent Notes */}
            <section aria-label="Notes">
              <SectionRule
                label="Recent Notes"
                right={
                  <button type="button" onClick={() => goTo('notes')} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    All notes <ArrowRight className="size-3" aria-hidden="true" />
                  </button>
                }
              />
              <Card className="border-border bg-surface/60 p-3">
                {recentNotes.length === 0 ? (
                  <div className="flex items-center justify-between gap-2 px-2 py-3 text-xs text-muted-foreground">
                    <span>{loading ? 'Loading notes…' : 'No notes yet.'}</span>
                    <Button size="sm" variant="outline" onClick={() => (onNewNote ? onNewNote() : goTo('notes'))}>
                      New Note
                    </Button>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-0.5">
                    {recentNotes.map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => onOpenNote(n.id)}
                          className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{n.title}</span>
                          {isAnchored(n) && <Badge variant="success" className="shrink-0">anchored</Badge>}
                          {n.updatedAt && (
                            <span className="shrink-0 font-mono text-xxs text-muted-foreground">
                              {relativeTime(n.updatedAt)}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </section>

            {/* Compact System & Plugins Card */}
            <section aria-label="Plugins">
              <SectionRule
                label="Workspace & Plugins"
                right={
                  <button
                    type="button"
                    onClick={onOpenMarketplace}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Store className="size-3.5" aria-hidden="true" />
                    Marketplace
                  </button>
                }
              />
              <Card className="flex flex-col gap-3 border-border bg-surface/60 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Installed plugins</span>
                  <span className="font-mono font-semibold text-foreground">{installedPlugins.size} active</span>
                </div>
                {walletAddress && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Wallet</span>
                    <span className="font-mono text-subtle-foreground">
                      {walletAddress.slice(0, 6)}…{walletAddress.slice(-4)}
                    </span>
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button size="sm" variant="outline" onClick={() => goTo('packs')}>
                    Packs
                  </Button>
                  <Button size="sm" variant="outline" onClick={onOpenMarketplace}>
                    Browse Plugins
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => goTo('workspace-health')}>
                    Health
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => goTo('settings')}>
                    Settings
                  </Button>
                </div>
              </Card>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
