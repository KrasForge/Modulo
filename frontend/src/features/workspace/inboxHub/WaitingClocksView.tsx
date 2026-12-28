import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Hourglass,
  Moon,
  Plus,
  RotateCcw,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { Badge, Button, Input, Progress, cn } from '@/ui';
import {
  computeSnoozeIso,
  enclaveMetaFor,
  type BoundaryItem,
  type CrmContact,
  type CustodyEnclave,
} from './inboxHubModel';

export type WaitingClockKind = 'waiting_for' | 'cvd_embargo' | 'legal_deadline';

export interface AddWaitingClockPayload {
  title: string;
  summaryPreview: string;
  kind: WaitingClockKind;
  sourcePluginId: string;
  slaDueAt: string;
  counterparty?: string;
  threadRef?: string;
  contactId?: string;
  gatePayload: Record<string, unknown>;
}

export interface WaitingClocksViewProps {
  activeEnclave: CustodyEnclave;
  items: BoundaryItem[];
  contacts: CrmContact[];
  onAddClock: (payload: AddWaitingClockPayload) => void | Promise<void>;
  onSnoozeItem: (itemId: string, snoozedUntilIso: string) => void | Promise<void>;
  onReturnToTriage: (itemId: string) => void | Promise<void>;
  onResolveItem: (itemId: string) => void | Promise<void>;
}

type ClockFilter = 'all' | 'expiring_72h' | 'cvd' | 'waiting' | 'legal' | 'snoozed';

