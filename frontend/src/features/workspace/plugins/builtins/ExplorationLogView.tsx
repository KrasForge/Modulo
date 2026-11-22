// Exploration log: every past session as a card (question, time, pages, branches, what came of it), with
// its trail as a tree and the way back into Explore.
import { useMemo, useState } from 'react';
import { BookOpenText, Compass, ExternalLink, RefreshCw } from 'lucide-react';
import { Button, cn } from '@/ui';
import type { WorkspaceViewProps } from '../types';
import { ToolPage } from '../../workspaceTools/ToolPage';
import { exploreRoute } from '../../explore';
import { OUTCOME_LABEL, summarise, trailTree, treeOrder, type ExplorationSession, type Outcome } from './explorationTrail';
import { useDeadEnds, useExplorationSessions, useIntakeNamespace, usePageOutcomes } from './useExplorationHistory';

const when = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const OUTCOME_CLASS: Partial<Record<Outcome, string>> = { research: 'text-primary', decision: 'text-info', bookmarked: 'text-success', 'dead-end': 'text-destructive' };

export function ExplorationLogView({ navigateView }: WorkspaceViewProps) {
  const { namespace, ready, lastSessionId } = useIntakeNamespace();
  const { sessions, error, reload } = useExplorationSessions(namespace, ready);
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get('session'));
  const [query, setQuery] = useState('');
  const shown = useMemo(() => (sessions ?? []).filter((session) => !query || (session.inputs.intent ?? '').toLowerCase().includes(query.toLowerCase())
    || (session.data.trail ?? []).some((visit) => visit.title.toLowerCase().includes(query.toLowerCase()))), [sessions, query]);
  const totals = useMemo(() => {
    const all = sessions ?? [];
    return { sessions: all.length, pages: all.reduce((sum, session) => sum + (session.data.trail?.length ?? 0), 0), minutes: all.filter((session) => session.status === 'completed').reduce((sum, session) => sum + session.duration_minutes, 0) };
  }, [sessions]);
  return <ToolPage title="Exploration log" icon={BookOpenText}
    description={sessions ? `${totals.sessions} explorations · ${totals.pages} pages · ${Math.round(totals.minutes / 60)} h time-boxed` : 'Loading…'}
    actions={<div className="flex items-center gap-2">
      <input aria-label="Search the log" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search questions and pages"
        className="h-8 w-56 rounded-md border border-input bg-background px-2.5 text-sm" />
      <Button size="icon-sm" variant="ghost" aria-label="Reload" onClick={reload}><RefreshCw /></Button>
    </div>}>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {sessions && !shown.length && <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
      {query ? 'No exploration matches.' : <>No explorations yet. <button type="button" className="text-primary hover:underline" onClick={() => navigateView('information-intake')}>Start one</button>.</>}
    </div>}
    <ul className="space-y-2">{shown.map((session) => <SessionCard key={session.session_id} session={session} current={session.session_id === lastSessionId}
      open={open === session.session_id} onToggle={() => setOpen(open === session.session_id ? null : session.session_id)} navigateView={navigateView} />)}</ul>
  </ToolPage>;
}

function SessionCard({ session, open, current, onToggle, navigateView }: { session: ExplorationSession; open: boolean; current: boolean; onToggle: () => void; navigateView: (view: string) => void }) {
  const summary = summarise(session);
  const outcomeOf = usePageOutcomes();
  const { marks } = useDeadEnds();
  const tree = useMemo(() => treeOrder(trailTree(session.data.trail ?? [], session.data.suggestion_actions)), [session]);
  const outcomes = useMemo(() => {
    const counts = new Map<Outcome, number>();
    for (const node of tree) {
      const outcome = marks.has(`${session.session_id}|${node.key}`) ? 'dead-end' : outcomeOf(node.visit.url);
      if (outcome) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    }
    return counts;
  }, [tree, outcomeOf, marks, session.session_id]);
  const live = session.status === 'active' || session.status === 'paused';
  return <li className={cn('rounded-lg border bg-card', open ? 'border-primary/50' : 'border-border')}>
    <button type="button" className="flex w-full flex-wrap items-start gap-x-4 gap-y-1 p-3 text-left" aria-expanded={open} onClick={onToggle}>
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{summary.question}</p>
        <p className="text-xs text-muted-foreground">{when(summary.startedAt)} · {summary.minutes} min box · {summary.pages} pages{summary.branches ? ` · ${summary.branches} branch points` : ''}{summary.saved ? ` · ${summary.saved} saved` : ''}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[...outcomes].map(([outcome, count]) => <span key={outcome} className={cn('rounded-full bg-muted px-2 py-0.5', OUTCOME_CLASS[outcome])}>{count} {OUTCOME_LABEL[outcome].toLowerCase()}</span>)}
        <span className={cn('rounded-full px-2 py-0.5', live ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>{live ? (session.status === 'active' ? 'Running' : 'Paused') : session.status === 'completed' ? 'Done' : session.status}</span>
      </div>
    </button>
    {open && <div className="space-y-3 border-t border-border p-3">
      {summary.escalation && <p className="text-sm"><span className="text-muted-foreground">Ended early: </span>{summary.escalation}</p>}
      {tree.length ? <ol className="space-y-1">{tree.map((node) => {
        const outcome = marks.has(`${session.session_id}|${node.key}`) ? 'dead-end' : outcomeOf(node.visit.url);
        return <li key={node.key} className="flex items-start gap-2 text-sm" style={{ paddingLeft: `${Math.min(node.depth, 8) * 1.1}rem` }}>
          <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground', node.edge === 'suggested' && 'bg-info', outcome === 'dead-end' && 'bg-destructive')} />
          <div className="min-w-0 flex-1">
            <a href={node.visit.url} target="_blank" rel="noreferrer" className="hover:underline">{node.visit.title || node.visit.url}</a>
            {node.edge === 'suggested' && <span className="ml-1 text-xxs text-info">via suggestion</span>}
            {outcome && <span className={cn('ml-1 text-xxs', OUTCOME_CLASS[outcome])}>{OUTCOME_LABEL[outcome]}</span>}
            {node.visit.note && <p className="text-xs text-muted-foreground">{node.visit.note}</p>}
          </div>
          <a href={node.visit.url} target="_blank" rel="noreferrer" aria-label={`Open ${node.visit.title}`} className="text-muted-foreground hover:text-foreground"><ExternalLink className="size-3.5" /></a>
        </li>;
      })}</ol> : <p className="text-sm text-muted-foreground">No pages visited. Ending without a discovery is fine.</p>}
      <div className="flex flex-wrap gap-2">
        {live && <Button size="sm" onClick={() => navigateView(`information-intake?session=${encodeURIComponent(session.session_id)}`)}><Compass />{current ? 'Back to the session' : 'Open session'}</Button>}
        <Button size="sm" variant="outline" onClick={() => navigateView(exploreRoute(summary.question))}><Compass />Explore this again</Button>
        <Button size="sm" variant="ghost" onClick={() => navigateView('exploration-map')}>See on the trail map</Button>
      </div>
    </div>}
  </li>;
}
