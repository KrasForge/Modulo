import { useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Trash2, Zap } from 'lucide-react';
import { Alert, AlertDescription, AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Badge, Button, EmptyState, Spinner, Switch } from '@/ui';
import { NewTriggerForm } from './NewTriggerForm';
import { EVENTS, reason, triggersApi, type InstalledWorkflow, type RunState, type Trigger, type TriggerRun, type WaitingEvent } from './triggersApi';
import { useLive } from './useLive';

const STATE: Record<RunState, { label: string; variant: 'success' | 'warning' | 'destructive' | 'outline' }> = {
  running: { label: 'Running', variant: 'outline' }, waiting: { label: 'Waits for you', variant: 'warning' },
  completed: { label: 'Done', variant: 'success' }, failed: { label: 'Failed', variant: 'destructive' }, cancelled: { label: 'Stopped', variant: 'outline' },
};
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const cause = (trigger: Trigger) => trigger.kind === 'cron' ? `${trigger.cron!.schedule} (${trigger.cron!.time_zone})`
  : trigger.kind === 'event' ? EVENTS[trigger.event!.type]?.label ?? trigger.event!.type : 'A webhook is called';

function Runs({ trigger, navigate }: { trigger: Trigger; navigate: (path: string) => void }) {
  const { value: runs, error } = useLive<TriggerRun[]>(() => triggersApi.runs(trigger.id));
  if (!runs) return error ? <p role="alert" className="text-sm">{error}</p> : <Spinner className="size-4 text-muted-foreground" />;
  if (!runs.length) return <p className="text-sm text-muted-foreground">It has not started anything yet.</p>;
  return <ul className="divide-y divide-border" aria-label={`Runs of ${trigger.name}`}>{runs.map((run) => <li key={`${run.event_id}:${run.graph_id}`} className="flex min-h-12 flex-wrap items-center gap-2 py-1 text-sm">
    <time dateTime={run.at}>{time(run.at)}</time>
    {run.refused ? <span className="text-muted-foreground">Not started: {reason(run.refused)}</span>
      : <Badge variant={STATE[run.state ?? 'running'].variant}>{run.state ? STATE[run.state].label : 'Started'}</Badge>}
    {run.state === 'waiting' && <Button size="sm" variant="outline" onClick={() => navigate('approvals')}>Decide</Button>}
  </li>)}</ul>;
}

/** Events that Praxis does not have. Saving went on without it, so this is where the delay shows. */
function Waiting({ events, again }: { events: WaitingEvent[]; again: () => Promise<void> }) {
  if (!events.length) return null;
  const refused = events.filter((event) => event.state === 'REFUSED');
  const pending = events.length - refused.length;
  return <Alert variant={refused.length ? 'destructive' : 'default'}><AlertDescription className="space-y-2">
    {pending > 0 && <p>{pending === 1 ? 'One event waits' : `${pending} events wait`} for Praxis. {pending === 1 ? 'It is' : 'They are'} saved and will be sent as soon as it answers.</p>}
    {refused.length > 0 && <p>Praxis refused {refused.length === 1 ? 'one event' : `${refused.length} events`}, so nothing was started.</p>}
    <details><summary className="cursor-pointer">Show them</summary><ul className="mt-2 space-y-1">{events.map((event) => <li key={event.id} className="flex flex-wrap items-center gap-2">
      <span>{time(event.createdAt)} · {EVENTS[event.type]?.label ?? event.type}{event.error && ` · ${reason(event.error)}`}</span>
      {event.error && <Button size="sm" variant="outline" onClick={() => void triggersApi.resend(event.id).then(again, again)}><RefreshCw />Send again</Button>}
    </li>)}</ul></details>
  </AlertDescription></Alert>;
}

export function TriggersView({ navigate }: { navigate: (path: string) => void }) {
  const list = useLive(triggersApi.list);
  const waiting = useLive<WaitingEvent[]>(triggersApi.waiting);
  const workflows = useLive<InstalledWorkflow[]>(triggersApi.workflows);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Trigger | null>(null);
  const [error, setError] = useState('');
  const change = async (work: () => Promise<unknown>) => {
    setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'It was not changed.'); }
    await list.again();
  };
  const triggers = list.value?.triggers;
  return <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8"><div className="mx-auto max-w-3xl space-y-5">
    <header className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1"><h1 className="text-xl font-semibold">Triggers</h1>
      <p className="mt-1 text-sm text-muted-foreground">What starts a workflow in Praxis by itself. What it may do is written in the workflow. Questions and failures come to the inbox.</p></div>
      {triggers && <Button className="min-h-12" variant="outline" aria-expanded={adding} onClick={() => setAdding(!adding)}>New trigger</Button>}</header>
    <Waiting events={waiting.value ?? []} again={waiting.again} />
    {(error || list.error) && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">{error || list.error}<Button size="sm" variant="outline" onClick={() => void change(async () => undefined)}>Try again</Button></AlertDescription></Alert>}
    {adding && <NewTriggerForm workflows={workflows.value ?? []} onInstalled={() => void workflows.again()} onCreated={() => { setAdding(false); void list.again(); }} />}
    {!triggers ? !list.error && <Spinner className="size-5 text-muted-foreground" />
      : !triggers.length ? !adding && <EmptyState icon={<Zap className="size-5" />} title="No triggers yet" description="A trigger starts a workflow when you capture something, import bookings or decide a card, or at fixed times." />
        : <ul className="space-y-3">{triggers.map((trigger) => {
          const shown = open === trigger.id, live = list.value!.open.filter((one) => one.triggerId === trigger.id);
          return <li key={trigger.id} className="rounded-lg border border-border">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
              <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : trigger.id)} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-left">
                {shown ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                <span className="min-w-0"><span className="block font-medium">{trigger.name}</span>
                  <span className="block text-sm text-muted-foreground">{cause(trigger)} → {trigger.workflow.name} {trigger.workflow.version}{trigger.enabled && trigger.next_due && ` · next ${time(trigger.next_due)}`}</span></span></button>
              {live.map((one) => <Badge key={one.state} variant={STATE[one.state].variant}>{one.runs} · {STATE[one.state].label}</Badge>)}
              <Switch checked={trigger.enabled} aria-label={`${trigger.name} is on`} onCheckedChange={(enabled) => void change(() => triggersApi.enable(trigger.id, enabled))} />
              <Button size="icon" variant="ghost" className="size-12" aria-label={`Remove ${trigger.name}`} onClick={() => setRemoving(trigger)}><Trash2 /></Button>
            </div>
            {shown && <div className="space-y-3 border-t border-border px-4 py-3">
              <label className="flex min-h-12 items-center gap-3 text-sm"><Switch checked={trigger.permitted === true} aria-label={`${trigger.name} acts without asking`} onCheckedChange={(allowed) => void change(() => triggersApi.permit(trigger, allowed))} />
                <span>Changes things in Modulo without asking on every run</span></label>
              <Runs trigger={trigger} navigate={navigate} /></div>}
          </li>;
        })}</ul>}
    <AlertDialog open={removing !== null} onOpenChange={(shown) => { if (!shown) setRemoving(null); }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle><AlertDialogDescription>It starts nothing any more, and its list of runs goes with it. Runs that are under way go on. To pause it, switch it off.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><AlertDialogAction onClick={() => { const gone = removing!; setRemoving(null); void change(() => triggersApi.remove(gone.id)); }}>Remove</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </div></main>;
}
