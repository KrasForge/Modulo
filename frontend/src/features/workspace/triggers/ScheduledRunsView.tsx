import { CalendarClock } from 'lucide-react';
import { Alert, AlertDescription, Button, EmptyState, Spinner } from '@/ui';
import { agenda, triggersApi, type Upcoming } from './triggersApi';
import { useLive } from './useLive';

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function ScheduledRunsView({ navigate }: { navigate: (path: string) => void }) {
  const { value, error, again } = useLive<Upcoming>(triggersApi.upcoming);
  const days = value ? agenda(value) : [];
  return <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8"><div className="mx-auto max-w-3xl space-y-5">
    <header><h1 className="text-xl font-semibold">Scheduled runs</h1><p className="mt-1 text-sm text-muted-foreground">When agents start by themselves, and when the time of a running mission is up at the latest.</p></header>
    {error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">{error}<Button size="sm" variant="outline" onClick={() => void again()}>Try again</Button></AlertDescription></Alert>}
    {!value ? !error && <Spinner className="size-5 text-muted-foreground" />
      : !days.length ? <EmptyState icon={<CalendarClock className="size-5" />} title="Nothing planned" description={value.configured ? 'Triggers at fixed times and running missions show up here.' : 'This server is not connected to Praxis.'} />
        : days.map(([label, entries]) => <section key={label} aria-label={label}><h2 className="mb-2 text-sm font-semibold">{label}</h2>
          <ul className="space-y-2">{entries.map((entry) => <li key={entry.key}><button type="button" onClick={() => navigate(entry.path)} className="flex min-h-12 w-full flex-wrap items-center gap-x-3 rounded-lg border border-border px-4 py-2 text-left hover:bg-muted">
            <time dateTime={entry.at} className="tabular-nums">{clock(entry.at)}</time><span className="min-w-0 flex-1 truncate font-medium">{entry.title}</span><span className="text-sm text-muted-foreground">{entry.detail}</span></button></li>)}</ul></section>)}
  </div></main>;
}
