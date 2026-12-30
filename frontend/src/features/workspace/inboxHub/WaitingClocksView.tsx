import { useMemo, useState } from 'react';
import { Check, Clock, Hourglass, Plus, RotateCcw, X } from 'lucide-react';
import { Button, Input, Label, Progress, cn } from '@/ui';
import type { BoundaryItem } from './inboxHubModel';

export type WaitingClockKind = 'waiting_for' | 'cvd_embargo' | 'legal_deadline';

export interface AddWaitingClockPayload {
  title: string;
  summaryPreview: string;
  kind: WaitingClockKind;
  sourcePluginId: string;
  slaDueAt: string;
  counterparty?: string;
  threadRef?: string;
  gatePayload: Record<string, unknown>;
}

export interface WaitingClocksViewProps {
  items: BoundaryItem[];
  searchQuery?: string;
  onAddClock: (payload: AddWaitingClockPayload) => void | Promise<void>;
  onSnoozeItem: (itemId: string, snoozedUntilIso: string) => void | Promise<void>;
  onReturnToTriage: (itemId: string) => void | Promise<void>;
  onResolveItem: (itemId: string) => void | Promise<void>;
}

type ClockFilter = 'all' | 'due_soon' | 'waiting' | 'cvd' | 'legal' | 'snoozed';

