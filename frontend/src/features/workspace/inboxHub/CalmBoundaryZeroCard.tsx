import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Moon,
  ShieldCheck,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from '@/ui';
import {
  enclaveMetaFor,
  type BoundaryItem,
  type CustodyEnclave,
} from './inboxHubModel';

export interface CalmBoundaryZeroCardProps {
  activeEnclave: CustodyEnclave;
  quietMode: boolean;
  quietBufferedCount: number;
  quietBufferedItems: BoundaryItem[];
  expiringClocks: BoundaryItem[];
  todaySignedReceiptsCount: number;
  ledgerStatus: 'VERIFIED' | 'MERKLE_CHAIN_BROKEN' | 'EMPTY';
  latestMerkleRoot?: string;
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
  const days = Math.round(hours / 24);
  return { label: `in ${days}d`, overdue: false };
}

/**
 * Calm Boundary Zero card rendered when Unified Triage reaches 0 active items.
 * Summarizes Quiet Digest (#095), next 3 expiring Waiting & Clocks (<72h),
 * today's Ed25519 receipts (#054) + Merkle chain health, and 1-click jump to Work & Missions.
 */
export function CalmBoundaryZeroCard({
  activeEnclave,
  quietMode,
  quietBufferedCount,
  quietBufferedItems,
  expiringClocks,
  todaySignedReceiptsCount,
  ledgerStatus,
  latestMerkleRoot,
  onBringToTriage,
  onOpenWorkMissions,
  onOpenWaitingClocks,
  onOpenLedger,
}: CalmBoundaryZeroCardProps) {
  const [digestOpen, setDigestOpen] = useState(false);
  const enclaveMeta = enclaveMetaFor(activeEnclave);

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

  const ledgerPill = useMemo(() => {
    if (ledgerStatus === 'VERIFIED') {
      return {
        label: 'Verified',
        className: 'border-success/30 bg-success/10 text-success',
        icon: ShieldCheck,
      };
    }
    if (ledgerStatus === 'MERKLE_CHAIN_BROKEN') {
      return {
        label: 'MERKLE_CHAIN_BROKEN',
        className: 'border-destructive/40 bg-destructive/10 text-destructive',
        icon: AlertTriangle,
      };
    }
    return {
      label: 'Empty',
      className: 'border-border bg-muted text-muted-foreground',
      icon: ShieldCheck,
    };
  }, [ledgerStatus]);

  const LedgerIcon = ledgerPill.icon;

  return (
    <div
      data-testid="calm-boundary-zero-card"
      className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-8"
    >
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="border-b border-border/70 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success">
                <CheckCircle2 className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base font-semibold text-foreground">
                  Boundary Zero — {enclaveMeta.label}
                </CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Zero active triage items in this enclave.
                  {quietMode ? ' Quiet Digest buffering is active.' : ' Ready for deep execution.'}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={onOpenWorkMissions}
              data-testid="boundary-zero-open-work-btn"
              className="gap-1.5"
            >
              <BriefcaseBusiness className="size-3.5" aria-hidden="true" />
              <span>Work &amp; Missions</span>
              <kbd className="ml-1 rounded bg-primary-foreground/15 px-1 py-0.5 font-mono text-[10px] leading-none">
                Alt+3
              </kbd>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4">
          {/* 1. Quiet Digest (#095) */}
          <Collapsible open={digestOpen} onOpenChange={setDigestOpen}>
            <div className="rounded-lg border border-border bg-surface/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Moon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="text-xs font-medium text-foreground">
                    Quiet Digest
                  </span>
                  <span className="font-mono text-xxs text-muted-foreground">#095</span>
                  <Badge variant="secondary" className="text-xxs tabular-nums">
                    {quietBufferedCount} buffered
                  </Badge>
                </div>
                {quietBufferedItems.length > 0 && (
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid="peek-quiet-digest-btn"
                      className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {digestOpen ? (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      )}
                      <span>Peek digest</span>
                    </Button>
                  </CollapsibleTrigger>
                )}
              </div>

              {quietBufferedItems.length === 0 ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  No low-urgency items currently held in the Quiet Digest buffer.
                </p>
              ) : (
                <CollapsibleContent className="mt-2.5 flex flex-col gap-1.5 border-t border-border/60 pt-2.5">
                  {quietBufferedItems.map((item) => (
                    <div
                      key={item.itemId}
                      data-testid={`quiet-digest-item-${item.itemId}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.title}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {item.tlp}
                          </span>
                        </div>
                        {item.summaryPreview && (
                          <p className="truncate text-xxs text-muted-foreground">
                            {item.summaryPreview}
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void onBringToTriage(item.itemId)}
                        className="h-7 shrink-0 px-2 text-xs"
                      >
                        Bring to triage
                      </Button>
                    </div>
                  ))}
                </CollapsibleContent>
              )}
            </div>
          </Collapsible>

          {/* 2. Next 3 Waiting & Clocks deadlines expiring within 72h */}
          <div className="rounded-lg border border-border bg-surface/40 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-xs font-medium text-foreground">
                  Waiting &amp; Clocks — Next 72h
                </span>
              </div>
              {onOpenWaitingClocks && (
                <button
                  type="button"
                  onClick={onOpenWaitingClocks}
                  className="inline-flex items-center gap-1 text-xxs font-medium text-primary hover:underline"
                >
                  <span>View all</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>

            {nextThreeClocks.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No waiting clocks or SLA deadlines expiring within the next 72 hours.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5" data-testid="expiring-clocks-list">
                {nextThreeClocks.map((clock) => {
                  const due = clock.slaDueAt ?? clock.snoozedUntil;
                  const rel = formatRelativeDeadline(due);
                  return (
                    <li
                      key={clock.itemId}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {clock.title}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 font-mono text-xxs tabular-nums',
                          rel.overdue ? 'font-medium text-destructive' : 'text-warning',
                        )}
                      >
                        {rel.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* 3. Today's Signed Ed25519 Receipts (#054) + Merkle Chain Health */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/40 p-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    Signed Ed25519 Receipts Today
                  </span>
                  <span className="font-mono text-xxs text-muted-foreground">#054</span>
                  <span
                    data-testid="today-receipts-count"
                    className="rounded bg-muted px-1.5 py-0.5 font-mono text-xxs font-semibold tabular-nums text-foreground"
                  >
                    {todaySignedReceiptsCount}
                  </span>
                </div>
                {latestMerkleRoot && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Merkle head: {latestMerkleRoot.slice(0, 16)}…
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                data-testid="merkle-health-pill"
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-xxs font-medium',
                  ledgerPill.className,
                )}
              >
                <LedgerIcon className="size-3" aria-hidden="true" />
                <span>{ledgerPill.label}</span>
              </span>
              {onOpenLedger && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onOpenLedger}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  Ledger
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
