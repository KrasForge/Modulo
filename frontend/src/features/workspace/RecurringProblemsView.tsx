// Iteration: what keeps going wrong. Resolved problems grouped by root cause, with how often each is
// expected to recur and the typical time to fix, plus environments that show up again and again.
import { Link } from 'react-router-dom';
import { Repeat } from 'lucide-react';
import { cn } from '@/ui';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { formatMinutes, metaFromRecord, problemType, recurringProblems } from './problemSupport';

export function RecurringProblemsView() {
  const [data] = useLifeCollection('problem-meta');
  const metas = data.records.map(metaFromRecord);
  const summary = recurringProblems(metas);
  if (!summary.resolved) return <ToolPage title="Recurring problems" icon={Repeat}>
    <ToolEmpty icon={Repeat} title="No resolved problems yet">When you resolve a problem in Problem-Solving you record its root cause; the causes that keep coming back show up here.</ToolEmpty>
  </ToolPage>;
  return <ToolPage title="Recurring problems" icon={Repeat} wide
    description={`${summary.resolved} resolved${summary.medianMinutes !== undefined ? ` · typically fixed in ${formatMinutes(summary.medianMinutes)}` : ''}`}>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <section aria-label="Root causes" className="space-y-2">
        {summary.causes.map((cause) => <article key={cause.cause} className={cn('space-y-1 rounded-lg border bg-card p-3 text-sm', cause.count > 1 || cause.recurring ? 'border-warning/40' : 'border-border')}>
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold">{cause.cause}</h3>
            <span className="text-xs text-muted-foreground">{cause.count} problem{cause.count === 1 ? '' : 's'}{cause.recurring ? ` · ${cause.recurring} likely to recur` : ''}{cause.medianMinutes !== undefined ? ` · median ${formatMinutes(cause.medianMinutes)} to fix` : ''}</span></div>
          {(cause.count > 1 || cause.recurring > 0) && <p className="text-xs text-warning">Comes back: worth a playbook, a check in a procedure, or fixing it at the source.</p>}
          <ul className="space-y-0.5 text-xs">{cause.examples.map((meta) => <li key={meta.sessionId}>
            <Link to={`/app/noesis-problem?session=${encodeURIComponent(meta.sessionId)}`} className="hover:underline">{meta.symptom.split('\n')[0].slice(0, 110)}</Link>
            <span className="text-muted-foreground"> · {problemType(meta.type).label}{meta.rootWhy ? ` · ${meta.rootWhy.slice(0, 90)}` : ''}</span></li>)}</ul>
        </article>)}
      </section>
      <aside className="space-y-2 rounded-lg border border-border p-3 text-sm">
        <h3 className="text-xs font-semibold">Environments that come up again</h3>
        {summary.environments.length ? <ul className="space-y-0.5 text-xs">{summary.environments.map((item) => <li key={item.environment} className="flex justify-between gap-2"><span className="truncate">{item.environment}</span><span className="text-muted-foreground">{item.count}</span></li>)}</ul>
          : <p className="text-xs text-muted-foreground">No environment appears in more than one problem.</p>}
      </aside>
    </div>
  </ToolPage>;
}
