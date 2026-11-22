// Topic threads (Iteration): one topic followed through every stage it passed, with what happened at
// each step: story → exploration → research → decision → draft → procedure → review.
import { useMemo, useState } from 'react';
import { ArrowRight, GitCommitVertical, Waypoints } from 'lucide-react';
import { Button, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { ToolPage } from './workspaceTools/ToolPage';
import { STAGES, STAGE_ENTRY } from './knowledgeFlow';
import { topicThreads, type Thread } from './flowThreads';
import { takeRoute } from './flowRoutes';
import { useHandoffs } from './useHandoffs';

const STATUS_CLASS: Record<string, string> = { waiting: 'text-primary', taken: 'text-warning', done: 'text-success', sent: 'text-muted-foreground', dropped: 'text-muted-foreground line-through' };
const STATUS_LABEL: Record<string, string> = { waiting: 'waiting', taken: 'in progress', done: 'done', sent: 'sent', dropped: 'dropped' };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function TopicThreadsView({ navigateView }: WorkspaceViewProps) {
  const flow = useHandoffs();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const threads = useMemo(() => topicThreads(flow.handoffs), [flow.handoffs]);
  const shown = threads.filter((thread) => (all || thread.steps.length > 1)
    && (!query || `${thread.title} ${thread.steps.map((step) => `${step.title} ${step.outcome ?? ''}`).join(' ')}`.toLowerCase().includes(query.toLowerCase())));
  const [selected, setSelected] = useState<string>();
  const thread = shown.find((item) => item.id === selected) ?? shown[0];
  return <ToolPage title="Topic threads" icon={Waypoints} wide
    description={`${threads.filter((item) => item.steps.length > 1).length} topics moved through more than one stage`}
    actions={<input aria-label="Search topics" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search topics"
      className="h-8 w-56 rounded-md border border-input bg-background px-2.5 text-sm" />}>
    {!flow.ready && <p className="text-sm text-muted-foreground">Loading the flow…</p>}
    {flow.ready && !shown.length && <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
      {query ? 'No topic matches.' : 'Topics appear here once something moves from one stage to the next: flag a story, decide on research, make a decision.'}
    </div>}
    {thread && <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <aside className="space-y-2">
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">{shown.map((item) => <li key={item.id}>
          <button type="button" onClick={() => setSelected(item.id)} aria-current={item.id === thread.id}
            className={cn('w-full px-3 py-2 text-left hover:bg-muted/40', item.id === thread.id && 'bg-muted')}>
            <span className="block truncate text-sm font-medium">{item.title}</span>
            <span className="block text-xxs text-muted-foreground">{item.stages.length} stages · {item.steps.length} steps{item.open ? ` · ${item.open} open` : ''} · {day(item.lastAt)}</span>
          </button></li>)}</ul>
        <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />Show single-step topics</label>
      </aside>
      <ThreadDetail thread={thread} navigateView={navigateView} />
    </div>}
  </ToolPage>;
}

function ThreadDetail({ thread, navigateView }: { thread: Thread; navigateView: (view: string) => void }) {
  return <section aria-label={thread.title} className="space-y-4 rounded-lg border border-border bg-card p-4">
    <div>
      <h2 className="text-base font-semibold">{thread.title}</h2>
      <p className="text-xs text-muted-foreground">{day(thread.startedAt)} – {day(thread.lastAt)}</p>
    </div>
    <ol aria-label="Stages reached" className="flex flex-wrap gap-1">{STAGES.filter((stage) => stage !== 'Maintenance').map((stage) =>
      <li key={stage} className={cn('rounded-full border px-2 py-0.5 text-xxs', thread.stages.includes(stage) ? 'border-primary/60 bg-primary/10 text-foreground' : 'border-border text-muted-foreground/60')}>{stage}</li>)}</ol>
    <ol className="relative space-y-3 border-l border-border pl-5">{thread.steps.map((step) => <li key={step.id} className="relative">
      <GitCommitVertical className="absolute -left-[1.85rem] top-0.5 size-4 bg-card text-muted-foreground" aria-hidden="true" />
      <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><span>{step.from}</span><ArrowRight className="size-3" aria-hidden="true" /><span>{step.to}</span><span>· {day(step.createdAt)}</span><span>· {step.origin}</span></p>
      <p className="text-sm font-medium">{step.url ? <a href={step.url} target="_blank" rel="noreferrer" className="hover:underline">{step.title}</a> : step.title}</p>
      <p className="text-xs"><span className={STATUS_CLASS[step.status]}>{STATUS_LABEL[step.status]}</span>{step.outcome && <span className="text-muted-foreground"> · {step.outcome}</span>}</p>
      {step.note && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">{step.note}</p>}
      <div className="mt-1 flex gap-2">
        {(step.status === 'waiting' || step.status === 'taken') && <Button size="sm" variant="outline" className="h-7" onClick={() => navigateView(takeRoute(step))}>Continue in {step.to}</Button>}
        {step.status !== 'waiting' && step.status !== 'taken' && <Button size="sm" variant="ghost" className="h-7" onClick={() => navigateView(STAGE_ENTRY[step.to])}>Open {step.to}</Button>}
      </div>
    </li>)}</ol>
  </section>;
}
