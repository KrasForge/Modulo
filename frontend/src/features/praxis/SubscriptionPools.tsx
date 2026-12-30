import { useEffect, useState } from 'react';
import { PauseCircle } from 'lucide-react';
import { Button, cn } from '@/ui';
import { parkedLabel, timeUntil } from './quotaText';
import { praxisApi, type QuotaMode, type QuotaPark, type QuotaPool, type QuotaStatus } from './praxisApi';

const EVERY_MS = 60_000;

/** What the pools have left; asked once a minute while it is on screen. 'failed' when Praxis did not answer. */
function useQuota(): QuotaStatus | 'failed' | null {
  const [status, setStatus] = useState<QuotaStatus | 'failed' | null>(null);
  useEffect(() => {
    let closed = false;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      praxisApi.quota().then(next => { if (!closed) setStatus(next); }, () => { if (!closed) setStatus('failed'); });
    };
    ask();
    const timer = window.setInterval(ask, EVERY_MS);
    document.addEventListener('visibilitychange', ask);
    return () => { closed = true; clearInterval(timer); document.removeEventListener('visibilitychange', ask); };
  }, []);
  return status;
}

/** Which window is the tighter one decides whether work can start, so that one is shown. */
function tighter(pool: QuotaPool): { name: string; left: number; reset: number | null } | null {
  const windows = [
    { name: '5h', left: pool.remaining_5h_pct, reset: pool.reset_5h_epoch_sec ?? null },
    { name: 'week', left: pool.remaining_weekly_pct, reset: pool.reset_weekly_epoch_sec ?? null },
  ].filter((one): one is { name: string; left: number; reset: number | null } => typeof one.left === 'number');
  return windows.length ? windows.reduce((a, b) => (b.left < a.left ? b : a)) : null;
}

const STATES: Record<QuotaPool['state'], string> = {
  ready: 'Ready', reserved: 'Reserved for you', exhausted: 'Used up', unknown: 'Unknown', unavailable: 'Not available',
};

function PoolRow({ pool, floor }: { pool: QuotaPool; floor: number }) {
  const window = tighter(pool);
  const left = window ? Math.round(window.left) : null;
  return (
    <li data-testid={`quota-pool-${pool.id}`} data-state={pool.state} className="space-y-1">
      <div className="flex justify-between gap-2">
        <span className="text-muted-foreground">{pool.label}{window ? ` (${window.name})` : ''}</span>
        <span className="text-right font-medium tabular-nums">
          {window === null || left === null ? STATES[pool.state]
            : `${pool.source === 'estimate' ? '~' : ''}${left}%${window.reset ? ` • Resets ${timeUntil(window.reset)}` : ''}`}
        </span>
      </div>
      {left !== null && (
        <div role="meter" aria-label={`${pool.label}: quota left`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left}
          aria-valuetext={`${left}% left, ${STATES[pool.state].toLowerCase()}`} className="relative h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full', pool.state === 'ready' ? 'bg-success' : pool.state === 'reserved' ? 'bg-warning' : 'bg-destructive')}
            style={{ width: `${left}%` }} />
          <span aria-hidden className="absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${floor}%` }} />
        </div>
      )}
    </li>
  );
}

/** Section of the System Status popover (#066). */
export function SubscriptionPools() {
  const status = useQuota();
  const floor = status && status !== 'failed' ? status.floor_pct ?? 20 : 20;
  return (
    <section aria-labelledby="subscription-pools" data-testid="subscription-pools" className="mt-3 border-t border-border pt-3">
      <h3 id="subscription-pools" className="mb-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
        Subscription Pools ({floor}% Interactive Reserve Protected)
      </h3>
      {status === null ? <p className="text-muted-foreground">Loading…</p>
        : status === 'failed' ? <p className="text-muted-foreground">Praxis did not answer.</p>
          : !status.available ? <p className="text-muted-foreground">No worker has reported its pools.</p>
            : <ul className="space-y-2">{status.pools.map(pool => <PoolRow key={pool.id} pool={pool} floor={floor} />)}</ul>}
      {status && status !== 'failed' && status.parked.length > 0 && (
        <p className="mt-2 text-warning">
          {status.parked.length === 1 ? '1 task is paused' : `${status.parked.length} tasks are paused`} until a window resets.
        </p>
      )}
    </section>
  );
}

/** A parked task in the graph monitor (#055): when it goes on, and the two ways to go on now. */
export function ParkedTask({ park, busy, onResume }: { park: QuotaPark; busy: boolean; onResume: (mode: QuotaMode) => void }) {
  return (
    <section aria-label="Paused for quota" data-testid="quota-parked" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3">
      <p className="mr-auto flex items-center gap-2 text-sm font-medium"><PauseCircle aria-hidden className="size-4" />{parkedLabel(park)}</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onResume('floor')}>Override Floor (Use last 20%)</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onResume('local')}>Run on Local Llama</Button>
    </section>
  );
}
