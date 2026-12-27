import { useMemo, useState } from 'react';
import { Moon, Sparkles, Sun, X } from 'lucide-react';
import { Button } from '@/ui';
import type { EnclaveProjectedView } from './workMissionsModel';

export interface DailyRitualBannerProps {
  projected: EnclaveProjectedView;
  loggedFocusMinutesToday: number;
  unscheduledCount: number;
  onAutoSlotTopTasks: () => void;
  onRollUnfinishedToTomorrow: () => void;
  onDistillSession: () => void;
  /** Optional hour override (`0..23`) for deterministic testing. */
  currentHourOverride?: number;
}

/**
 * Time-Aware Morning Kickoff (< 11:00) & 60-Second Evening Shutdown (>= 17:30) Banner (`PR #167`, §4.4).
 */
export function DailyRitualBanner({
  projected,
  loggedFocusMinutesToday,
  unscheduledCount,
  onAutoSlotTopTasks,
  onRollUnfinishedToTomorrow,
  onDistillSession,
  currentHourOverride,
}: DailyRitualBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  const ritualMode = useMemo<'morning' | 'evening' | null>(() => {
    const now = new Date();
    const hour = currentHourOverride ?? now.getHours() + now.getMinutes() / 60;
    if (hour < 11) return 'morning';
    if (hour >= 17.5) return 'evening';
    return null;
  }, [currentHourOverride]);

  if (dismissed || !ritualMode) return null;

  const verifiedGatesCount = projected.systemGates.filter(
    (g) => g.state === 'VERIFIED_RECEIPT',
  ).length;
  const unfinishedCount = projected.humanTasks.filter((t) => !t.completed).length;

  if (ritualMode === 'morning') {
    return (
      <div
        data-testid="morning-kickoff-banner"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-xs"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <Sun className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <div className="font-semibold text-foreground">Morning Kickoff</div>
            <p className="mt-0.5 text-muted-foreground">
              {verifiedGatesCount} overnight verified receipts · {projected.rankedReviewerGates.length}{' '}
              pending unblock gate{projected.rankedReviewerGates.length === 1 ? '' : 's'}
              {unscheduledCount > 0 ? ` · ${unscheduledCount} unscheduled tasks` : ''}.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            data-testid="morning-autoslot-btn"
            onClick={onAutoSlotTopTasks}
            className="h-7 gap-1 text-xxs"
          >
            <Sparkles className="size-3 text-primary" />
            <span>Auto-slot today&apos;s top 3 tasks</span>
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Dismiss morning kickoff"
            onClick={() => setDismissed(true)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="evening-shutdown-banner"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface/70 px-4 py-3 text-xs"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Moon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <div className="font-semibold text-foreground">60-Second Evening Shutdown</div>
          <p className="mt-0.5 text-muted-foreground">
            {loggedFocusMinutesToday}m focus logged · {verifiedGatesCount} verified ◈ receipts ·{' '}
            {unfinishedCount} unfinished task{unfinishedCount === 1 ? '' : 's'}.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          data-testid="shutdown-rollover-btn"
          onClick={onRollUnfinishedToTomorrow}
          className="h-7 text-xxs"
        >
          Roll unfinished to tomorrow
        </Button>
        <Button
          size="sm"
          variant="secondary"
          data-testid="shutdown-distill-btn"
          onClick={onDistillSession}
          className="h-7 gap-1 text-xxs"
        >
          <Sparkles className="size-3" />
          <span>/distill-session</span>
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Dismiss evening shutdown"
          onClick={() => setDismissed(true)}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