const KIND_META: Record<WaitingClockKind, { pluginId: string; label: string }> = {
  waiting_for: { pluginId: 'tasks.delegation_waiting_for', label: 'Waiting-for' },
  cvd_embargo: { pluginId: 'security.disclosure_coordinator', label: '90-day CVD embargo' },
  legal_deadline: { pluginId: 'comms.correspondence_archive', label: 'Legal deadline' },
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SEVENTY_TWO_HOURS_MS = 72 * HOUR_MS;

function classifyClock(item: BoundaryItem): WaitingClockKind | 'snoozed' {
  if (item.status === 'snoozed') return 'snoozed';
  const payloadKind = item.gatePayload?.clockKind;
  if (payloadKind === 'cvd_embargo' || item.sourcePluginId.includes('disclosure')) {
    return 'cvd_embargo';
  }
  if (payloadKind === 'legal_deadline' || item.sourcePluginId.includes('correspondence')) {
    return 'legal_deadline';
  }
  return 'waiting_for';
}

function effectiveTargetIso(item: BoundaryItem): string | undefined {
  if (item.status === 'snoozed' && item.snoozedUntil) return item.snoozedUntil;
  return item.slaDueAt ?? item.snoozedUntil;
}

function formatCountdown(targetIso?: string): {
  label: string;
  overdue: boolean;
  within72h: boolean;
  msRemaining: number;
} {
  if (!targetIso) {
    return { label: 'No date', overdue: false, within72h: false, msRemaining: Number.MAX_SAFE_INTEGER };
  }
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { label: targetIso, overdue: false, within72h: false, msRemaining: Number.MAX_SAFE_INTEGER };
  }
  const diff = targetMs - Date.now();
  const overdue = diff < 0;
  const abs = Math.abs(diff);
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor((abs % DAY_MS) / HOUR_MS);
  const mins = Math.floor((abs % HOUR_MS) / 60_000);

  const span = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${Math.max(1, mins)}m`;
  return {
    label: overdue ? `Overdue ${span}` : `in ${span}`,
    overdue,
    within72h: diff <= SEVENTY_TWO_HOURS_MS,
    msRemaining: diff,
  };
}

function computeCvdDayProgress(item: BoundaryItem): { day: number; totalDays: number; percent: number } {
  const totalDays = 90;
  const startRaw =
    typeof item.gatePayload?.embargoStartAt === 'string' ? item.gatePayload.embargoStartAt : undefined;
  let startMs: number;
  if (startRaw && !Number.isNaN(new Date(startRaw).getTime())) {
    startMs = new Date(startRaw).getTime();
  } else if (item.slaDueAt && !Number.isNaN(new Date(item.slaDueAt).getTime())) {
    startMs = new Date(item.slaDueAt).getTime() - totalDays * DAY_MS;
  } else {
    startMs = new Date(item.createdAt).getTime();
  }
  const day = Math.max(1, Math.min(totalDays, Math.floor((Date.now() - startMs) / DAY_MS) + 1));
  return { day, totalDays, percent: Math.round((day / totalDays) * 100) };
}

function defaultDueDateForKind(kind: WaitingClockKind): string {
  const offsetDays = kind === 'cvd_embargo' ? 90 : kind === 'legal_deadline' ? 14 : 7;
  return new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

export function WaitingClocksView({
  items,
  searchQuery = '',
  onAddClock,
  onSnoozeItem,
  onReturnToTriage,
  onResolveItem,
}: WaitingClocksViewProps) {
  const [filter, setFilter] = useState<ClockFilter>('all');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<WaitingClockKind>('waiting_for');
  const [dueDate, setDueDate] = useState(() => defaultDueDateForKind('waiting_for'));
  const [counterparty, setCounterparty] = useState('');

  const clockItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((item) => {
        if (item.status === 'archived' || item.status === 'routed' || item.status === 'signed_released') {
          return false;
        }
        const isClock =
          item.streamKind === 'waiting_clock' ||
          item.status === 'waiting_external' ||
          item.status === 'snoozed';
        if (!isClock) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.summaryPreview.toLowerCase().includes(q) ||
          String(item.gatePayload?.counterparty ?? '')
            .toLowerCase()
            .includes(q)
        );
      })
      .sort(
        (a, b) =>
          formatCountdown(effectiveTargetIso(a)).msRemaining -
          formatCountdown(effectiveTargetIso(b)).msRemaining,
      );
  }, [items, searchQuery]);

  const visibleItems = useMemo(() => {
    return clockItems.filter((item) => {
      if (filter === 'all') return true;
      const cat = classifyClock(item);
      if (filter === 'due_soon') return formatCountdown(effectiveTargetIso(item)).within72h;
      if (filter === 'waiting') return cat === 'waiting_for';
      if (filter === 'cvd') return cat === 'cvd_embargo';
      if (filter === 'legal') return cat === 'legal_deadline';
      if (filter === 'snoozed') return cat === 'snoozed';
      return true;
    });
  }, [clockItems, filter]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !dueDate) return;
    const meta = KIND_META[kind];
    await onAddClock({
      title: title.trim(),
      summaryPreview: counterparty.trim() ? `Waiting on ${counterparty.trim()}` : meta.label,
      kind,
      sourcePluginId: meta.pluginId,
      slaDueAt: new Date(`${dueDate}T17:00:00Z`).toISOString(),
      counterparty: counterparty.trim() || undefined,
      gatePayload: {
        clockKind: kind,
        counterparty: counterparty.trim() || undefined,
        embargoStartAt: kind === 'cvd_embargo' ? new Date().toISOString() : undefined,
      },
    });
    setTitle('');
    setCounterparty('');
    setAdding(false);
  }

  return (
    <div data-testid="inbox-waiting-clocks" className="mx-auto w-full max-w-4xl space-y-4 p-5">
      {/* Filter tabs + Add button */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div role="tablist" aria-label="Filter waiting items" className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: `All (${clockItems.length})` },
              { id: 'due_soon', label: 'Due soon' },
              { id: 'waiting', label: 'Waiting-for' },
              { id: 'cvd', label: 'CVD embargo' },
              { id: 'legal', label: 'Legal' },
              { id: 'snoozed', label: 'Snoozed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                filter === tab.id
                  ? 'bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setAdding((v) => !v)}
          className="h-7 gap-1.5 text-xs"
        >
          <Plus className="size-3.5" />
          Track waiting item
        </Button>
      </div>

      {/* Collapsible add form */}
      {adding && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3 rounded-lg border border-border bg-card p-3.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">New waiting item or deadline</span>
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => setAdding(false)}>
              <X className="size-3.5" />
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="clock-title" className="text-xs text-muted-foreground">
                Title
              </Label>
              <Input
                id="clock-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Vendor patch confirmation"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="clock-kind" className="text-xs text-muted-foreground">
                Type
              </Label>
              <select
                id="clock-kind"
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as WaitingClockKind;
                  setKind(next);
                  setDueDate(defaultDueDateForKind(next));
                }}
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="waiting_for">Waiting-for</option>
                <option value="cvd_embargo">90-day CVD embargo</option>
                <option value="legal_deadline">Legal deadline</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="clock-due" className="text-xs text-muted-foreground">
                Target date
              </Label>
              <Input
                id="clock-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Input
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Counterparty (optional)"
              className="h-8 max-w-xs text-xs"
            />
            <Button type="submit" size="sm" disabled={!title.trim() || !dueDate} className="h-8 text-xs">
              Save
            </Button>
          </div>
        </form>
      )}

      {/* List */}
      {visibleItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center">
          <Hourglass className="mx-auto size-5 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">Nothing waiting</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Snoozed items, delegated follow-ups, and disclosure clocks appear here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {visibleItems.map((item) => {
            const cat = classifyClock(item);
            const cd = formatCountdown(effectiveTargetIso(item));
            const cvd = cat === 'cvd_embargo' ? computeCvdDayProgress(item) : null;
            const label =
              cat === 'snoozed'
                ? 'Snoozed'
                : KIND_META[cat].label;

            return (
              <div
                key={item.itemId}
                className="group flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-sm hover:bg-muted/30"
              >
                <Clock
                  className={cn(
                    'size-4 shrink-0',
                    cd.overdue ? 'text-destructive' : cd.within72h ? 'text-warning' : 'text-muted-foreground',
                  )}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">{item.title}</span>
                    <span className="text-xs text-muted-foreground">{label}</span>
                  </div>
                  {item.summaryPreview && (
                    <p className="line-clamp-1 text-xs text-muted-foreground">{item.summaryPreview}</p>
                  )}
                  {cvd && (
                    <div className="flex max-w-xs items-center gap-2 pt-0.5">
                      <Progress value={cvd.percent} className="h-1.5" />
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        Day {cvd.day}/{cvd.totalDays}
                      </span>
                    </div>
                  )}
                </div>

                <span
                  className={cn(
                    'shrink-0 font-mono text-xs tabular-nums',
                    cd.overdue
                      ? 'font-medium text-destructive'
                      : cd.within72h
                        ? 'text-warning'
                        : 'text-muted-foreground',
                  )}
                >
                  {cd.label}
                </span>

                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Return to inbox"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void onReturnToTriage(item.itemId)}
                  >
                    <RotateCcw className="size-3" />
                    Return
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Extend 7 days"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      void onSnoozeItem(
                        item.itemId,
                        new Date(Date.now() + 7 * DAY_MS).toISOString(),
                      )
                    }
                  >
                    +7d
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title="Mark done"
                    aria-label={`Resolve ${item.title}`}
                    onClick={() => void onResolveItem(item.itemId)}
                  >
                    <Check className="size-3.5 text-muted-foreground hover:text-foreground" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