const KIND_TO_PLUGIN: Record<WaitingClockKind, { pluginId: string; label: string; shortTag: string }> = {
  waiting_for: {
    pluginId: 'tasks.delegation_waiting_for',
    label: 'Waiting-For (#042)',
    shortTag: '#042 Waiting-For',
  },
  cvd_embargo: {
    pluginId: 'security.disclosure_coordinator',
    label: '90-day CVD Embargo (#078)',
    shortTag: '#078 CVD Embargo',
  },
  legal_deadline: {
    pluginId: 'comms.correspondence_archive',
    label: 'Legal Deadline (#158)',
    shortTag: '#158 Legal Deadline',
  },
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SEVENTY_TWO_HOURS_MS = 72 * HOUR_MS;

function classifyClock(item: BoundaryItem): WaitingClockKind | 'snoozed' {
  if (item.status === 'snoozed') return 'snoozed';
  const payloadKind = item.gatePayload?.clockKind;
  if (payloadKind === 'cvd_embargo' || item.sourcePluginId.includes('disclosure') || item.sourcePluginId.includes('078')) {
    return 'cvd_embargo';
  }
  if (
    payloadKind === 'legal_deadline' ||
    item.sourcePluginId.includes('correspondence') ||
    item.sourcePluginId.includes('158')
  ) {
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
    return { label: 'No deadline set', overdue: false, within72h: false, msRemaining: Number.MAX_SAFE_INTEGER };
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

  let span: string;
  if (days > 0) {
    span = `${days}d ${hours}h`;
  } else if (hours > 0) {
    span = `${hours}h ${mins}m`;
  } else {
    span = `${Math.max(1, mins)}m`;
  }

  return {
    label: overdue ? `Overdue by ${span}` : `${span} remaining`,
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

  const elapsedDays = Math.floor((Date.now() - startMs) / DAY_MS) + 1;
  const day = Math.max(1, Math.min(totalDays, elapsedDays));
  const percent = Math.round((day / totalDays) * 100);
  return { day, totalDays, percent };
}

function defaultDueDateForKind(kind: WaitingClockKind): string {
  const offsetDays = kind === 'cvd_embargo' ? 90 : kind === 'legal_deadline' ? 14 : 7;
  return new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

export function WaitingClocksView({
  activeEnclave,
  items,
  contacts,
  onAddClock,
  onSnoozeItem,
  onReturnToTriage,
  onResolveItem,
}: WaitingClocksViewProps) {
  const enclaveMeta = enclaveMetaFor(activeEnclave);
  const [filter, setFilter] = useState<ClockFilter>('all');

  // Inline + Add Waiting / CVD Clock bar state
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<WaitingClockKind>('waiting_for');
  const [dueDate, setDueDate] = useState(() => defaultDueDateForKind('waiting_for'));
  const [counterparty, setCounterparty] = useState('');
  const [threadRef, setThreadRef] = useState('');

  const clockItems = useMemo(() => {
    return items
      .filter((item) => {
        if (item.status === 'archived' || item.status === 'routed' || item.status === 'signed_released') {
          return false;
        }
        return (
          item.streamKind === 'waiting_clock' ||
          item.status === 'waiting_external' ||
          item.status === 'snoozed'
        );
      })
      .sort((a, b) => {
        const ma = formatCountdown(effectiveTargetIso(a)).msRemaining;
        const mb = formatCountdown(effectiveTargetIso(b)).msRemaining;
        return ma - mb;
      });
  }, [items]);

  const kpis = useMemo(() => {
    let expiring72h = 0;
    let cvdClocks = 0;
    let waitingExternal = 0;
    let snoozed = 0;

    for (const item of clockItems) {
      const cat = classifyClock(item);
      const cd = formatCountdown(effectiveTargetIso(item));
      if (cd.within72h) expiring72h += 1;
      if (cat === 'cvd_embargo') cvdClocks += 1;
      if (cat === 'snoozed') {
        snoozed += 1;
      } else {
        waitingExternal += 1;
      }
    }
    return { expiring72h, cvdClocks, waitingExternal, snoozed };
  }, [clockItems]);

  const visibleItems = useMemo(() => {
    return clockItems.filter((item) => {
      if (filter === 'all') return true;
      const cat = classifyClock(item);
      if (filter === 'expiring_72h') return formatCountdown(effectiveTargetIso(item)).within72h;
      if (filter === 'cvd') return cat === 'cvd_embargo';
      if (filter === 'waiting') return cat === 'waiting_for';
      if (filter === 'legal') return cat === 'legal_deadline';
      if (filter === 'snoozed') return cat === 'snoozed';
      return true;
    });
  }, [clockItems, filter]);

  const handleKindChange = (nextKind: WaitingClockKind) => {
    setKind(nextKind);
    setDueDate(defaultDueDateForKind(nextKind));
  };

  const handleSubmitClock = async () => {
    if (!title.trim() || !dueDate) return;
    const meta = KIND_TO_PLUGIN[kind];
    const matchedContact = counterparty.trim()
      ? contacts.find(
          (c) =>
            c.name.toLowerCase().includes(counterparty.trim().toLowerCase()) ||
            (c.email ?? '').toLowerCase() === counterparty.trim().toLowerCase(),
        )
      : undefined;

    const slaDueAt = new Date(`${dueDate}T17:00:00Z`).toISOString();
    const nowIso = new Date().toISOString();

    await onAddClock({
      title: title.trim(),
      summaryPreview: [
        counterparty.trim() ? `Counterparty: ${counterparty.trim()}` : null,
        threadRef.trim() ? `Ref: ${threadRef.trim()}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || meta.label,
      kind,
      sourcePluginId: meta.pluginId,
      slaDueAt,
      counterparty: counterparty.trim() || undefined,
      threadRef: threadRef.trim() || undefined,
      contactId: matchedContact?.id,
      gatePayload: {
        clockKind: kind,
        counterparty: counterparty.trim() || undefined,
        threadRef: threadRef.trim() || undefined,
        embargoStartAt: kind === 'cvd_embargo' ? nowIso : undefined,
      },
    });

    setTitle('');
    setCounterparty('');
    setThreadRef('');
  };

  return (
    <div
      data-testid="inbox-waiting-clocks"
      className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-background p-5"
    >
      <div className="mx-auto w-full max-w-5xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Hourglass className="size-4 text-primary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-foreground">Waiting &amp; Clocks</h2>
              <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                #042 · #078 · #158 · #095
              </span>
              <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-subtle-foreground">
                {enclaveMeta.shortLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Delegation follow-ups, 90-day Coordinated Vulnerability Disclosure embargoes, statutory deadlines,
              and snoozed boundary items.
            </p>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border bg-surface/45 p-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Expiring &le; 72h</span>
              <AlertTriangle
                className={cn('size-3.5', kpis.expiring72h > 0 ? 'text-warning' : 'text-muted-foreground')}
              />
            </div>
            <p
              className={cn(
                'mt-1 font-mono text-xl font-semibold tabular-nums',
                kpis.expiring72h > 0 ? 'text-warning' : 'text-foreground',
              )}
            >
              {kpis.expiring72h}
            </p>
          </div>

          <div className="rounded-lg border border-border bg-surface/45 p-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Active CVD Clocks</span>
              <ShieldAlert className="size-3.5 text-info" />
            </div>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
              {kpis.cvdClocks}
            </p>
          </div>

          <div className="rounded-lg border border-border bg-surface/45 p-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Waiting External</span>
              <Clock className="size-3.5 text-primary" />
            </div>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
              {kpis.waitingExternal}
            </p>
          </div>

          <div className="rounded-lg border border-border bg-surface/45 p-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Snoozed (#095)</span>
              <Moon className="size-3.5 text-muted-foreground" />
            </div>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
              {kpis.snoozed}
            </p>
          </div>
        </div>

        {/* Inline + Add Waiting / CVD Clock Bar */}
        <div className="rounded-lg border border-border bg-surface/40 p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Plus className="size-3.5 text-primary" />
            Add Waiting / CVD Clock
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmitClock();
                }
              }}
              placeholder="Clock title (e.g. CVD-2026-04 vendor patch)"
              className="h-8 bg-background text-xs lg:col-span-2"
            />
            <select
              value={kind}
              onChange={(e) => handleKindChange(e.target.value as WaitingClockKind)}
              aria-label="Clock kind"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="waiting_for">Waiting-For (#042)</option>
              <option value="cvd_embargo">90-day CVD Embargo (#078)</option>
              <option value="legal_deadline">Legal Deadline (#158)</option>
            </select>
            <Input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              aria-label="Due date"
              className="h-8 bg-background font-mono text-xs"
            />
            <Input
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Counterparty / PSIRT"
              className="h-8 bg-background text-xs"
            />
            <Button
              size="sm"
              className="h-8 gap-1 text-xs"
              disabled={!title.trim() || !dueDate}
              onClick={() => void handleSubmitClock()}
            >
              <Plus className="size-3.5" />
              Add Clock
            </Button>
          </div>
          <div className="mt-2">
            <Input
              value={threadRef}
              onChange={(e) => setThreadRef(e.target.value)}
              placeholder="Optional PGP fingerprint / thread ref / registered mail docket ID…"
              className="h-7 bg-background font-mono text-[11px]"
            />
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${clockItems.length})` },
              { id: 'expiring_72h', label: `Expiring <= 72h (${kpis.expiring72h})` },
              { id: 'cvd', label: `CVD Embargo #078 (${kpis.cvdClocks})` },
              { id: 'waiting', label: 'Waiting-For #042' },
              { id: 'legal', label: 'Legal #158' },
              { id: 'snoozed', label: `Snoozed #095 (${kpis.snoozed})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                filter === pill.id
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Countdown Cards */}
        {visibleItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface/25 px-6 py-12 text-center">
            <Clock className="mx-auto mb-2 size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">No active clocks in this filter</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Add a Waiting-For SLA, 90-day CVD embargo, or statutory deadline above, or log one via{' '}
              <span className="font-mono text-foreground">[w]</span> from any Comms thread.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleItems.map((item) => {
              const cat = classifyClock(item);
              const targetIso = effectiveTargetIso(item);
              const countdown = formatCountdown(targetIso);
              const isCvd = cat === 'cvd_embargo';
              const cvdProgress = isCvd ? computeCvdDayProgress(item) : null;
              const counterpartyLabel =
                typeof item.gatePayload?.counterparty === 'string'
                  ? item.gatePayload.counterparty
                  : undefined;
              const refLabel =
                typeof item.gatePayload?.threadRef === 'string'
                  ? item.gatePayload.threadRef
                  : typeof item.gatePayload?.pgpFingerprint === 'string'
                    ? item.gatePayload.pgpFingerprint
                    : undefined;

              return (
                <div
                  key={item.itemId}
                  className={cn(
                    'rounded-lg border bg-surface/45 p-4 transition-colors',
                    countdown.overdue
                      ? 'border-destructive/45'
                      : countdown.within72h
                        ? 'border-warning/40'
                        : 'border-border',
                  )}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {cat === 'snoozed' ? (
                          <Badge variant="outline" className="gap-1 font-mono text-[10px] text-muted-foreground">
                            <Moon className="size-3" />
                            #095 Snoozed
                          </Badge>
                        ) : cat === 'cvd_embargo' ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-info/40 bg-info/10 font-mono text-[10px] text-info"
                          >
                            <ShieldAlert className="size-3" />
                            #078 CVD Embargo
                          </Badge>
                        ) : cat === 'legal_deadline' ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-warning/40 bg-warning/10 font-mono text-[10px] text-warning"
                          >
                            <Scale className="size-3" />
                            #158 Legal Deadline
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="gap-1 border-primary/35 bg-primary/10 font-mono text-[10px] text-primary"
                          >
                            <Clock className="size-3" />
                            #042 Waiting-For
                          </Badge>
                        )}
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {item.tlp}
                        </span>
                        {counterpartyLabel && (
                          <span className="text-xs font-medium text-subtle-foreground">
                            {counterpartyLabel}
                          </span>
                        )}
                        {refLabel && (
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {refLabel}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
                      {item.summaryPreview && (
                        <p className="text-xs text-muted-foreground">{item.summaryPreview}</p>
                      )}

                      {cvdProgress && (
                        <div className="max-w-md space-y-1 pt-1">
                          <div className="flex items-center justify-between font-mono text-[10px] text-subtle-foreground">
                            <span>90-Day Disclosure Embargo Window</span>
                            <span>
                              Day {cvdProgress.day}/{cvdProgress.totalDays} ({cvdProgress.percent}%)
                            </span>
                          </div>
                          <Progress value={cvdProgress.percent} className="h-1.5" />
                        </div>
                      )}
                    </div>

                    {/* Right: Exact Countdown & Actions */}
                    <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
                      <div className="text-left lg:text-right">
                        <p
                          className={cn(
                            'font-mono text-sm font-semibold tabular-nums',
                            countdown.overdue
                              ? 'text-destructive'
                              : countdown.within72h
                                ? 'text-warning'
                                : 'text-primary',
                          )}
                        >
                          {countdown.label}
                        </p>
                        {targetIso && (
                          <p className="font-mono text-[10px] text-muted-foreground">
                            Due {new Date(targetIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                          </p>
                        )}
                      </div>

                      {/* Quick Snooze Presets */}
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => void onSnoozeItem(item.itemId, computeSnoozeIso('after_focus'))}
                        >
                          After Focus
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => void onSnoozeItem(item.itemId, computeSnoozeIso('tomorrow_0900'))}
                        >
                          Tomorrow 09:00
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => void onSnoozeItem(item.itemId, computeSnoozeIso('next_monday'))}
                        >
                          Next Monday
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2.5 text-xs"
                          onClick={() => void onReturnToTriage(item.itemId)}
                        >
                          <RotateCcw className="size-3" />
                          Return to Triage
                        </Button>
                        <Button
                          size="sm"
                          className="h-7 gap-1 px-2.5 text-xs"
                          onClick={() => void onResolveItem(item.itemId)}
                        >
                          <CheckCircle2 className="size-3" />
                          Mark Resolved
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
