import { useMemo } from 'react';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  Newspaper,
} from 'lucide-react';
import { cn } from '@/ui';
import { dayKey } from '../noteDates';
import type { ParaTask } from '../para';
import type { WorkspaceViewProps } from '../plugins/types';
import { useAwarenessSignals } from '../awareness/useAwareness';
import { useLifeCollection } from '../useLifeCollection';
import { REMINDERS_PLUGIN_ID } from '../foundationTools';

export interface InboxRightRailProps {
  tasks: ParaTask[];
  notes: WorkspaceViewProps['data']['notes'];
  onCompleteTask: (taskId: string) => void;
  onOpenNote: (noteId: number) => void;
  onNavigateSection: (section: 'briefing' | 'newsletters' | 'waiting' | 'changes') => void;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffHr = Math.round((Date.now() - ts) / 3_600_000);
  if (diffHr < 1) return 'just now';
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

/**
 * Live contextual right column for Inbox home.
 * Surfaces 100% real data from Modulo's Awareness signals, PARA tasks, Reminders,
 * and Vault notes so Inbox feels alive alongside the rest of the workspace.
 */
export function InboxRightRail({
  tasks,
  notes,
  onCompleteTask,
  onOpenNote,
  onNavigateSection,
}: InboxRightRailProps) {
  const { signals, newsletters } = useAwarenessSignals();
  const [remindersData] = useLifeCollection(REMINDERS_PLUGIN_ID);
  const today = dayKey(new Date());

  const topSignals = useMemo(() => {
    return [...signals]
      .sort(
        (a, b) =>
          (Date.parse(b.ingestedAt ?? b.date) || 0) - (Date.parse(a.ingestedAt ?? a.date) || 0),
      )
      .slice(0, 4);
  }, [signals]);

  const unreadNewsletters = useMemo(
    () => newsletters.value.items.filter((n) => n.status === 'Unread').length,
    [newsletters.value.items],
  );

  const dueOrWaitingTasks = useMemo(() => {
    return tasks
      .filter((t) => {
        if (t.archivedAt || t.status === 'Done') return false;
        if (t.status === 'Waiting') return true;
        if (t.deadline && t.deadline <= today) return true;
        if (t.doDate && t.doDate <= today) return true;
        return false;
      })
      .sort((a, b) => {
        const aOverdue = Boolean(a.deadline && a.deadline < today);
        const bOverdue = Boolean(b.deadline && b.deadline < today);
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
        return (a.deadline ?? a.doDate ?? '9999').localeCompare(b.deadline ?? b.doDate ?? '9999');
      })
      .slice(0, 5);
  }, [tasks, today]);

  const openReminders = useMemo(() => {
    return (remindersData?.records ?? [])
      .filter((r) => r.status !== 'Done' && r.status !== 'Archived')
      .slice(0, 3);
  }, [remindersData]);

  const recentNotes = useMemo(() => {
    return [...notes]
      .sort(
        (a, b) =>
          (Date.parse(b.updatedAt ?? b.createdAt ?? '') || 0) -
          (Date.parse(a.updatedAt ?? a.createdAt ?? '') || 0),
      )
      .slice(0, 4);
  }, [notes]);

  return (
    <aside
      data-testid="inbox-right-rail"
      aria-label="Briefing and attention"
      className="space-y-4"
    >
      {/* 1. Daily Briefing & Feeds */}
      <section className="rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Newspaper className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Daily Briefing</span>
            {signals.length > 0 && (
              <span className="font-normal tabular-nums text-muted-foreground">
                ({signals.length})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('briefing')}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>Open</span>
            <ArrowRight className="size-3" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-border/70">
          {topSignals.length === 0 ? (
            <div className="space-y-2 px-3.5 py-3.5 text-xs text-muted-foreground">
              <p>No unread feed or newsletter stories yet.</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigateSection('briefing')}
                  className="font-medium text-primary hover:underline"
                >
                  Open Daily Briefing
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateSection('newsletters')}
                  className="font-medium text-primary hover:underline"
                >
                  Import newsletters
                </button>
              </div>
            </div>
          ) : (
            topSignals.map((sig) => (
              <div key={sig.id} className="px-3.5 py-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  {isSafeHttpUrl(sig.url) ? (
                    <a
                      href={sig.url}
                      target="_blank"
                      rel="noreferrer"
                      className="line-clamp-2 font-medium text-foreground hover:text-primary hover:underline"
                    >
                      {sig.title}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigateSection('briefing')}
                      className="line-clamp-2 text-left font-medium text-foreground hover:text-primary"
                    >
                      {sig.title}
                    </button>
                  )}
                  {isSafeHttpUrl(sig.url) && (
                    <ExternalLink className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">{sig.origin || sig.source}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatShortDate(sig.ingestedAt ?? sig.date)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {unreadNewsletters > 0 && (
          <div className="border-t border-border px-3.5 py-2">
            <button
              type="button"
              onClick={() => onNavigateSection('newsletters')}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {unreadNewsletters} unread newsletter{unreadNewsletters === 1 ? '' : 's'} →
            </button>
          </div>
        )}
      </section>

      {/* 2. Due Today, Overdue & Waiting */}
      <section className="rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Waiting &amp; Due</span>
            {(dueOrWaitingTasks.length + openReminders.length) > 0 && (
              <span className="font-normal tabular-nums text-muted-foreground">
                ({dueOrWaitingTasks.length + openReminders.length})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('waiting')}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>View all</span>
            <ArrowRight className="size-3" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-border/70">
          {dueOrWaitingTasks.length === 0 && openReminders.length === 0 ? (
            <p className="px-3.5 py-3.5 text-xs text-muted-foreground">
              No overdue tasks, reminders, or waiting-for items.
            </p>
          ) : (
            <>
              {dueOrWaitingTasks.map((task) => {
                const overdue = Boolean(task.deadline && task.deadline < today);
                return (
                  <div
                    key={task.id}
                    className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs"
                  >
                    <button
                      type="button"
                      title="Mark task done"
                      aria-label={`Complete ${task.title}`}
                      onClick={() => onCompleteTask(task.id)}
                      className="mt-0.5 shrink-0 text-muted-foreground transition-colors hover:text-success"
                    >
                      <CheckCircle2 className="size-3.5" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{task.title}</p>
                      <p
                        className={cn(
                          'mt-0.5 text-[11px]',
                          overdue ? 'text-destructive' : 'text-muted-foreground',
                        )}
                      >
                        {task.status === 'Waiting'
                          ? 'Waiting'
                          : overdue
                            ? `Overdue · ${task.deadline}`
                            : task.deadline
                              ? `Due ${task.deadline}`
                              : 'Today'}
                      </p>
                    </div>
                  </div>
                );
              })}
              {openReminders.map((rem) => (
                <div
                  key={rem.id}
                  className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs"
                >
                  <Bell className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground">{rem.title}</p>
                    {rem.date && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{rem.date}</p>
                    )}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      {/* 3. Recent Notes & What Changed */}
      <section className="rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <History className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Recent Notes</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('changes')}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>What changed?</span>
            <ArrowRight className="size-3" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-border/70">
          {recentNotes.length === 0 ? (
            <p className="px-3.5 py-3.5 text-xs text-muted-foreground">
              Recently updated notes appear here.
            </p>
          ) : (
            recentNotes.map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => onOpenNote(note.id)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-muted/40"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-foreground">
                    {note.title || 'Untitled note'}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                  {formatShortDate(note.updatedAt ?? note.createdAt)}
                </span>
              </button>
            ))
          )}
        </div>
      </section>
    </aside>
  );
}
