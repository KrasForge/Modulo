import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Moon,
  ShieldCheck,
} from 'lucide-react';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from '@/ui';
import {
  scopeLabelFor,
  type BoundaryItem,
  type InboxScope,
} from './inboxHubModel';

export interface CalmBoundaryZeroCardProps {
  scope: InboxScope;
  quietMode: boolean;
  quietBufferedCount: number;
  quietBufferedItems: BoundaryItem[];
  expiringClocks: BoundaryItem[];
  todaySignedReceiptsCount: number;
  ledgerStatus: 'VERIFIED' | 'MERKLE_CHAIN_BROKEN' | 'EMPTY';
  onBringToTriage: (itemId: string) => void | Promise<void>;
  onOpenWorkMissions: () => void;
  onOpenWaitingClocks?: () => void;
  onOpenLedger?: () => void;
}

const SEVENTY_TWO_HOURS_MS = 72 * 60 * 60 * 1000;

function formatRelativeDeadline(iso?: string): { label: string; overdue: boolean } {
  if (!iso) return { label: 'Unscheduled', overdue: false };
  const targetMs = Date.parse(iso);
  if (Number.isNaN(targetMs)) return { label: iso, overdue: false };
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) {
    const pastHours = Math.max(1, Math.round(Math.abs(diffMs) / 3_600_000));
    return { label: `Overdue ${pastHours}h`, overdue: true };
  }
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 24) return { label: `in ${Math.max(1, hours)}h`, overdue: false };
  return { label: `in ${Math.round(hours / 24)}d`, overdue: false };
}

export function CalmBoundaryZeroCard({
  scope,
  quietMode,
  quietBufferedCount,
  quietBufferedItems,
  expiringClocks,
  todaySignedReceiptsCount,
  ledgerStatus,
  onBringToTriage,
  onOpenWorkMissions,
  onOpenWaitingClocks,
  onOpenLedger,
}: CalmBoundaryZeroCardProps) {
  const [digestOpen, setDigestOpen] = useState(false);

  const nextThreeClocks = useMemo(() => {
    const horizon = Date.now() + SEVENTY_TWO_HOURS_MS;
    return expiringClocks
      .filter((item) => {
        const due = item.slaDueAt ?? item.snoozedUntil;
        if (!due) return false;
        const ms = Date.parse(due);
        return !Number.isNaN(ms) && ms <= horizon;
      })
      .sort((a, b) => {
        const aMs = Date.parse(a.slaDueAt ?? a.snoozedUntil ?? '') || Number.MAX_SAFE_INTEGER;
        const bMs = Date.parse(b.slaDueAt ?? b.snoozedUntil ?? '') || Number.MAX_SAFE_INTEGER;
        return aMs - bMs;
      })
      .slice(0, 3);
  }, [expiringClocks]);

  return (
    <div
      data-testid="calm-boundary-zero-card"
      className="mx-auto w-full max-w-xl space-y-4 py-12"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Inbox zero · {scopeLabelFor(scope)}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {quietMode
                ? 'Nothing urgent waiting. Quiet mode is buffering low-priority items.'
                : 'No unprocessed captures or open decisions.'}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onOpenWorkMissions}
          data-testid="boundary-zero-open-work-btn"
          className="h-8 shrink-0 gap-1.5 text-xs"
        >
          <span>Work</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      {/* Quiet Digest (only when buffered items exist) */}
      {quietBufferedItems.length > 0 && (
        <Collapsible open={digestOpen} onOpenChange={setDigestOpen}>
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-foreground">
                <Moon className="size-3.5 text-muted-foreground" />
                <span className="font-medium">Quiet digest</span>
                <span className="text-muted-foreground">({quietBufferedCount} held)</span>
              </div>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="peek-quiet-digest-btn"
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                >
                  {digestOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  {digestOpen ? 'Hide' : 'Show'}
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="mt-2 divide-y divide-border border-t border-border pt-1">
              {quietBufferedItems.map((item) => (
                <div
                  key={item.itemId}
                  data-testid={`quiet-digest-item-${item.itemId}`}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-foreground">{item.title}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void onBringToTriage(item.itemId)}
                    className="h-7 shrink-0 px-2 text-xs"
                  >
                    Move to inbox
                  </Button>
                </div>
              ))}
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}

      {/* Upcoming deadlines within 72h (only when present) */}
      {nextThreeClocks.length > 0 && (
        <div className="rounded-lg border border-border bg-card p-3">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Clock className="size-3.5 text-muted-foreground" />
              Due within 72h
            </span>
            {onOpenWaitingClocks && (
              <button
                type="button"
                onClick={onOpenWaitingClocks}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                View all
              </button>
            )}
          </div>
          <ul className="divide-y divide-border" data-testid="expiring-clocks-list">
            {nextThreeClocks.map((clock) => {
              const rel = formatRelativeDeadline(clock.slaDueAt ?? clock.snoozedUntil);
              return (
                <li key={clock.itemId} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                  <span className="truncate text-foreground">{clock.title}</span>
                  <span
                    className={cn(
                      'shrink-0 font-mono tabular-nums',
                      rel.overdue ? 'font-medium text-destructive' : 'text-warning',
                    )}
                  >
                    {rel.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Subtle footer status row for signed receipts / ledger */}
      {(todaySignedReceiptsCount > 0 || ledgerStatus === 'MERKLE_CHAIN_BROKEN') && (
        <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            {ledgerStatus === 'MERKLE_CHAIN_BROKEN' ? (
              <AlertTriangle className="size-3.5 text-destructive" />
            ) : (
              <ShieldCheck className="size-3.5 text-success" />
            )}
            <span data-testid="today-receipts-count">
              {todaySignedReceiptsCount} signed receipt{todaySignedReceiptsCount === 1 ? '' : 's'} today
            </span>
            <span
              data-testid="merkle-health-pill"
              className={cn(
                'font-mono',
                ledgerStatus === 'MERKLE_CHAIN_BROKEN' ? 'text-destructive' : 'text-success',
              )}
            >
              · {ledgerStatus === 'MERKLE_CHAIN_BROKEN' ? 'MERKLE_CHAIN_BROKEN' : 'Verified'}
            </span>
          </div>
          {onOpenLedger && (
            <button
              type="button"
              onClick={onOpenLedger}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Open ledger
            </button>
          )}
        </div>
      )}
    </div>
  );
}
