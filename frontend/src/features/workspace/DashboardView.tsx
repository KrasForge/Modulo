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
  FileText,
  HeartPulse,
  Inbox,
  Plus,
  Search,
  Settings,
  Store,
  Timer,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { CoreNote } from '@modulo/core';
import { Button, Separator, cn } from '@/ui';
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

interface HubTile {
  id: string;
  label: string;
  icon: LucideIcon;
  meta?: string;
  highlight?: boolean;
}

const PRIORITY_RANK: Record<ParaTask['priority'], number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

export function DashboardView({
  notes,
  loading,
  installedPlugins,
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

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listRuns(new URLSearchParams({ size: '5' }), controller.signal), getRunSummary(controller.signal)])
      .then(([page, summary]) => {
        if (!controller.signal.aborted) {
          setRuns(page.items);
          setRunCount(summary.counts.reduce((sum, row) => sum + Number(row.count), 0));
        }
      })
      .catch(() => {
        // Quietly omit workflow runs when execution history is unavailable.
      });
    return () => controller.abort();
  }, []);

  const todayIso = useMemo(() => dayKey(new Date()), []);
  const todayDisplay = useMemo(
    () => new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
    [],
  );
  const firstName = userName?.trim().split(/\s+/)[0];

  const openTasks = useMemo(
    () => (paraData ? paraData.tasks.filter((task) => !task.archivedAt && task.status !== 'Done') : []),
    [paraData],
  );

  const dueTodayCount = useMemo(
    () => openTasks.filter((task) => Boolean((task.doDate || task.deadline) && (task.doDate || task.deadline)! <= todayIso)).length,
    [openTasks, todayIso],
  );

  const focusTasks = useMemo(() => {
    return [...openTasks]
      .sort((a, b) => {
        const aDue = a.doDate || a.deadline || '9999-99-99';
        const bDue = b.doDate || b.deadline || '9999-99-99';
        const aUrgent = aDue <= todayIso ? 0 : 1;
        const bUrgent = bDue <= todayIso ? 0 : 1;
        if (aUrgent !== bUrgent) return aUrgent - bUrgent;
        if (aUrgent === 0 && aDue !== bDue) return aDue.localeCompare(bDue);
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      })
      .slice(0, 5);
  }, [openTasks, todayIso]);

  const totalInboxCount = (inboxCount ?? 0) + (paraData?.inbox.length ?? 0);

  const habitsSummary = useMemo(() => {
    if (!routinesData) return { done: 0, total: 0 };
    const r = routinesOn(routinesData, todayIso);
    const h = habitsOn(routinesData, todayIso);
    const done =
      r.filter((one) => routineDone(routinesData, one.id, todayIso)).length +
      h.filter((one) => habitCount(routinesData, one.id, todayIso) >= one.target).length;
    return { done, total: r.length + h.length };
  }, [routinesData, todayIso]);

  const activeContexts = useMemo(
    () => (focusContexts?.contexts ?? []).filter((c) => !c.parked).slice(0, 3),
    [focusContexts],
  );

  const recentNotes = useMemo(
    () =>
      [...notes]
        .sort((a, b) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime())
        .slice(0, 5),
    [notes],
  );

  const hubs = useMemo<HubTile[]>(
    () => [
      {
        id: 'time-tasks',
        label: 'Time & Tasks',
        icon: CalendarCheck,
        meta: dueTodayCount > 0 ? `${dueTodayCount} due` : openTasks.length > 0 ? `${openTasks.length} open` : undefined,
        highlight: dueTodayCount > 0,
      },
      {
        id: 'inbox',
        label: 'Inbox',
        icon: Inbox,
        meta: totalInboxCount > 0 ? `${totalInboxCount} pending` : 'Clear',
        highlight: totalInboxCount > 0,
      },
      {
        id: 'work',
        label: 'Work & Missions',
        icon: BriefcaseBusiness,
        meta: activeContexts.length > 0 ? `${activeContexts.length} active` : undefined,
      },
      {
        id: 'knowledge',
        label: 'Knowledge',
        icon: BookMarked,
        meta: loading ? undefined : `${notes.length} notes`,
      },
      {
        id: 'media',
        label: 'Media',
        icon: Clapperboard,
        meta: mediaActiveCount && mediaActiveCount > 0 ? `${mediaActiveCount} active` : undefined,
      },
      {
        id: 'life',
        label: 'Life',
        icon: HeartPulse,
        meta: habitsSummary.total > 0 ? `${habitsSummary.done}/${habitsSummary.total} habits` : undefined,
      },
    ],
    [dueTodayCount, openTasks.length, totalInboxCount, activeContexts.length, loading, notes.length, mediaActiveCount, habitsSummary.done, habitsSummary.total],
  );

  return (
    <div className="flex-1 animate-fade-in overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-10 px-6 py-10 md:px-10 md:py-14">
        {/* Greeting + Spotlight Search */}
        <header className="flex flex-col gap-6">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs text-muted-foreground">{todayDisplay}</p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
                {greeting()}
                {firstName ? `, ${firstName}` : ''}
              </h1>
            </div>
            <div className="hidden items-center gap-3 font-mono text-xs text-muted-foreground sm:flex">
              {runCount !== null && runCount > 0 && (
                <button type="button" onClick={() => navigate('/app/executions')} className="hover:text-foreground">
                  <span className="text-foreground">{runCount}</span> runs
                </button>
              )}
              <button type="button" onClick={onOpenMarketplace} className="hover:text-foreground">
                <span className="text-foreground">{installedPlugins.size}</span> plugins
              </button>
              <button
                type="button"
                onClick={() => goTo('settings')}
                aria-label="Settings"
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
              >
                <Settings className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => (onOpenSearch ? onOpenSearch() : goTo('semantic-search'))}
              className="flex h-12 w-full items-center gap-3 rounded-xl border border-border-strong bg-surface/70 px-4 text-left text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="flex-1 truncate">Search notes, hubs, or run a command…</span>
              <kbd className="hidden rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xxs text-muted-foreground sm:inline-block">
                Ctrl K
              </kbd>
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => (onNewNote ? onNewNote() : goTo('notes'))}>
                <Plus className="size-3.5" aria-hidden="true" />
                New Note
              </Button>
              <Button size="sm" variant="ghost" onClick={() => (onQuickCapture ? onQuickCapture() : goTo('para-capture'))}>
                <Inbox className="size-3.5" aria-hidden="true" />
                Capture
              </Button>
              <Button size="sm" variant="ghost" onClick={() => goTo('focus')}>
                <Timer className="size-3.5" aria-hidden="true" />
                Focus
              </Button>
              <Button size="sm" variant="ghost" onClick={onOpenBlueprints}>
                <Workflow className="size-3.5" aria-hidden="true" />
                Missions
              </Button>
              <Button size="sm" variant="ghost" onClick={onOpenMarketplace}>
                <Store className="size-3.5" aria-hidden="true" />
                Marketplace
              </Button>
            </div>
          </div>
        </header>

        {/* 6-Hub Clean Launcher */}
        <section aria-label="Hub launcher">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
            {hubs.map((hub) => {
              const Icon = hub.icon;
              return (
                <button
                  key={hub.id}
                  type="button"
                  onClick={() => goTo(hub.id)}
                  className="group flex items-center gap-3 rounded-xl border border-border bg-surface/50 px-4 py-3.5 text-left transition-all hover:border-border-strong hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{hub.label}</span>
                  {hub.meta && (
                    <span className={cn('shrink-0 font-mono text-xxs', hub.highlight ? 'text-warning' : 'text-muted-foreground')}>
                      {hub.meta}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <Separator />

        {/* Two quiet, spacious lists: Today + Recent Notes */}
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
          {/* Left: Today's Tasks & Active Contexts */}
          <section aria-label="Today's focus" className="flex flex-col gap-6">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-mono text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Today</h2>
                <button
                  type="button"
                  onClick={() => goTo('para-tasks')}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  Tasks <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              </div>
              {focusTasks.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">Nothing due right now.</p>
              ) : (
                <ul className="flex flex-col">
                  {focusTasks.map((task) => {
                    const due = task.doDate || task.deadline;
                    const overdue = Boolean(due && due < todayIso);
                    const isToday = due === todayIso;
                    return (
                      <li key={task.id}>
                        <button
                          type="button"
                          onClick={() => goTo('para-tasks')}
                          className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {activeContexts.length > 0 && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="font-mono text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Active Workspaces</h2>
                  <button type="button" onClick={() => goTo('contexts')} className="text-xs text-muted-foreground hover:text-foreground">
                    All
                  </button>
                </div>
                <ul className="flex flex-col">
                  {activeContexts.map((ctx) => (
                    <li key={ctx.slot}>
                      <button
                        type="button"
                        onClick={() => (onSelectContext ? onSelectContext(ctx.slot) : goTo('contexts'))}
                        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-surface"
                      >
                        <span className="w-4 shrink-0 font-mono text-xxs text-muted-foreground">{ctx.slot}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground">{ctx.name}</span>
                        {focusContexts?.active === ctx.slot && (
                          <span className="size-1.5 shrink-0 rounded-full bg-success" aria-label="current" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Right: Recent Notes + Workflow Runs (only when present) */}
          <section aria-label="Recent notes" className="flex flex-col gap-6">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-mono text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Recent Notes</h2>
                <button
                  type="button"
                  onClick={() => goTo('notes')}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  All notes <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              </div>
              {recentNotes.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">{loading ? 'Loading notes…' : 'No notes yet.'}</p>
              ) : (
                <ul className="flex flex-col">
                  {recentNotes.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => onOpenNote(n.id)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-foreground">{n.title}</span>
                        {isAnchored(n) && <span className="size-1.5 shrink-0 rounded-full bg-success" title="Anchored on-chain" />}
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
            </div>

            {runs.length > 0 && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="font-mono text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Recent Runs</h2>
                  <button type="button" onClick={() => navigate('/app/executions')} className="text-xs text-muted-foreground hover:text-foreground">
                    All runs
                  </button>
                </div>
                <ul className="flex flex-col">
                  {runs.map((run) => (
                    <li key={run.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/app/executions?run=${encodeURIComponent(run.id)}`)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left font-mono text-xs text-subtle-foreground transition-colors hover:bg-surface hover:text-foreground"
                      >
                        <span
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            run.state === 'FAILED' ? 'bg-destructive' : run.state === 'SUCCEEDED' ? 'bg-success' : 'bg-primary',
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {`${run.state.toLowerCase()} · ${run.blueprint_name ?? 'Deleted Blueprint'}`}
                        </span>
                        <span className="shrink-0 text-xxs text-muted-foreground">{relativeTime(run.created_at)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
