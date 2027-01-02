// Exploration history: every past session, as a list (what happened in one session) or as a map (what
// connects them). Search, period and outcome filters apply to both; the URL holds the view and session.
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Compass, ExternalLink, History, List, Map as MapIcon, RefreshCw } from 'lucide-react';
import { Button, cn } from '@/ui';
import type { WorkspaceViewProps } from '../types';
import { ToolPage } from '../../workspaceTools/ToolPage';
import { FilterChips, SearchInput } from '../../viewkit';
import { exploreRoute } from '../../explore';
import { filterSessions, OUTCOME_LABEL, pageOutcome, summarise, trailMap, trailTree, treeOrder, type ExplorationSession, type Outcome } from './explorationTrail';
import { OUTCOME_COLOR } from './explorationOutcome';
import { useDeadEnds, useExplorationSessions, useIntakeNamespace, usePageOutcomes } from './useExplorationHistory';

// The graph layout library loads with the map.
const ExplorationMap = lazy(() => import('./ExplorationMap').then((module) => ({ default: module.ExplorationMap })));

const PERIODS = [{ value: 'all', label: 'All time', days: 0 }, { value: '90', label: '90 days', days: 90 }, { value: '30', label: '30 days', days: 30 }] as const;
type Period = (typeof PERIODS)[number]['value'];
const OUTCOMES = Object.keys(OUTCOME_LABEL) as Outcome[];
const NOTHING_HIDDEN: ReadonlySet<Outcome> = new Set();
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const when = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function ExplorationHistoryView({ navigateView }: WorkspaceViewProps) {
  const { namespace, enclave, ready, lastSessionId } = useIntakeNamespace();
  const activeEnclave = enclave ?? namespace;
  const { sessions, error, reload, hasMore = false, loadingMore = false, loadMore, accessDegraded = false } = useExplorationSessions(activeEnclave, ready);
  const outcomeOf = usePageOutcomes();
  const { marks } = useDeadEnds();
  const [params, setParams] = useSearchParams();
  const asMap = params.get('view') === 'map';
  const openId = params.get('session');
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const [period, setPeriod] = useState<Period>('all');
  const [hidden, setHidden] = useState<ReadonlySet<Outcome>>(NOTHING_HIDDEN);

  const show = (view: 'list' | 'map', session?: string | null, replace = false) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (view === 'map') next.set('view', 'map'); else next.delete('view');
    if (session) next.set('session', session); else next.delete('session');
    return next;
  }, { replace });

  const days = PERIODS.find((item) => item.value === period)!.days;
  const { inScope, shown } = useMemo(() => {
    const filter = { query: search, since: days ? Date.now() - days * 86_400_000 : 0 };
    const inScope = filterSessions(sessions ?? [], { ...filter, hidden: NOTHING_HIDDEN }, outcomeOf, marks);
    return { inScope, shown: hidden.size ? filterSessions(inScope, { ...filter, hidden }, outcomeOf, marks) : inScope };
  }, [sessions, search, days, hidden, outcomeOf, marks]);
  // Counts and themes ignore the outcome filter, so a hidden outcome still shows what it would bring back.
  const overview = useMemo(() => trailMap(inScope, outcomeOf, marks), [inScope, outcomeOf, marks]);
  const counts = useMemo(() => {
    const result = new Map<Outcome, number>();
    for (const node of overview.nodes) if (node.kind === 'page') result.set(node.outcome ?? 'visited', (result.get(node.outcome ?? 'visited') ?? 0) + 1);
    return result;
  }, [overview]);
  const pages = overview.nodes.filter((node) => node.kind === 'page');
  const recurring = pages.filter((node) => node.sessions.length > 1).length;
  const filtered = Boolean(query) || period !== 'all' || hidden.size > 0;
  const toggle = (outcome: Outcome) => setHidden((current) => { const next = new Set(current); if (!next.delete(outcome)) next.add(outcome); return next; });

  return <ToolPage title="History" icon={History} wide
    description={sessions ? `${plural(inScope.length, 'exploration')} · ${plural(pages.length, 'page')}${recurring ? ` · ${recurring} reached more than once` : ''}` : 'Loading your explorations…'}
    actions={<>
      <div role="group" aria-label="Show history as" className="flex rounded-md border border-border p-0.5">
        <Button size="sm" variant={asMap ? 'ghost' : 'secondary'} aria-pressed={!asMap} className="h-7" onClick={() => show('list', openId)}><List />List</Button>
        <Button size="sm" variant={asMap ? 'secondary' : 'ghost'} aria-pressed={asMap} className="h-7" onClick={() => show('map', openId)}><MapIcon />Map</Button>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Reload" onClick={reload}><RefreshCw /></Button>
    </>}
    toolbar={sessions?.length ? <>
      <SearchInput value={query} onChange={setQuery} label="Search history" placeholder="Search questions, pages and notes" />
      <FilterChips label="Period" value={period} onChange={setPeriod} options={PERIODS} />
      <div role="group" aria-label="What became of each page" className="flex flex-wrap items-center gap-1">
        {OUTCOMES.filter((outcome) => counts.get(outcome) || hidden.has(outcome)).map((outcome) => <button key={outcome} type="button" aria-pressed={!hidden.has(outcome)} onClick={() => toggle(outcome)}
          title={hidden.has(outcome) ? 'Show these pages' : 'Hide these pages'}
          className={cn('flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs hover:border-border-strong coarse:min-h-touch coarse:px-3', hidden.has(outcome) && 'line-through opacity-50')}>
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: OUTCOME_COLOR[outcome] }} />{OUTCOME_LABEL[outcome]}<span className="text-muted-foreground">{counts.get(outcome) ?? 0}</span>
        </button>)}
      </div>
    </> : undefined}>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {accessDegraded && <p role="status" className="text-xs text-muted-foreground">Some linked records in enclave {activeEnclave} are redacted due to scope restrictions.</p>}
    {overview.themes.length > 0 && <section aria-label="Recurring themes" className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="mr-1 font-semibold">Recurring themes</span>
      {overview.themes.map((theme) => <button key={theme.term} type="button" className="rounded-full border border-border px-2 py-0.5 hover:border-primary coarse:min-h-touch coarse:px-3"
        title={`Came up in ${theme.sessions} explorations. Explore it.`} onClick={() => navigateView(exploreRoute(theme.term))}>{theme.term} <span className="text-muted-foreground">{theme.sessions}</span></button>)}
    </section>}
    {sessions && !shown.length && !error ? <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
      {filtered && sessions.length > 0 ? <>
        <p>No exploration matches.</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => { setQuery(''); setPeriod('all'); setHidden(NOTHING_HIDDEN); }}>Clear filters</Button>
      </> : <>
        <p className="font-medium text-foreground">Nothing explored yet</p>
        <p className="mt-1">Each exploration adds its question and the pages you visited here.</p>
        <Button size="sm" className="mt-3" onClick={() => navigateView('information-intake')}><Compass />Start exploring</Button>
      </>}
    </div> : asMap
      ? <Suspense fallback={<p className="text-sm text-muted-foreground">Loading the map…</p>}>
        <ExplorationMap sessions={shown} hidden={hidden} outcomeOf={outcomeOf} deadEnds={marks} focusSession={openId} openSession={(id) => show('list', id)} navigateView={navigateView} />
      </Suspense>
      : <ul className="max-w-4xl space-y-2">{shown.map((session) => <SessionCard key={session.session_id} session={session} current={session.session_id === lastSessionId} hidden={hidden}
        outcomeOf={outcomeOf} deadEnds={marks} open={openId === session.session_id} onToggle={() => show('list', openId === session.session_id ? null : session.session_id, true)}
        showOnMap={() => show('map', session.session_id)} navigateView={navigateView} />)}</ul>}
    {hasMore && loadMore && <div className="pt-2">
      <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
        {loadingMore ? 'Loading more…' : 'Load more'}
      </Button>
    </div>}
  </ToolPage>;
}

