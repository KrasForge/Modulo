// Work & Missions on a phone: a pill in the top bar, and what it opens.
import { useEffect, useState } from 'react';
import { CircleParking, Play } from 'lucide-react';
import { Badge, Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, cn } from '@/ui';
import { praxisApi, type ProcessState } from '../../praxis/praxisApi';
import { inProgress, SLOTS } from '../contexts/focusContexts';
import type { ContextActions } from '../contexts/useFocusContexts';
import type { Lens } from '../plugins/modes';
import { describeHost, hostTone, type HostStatus, TONES } from '../shell/hostStatus';
import { LensSwitch } from '../shell/RailStatus';

const LATEST = 5;
const STATES: Record<ProcessState, string> = { pending: 'Waits to start', running: 'Running', suspended: 'Paused', completed: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
interface AgentRun { id: string; objective: string; state: ProcessState; reason: string | null }

/** The newest agent runs of the account, asked for while the sheet is open. */
function useAgentRuns(on: boolean): AgentRun[] | 'failed' | undefined {
  const [runs, setRuns] = useState<AgentRun[] | 'failed'>();
  useEffect(() => {
    if (!on) return setRuns(undefined);
    let closed = false;
    void (async () => {
      try {
        if (!(await praxisApi.status()).configured) return;
        const latest = (await praxisApi.list()).slice(0, LATEST);
        // One that Praxis no longer knows is left out.
        const views = await Promise.allSettled(latest.map((one) => praxisApi.inspect(one.processId)));
        if (closed) return;
        setRuns(latest.flatMap((one, n) => {
          const view = views[n];
          return view.status === 'fulfilled' ? [{ id: one.processId, objective: one.objective, state: view.value.state, reason: view.value.blocking_reason }] : [];
        }));
      } catch { if (!closed) setRuns('failed'); }
    })();
    return () => { closed = true; };
  }, [on]);
  return runs;
}

interface WorkProps { contexts: ContextActions; host: HostStatus | null }

export function PhoneWorkPill({ contexts, host, active, onOpen }: WorkProps & { active: boolean; onOpen: () => void }) {
  const working = inProgress(contexts.state).length, limit = contexts.state.limit ?? SLOTS;
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-current={active ? 'page' : undefined}
      aria-label={`Work & Missions: ${working} of ${limit} in progress${host ? `. Host: ${describeHost(host)}` : ''}`}
      className="flex h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span className={cn('flex h-8 items-center gap-[6px] rounded-full border border-border px-[10px] text-xs', active && 'bg-primary/15 text-primary')}>
        <span aria-hidden="true" className={cn('size-[8px] rounded-full', host ? TONES[hostTone(host)] : 'bg-muted-foreground')} />
        <span className={cn('font-mono', working >= limit && 'text-warning')}>{working}/{limit}</span>
      </span>
    </button>
  );
}

export function WorkSheet({ open, onOpenChange, contexts, host, lens, onLens, navigate }: WorkProps & {
  open: boolean; onOpenChange: (open: boolean) => void; lens: Lens; onLens: (lens: Lens) => void; navigate: (view: string) => void;
}) {
  const runs = useAgentRuns(open && lens !== 'off-hours');
  const { state } = contexts;
  const go = (work: () => void) => { onOpenChange(false); work(); };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85%] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Work &amp; Missions</SheetTitle>
          <SheetDescription>{host ? describeHost(host) : 'Your contexts and the latest agent runs.'}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4 pb-4">
          <section aria-label="Contexts" className="space-y-2">
            <h3 className="text-sm font-semibold">Contexts</h3>
            {state.contexts.length === 0 && <p className="text-sm text-muted-foreground">None yet. A context keeps the place where you left a piece of work.</p>}
            <ul className="divide-y divide-border">{state.contexts.map((one) => (
              <li key={one.slot} className="flex min-h-14 items-center gap-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{one.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{one.parked ? 'Parked' : one.slot === state.active ? 'Here' : 'In progress'}{one.nextStep ? ` · ${one.nextStep}` : ''}</span>
                </span>
                {!one.parked && <Button size="sm" variant="outline" aria-label={`Park ${one.name}`} onClick={() => contexts.parkContext(one.slot)}><CircleParking aria-hidden="true" />Park</Button>}
                {(one.parked || one.slot !== state.active) && <Button size="sm" aria-label={`Resume ${one.name}`} onClick={() => go(() => contexts.resume(one.slot))}><Play aria-hidden="true" />Resume</Button>}
              </li>
            ))}</ul>
          </section>
          {runs === 'failed' && <p role="status" className="text-sm text-muted-foreground">The agent runs cannot be read at the moment.</p>}
          {Array.isArray(runs) && runs.length > 0 && <section aria-label="Agent runs" className="space-y-2">
            <h3 className="text-sm font-semibold">Agent runs</h3>
            <ul className="divide-y divide-border">{runs.map((run) => (
              <li key={run.id} className="flex min-h-12 items-center gap-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{run.objective}</span>
                  {run.reason && <span className="block truncate text-xs text-muted-foreground">{run.reason}</span>}
                </span>
                <Badge variant={run.state === 'failed' ? 'destructive' : 'secondary'}>{STATES[run.state] ?? run.state}</Badge>
              </li>
            ))}</ul>
          </section>}
          <div className="flex items-center gap-2 border-t border-border pt-3">
            <Button variant="outline" className="flex-1" onClick={() => go(() => navigate('work'))}>Open Work &amp; Missions</Button>
            <LensSwitch lens={lens} onChange={onLens} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