function SessionCard({ session, open, current, hidden, outcomeOf, deadEnds, onToggle, showOnMap, navigateView }: {
  session: ExplorationSession; open: boolean; current: boolean; hidden: ReadonlySet<Outcome>; outcomeOf: (url: string) => Outcome | undefined; deadEnds: Set<string>;
  onToggle: () => void; showOnMap: () => void; navigateView: (view: string) => void;
}) {
  const summary = summarise(session);
  const card = useRef<HTMLLIElement>(null);
  const openedByLink = useRef(open);
  // Arriving from the map or a link: bring the session into view.
  useEffect(() => { if (openedByLink.current) card.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const tree = useMemo(() => treeOrder(trailTree(session.data.trail ?? [], session.data.suggestion_actions))
    .map((node) => ({ node, outcome: pageOutcome(session.session_id, node, outcomeOf, deadEnds) })), [session, outcomeOf, deadEnds]);
  const outcomes = OUTCOMES.filter((outcome) => outcome !== 'visited').map((outcome) => [outcome, tree.filter((item) => item.outcome === outcome).length] as const).filter(([, count]) => count);
  const live = session.status === 'active' || session.status === 'paused';
  return <li ref={card} className={cn('rounded-lg border bg-card', open ? 'border-primary/50' : 'border-border')}>
    <button type="button" className="flex w-full flex-wrap items-start gap-x-4 gap-y-1 p-3 text-left" aria-expanded={open} onClick={onToggle}>
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{summary.question}</p>
        <p className="text-xs text-muted-foreground">{when(summary.startedAt)} · {summary.minutes} min box · {plural(summary.pages, 'page')}{summary.branches ? ` · ${plural(summary.branches, 'branch point')}` : ''}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {outcomes.map(([outcome, count]) => <span key={outcome} className="flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: OUTCOME_COLOR[outcome] }} />{count} {OUTCOME_LABEL[outcome].toLowerCase()}</span>)}
        <span className={cn('rounded-full px-2 py-0.5', live ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>{live ? (session.status === 'active' ? 'Running' : 'Paused') : session.status === 'completed' ? 'Done' : session.status}</span>
      </div>
    </button>
    {open && <div className="space-y-3 border-t border-border p-3">
      {summary.escalation && <p className="text-sm"><span className="text-muted-foreground">Ended early: </span>{summary.escalation}</p>}
      {tree.length ? <ol className="space-y-1">{tree.map(({ node, outcome }) => <li key={node.key} className={cn('flex items-start gap-2 text-sm', hidden.has(outcome) && 'opacity-40')} style={{ paddingLeft: `${Math.min(node.depth, 8) * 1.1}rem` }}>
        <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: OUTCOME_COLOR[outcome] }} />
        <div className="min-w-0 flex-1">
          <a href={node.visit.url} target="_blank" rel="noreferrer" className="hover:underline">{node.visit.title || node.visit.url}</a>
          {node.edge === 'suggested' && <span className="ml-1.5 text-xxs text-info">via suggestion</span>}
          {outcome !== 'visited' && <span className="ml-1.5 text-xxs text-muted-foreground">{OUTCOME_LABEL[outcome]}</span>}
          {node.visit.note && <p className="text-xs text-muted-foreground">{node.visit.note}</p>}
        </div>
        <a href={node.visit.url} target="_blank" rel="noreferrer" aria-label={`Open ${node.visit.title}`} className="text-muted-foreground hover:text-foreground"><ExternalLink className="size-3.5" /></a>
      </li>)}</ol> : <p className="text-sm text-muted-foreground">No pages visited. Ending without a discovery is fine.</p>}
      <div className="flex flex-wrap gap-2">
        {live && <Button size="sm" onClick={() => navigateView(`information-intake?session=${encodeURIComponent(session.session_id)}`)}><Compass />{current ? 'Back to the session' : 'Open session'}</Button>}
        <Button size="sm" variant="outline" onClick={() => navigateView(exploreRoute(summary.question))}><Compass />Explore this again</Button>
        <Button size="sm" variant="ghost" onClick={showOnMap}><MapIcon />Show on the map</Button>
      </div>
    </div>}
  </li>;
}
