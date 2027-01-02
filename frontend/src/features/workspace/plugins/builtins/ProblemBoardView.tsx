// Problem-Solving: every problem at once. Open ones with how long they have been open and how many
// hypotheses are ruled out; resolved ones searchable by symptom, environment, fix and root cause.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { KanbanSquare, Loader2, Plus, RefreshCw } from 'lucide-react';
import { Button, cn } from '@/ui';
import { ToolEmpty, ToolPage } from '../../workspaceTools/ToolPage';
import { SearchInput } from '../../viewkit';
import { FilterTabs } from '../../workspaceTools/ToolPage';
import { useLifeCollection } from '../../useLifeCollection';
import { hypothesisLog, type ProblemStepLike } from '../../batchThreeInsights';
import { formatMinutes, metaFromRecord, metaId, problemType, stuckState, type ProblemMeta } from '../../problemSupport';
import { listIntakeModesPage } from './noesisIntakeApi';
import { useIntakeNamespace } from './useExplorationHistory';

interface Session { session_id: string; status: string; created_at_ms?: number; updated_at_ms?: number; inputs: { symptom?: string; environment?: string }; data: { problem_trail?: ProblemStepLike[] } }
const PAGE = 100;
const MAX_CURSOR_PAGES = 1000;

function isAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'AbortError';
}

function mergeBySessionId(existing: Session[], incoming: Session[]): Session[] {
  const byId = new Map<string, Session>();
  for (const item of existing) byId.set(item.session_id, item);
  for (const item of incoming) byId.set(item.session_id, item);
  return Array.from(byId.values());
}

function sortSessionsDesc(items: Session[]): Session[] {
  return items.sort((a, b) => (b.updated_at_ms ?? b.created_at_ms ?? 0) - (a.updated_at_ms ?? a.created_at_ms ?? 0));
}

export function ProblemBoardView() {
  const { namespace, enclave, ready } = useIntakeNamespace();
  const activeEnclave = enclave ?? namespace;
  const [sessions, setSessions] = useState<Session[]>();
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [accessDegraded, setAccessDegraded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Open');
  const [metaData] = useLifeCollection('problem-meta');
  const sequenceRef = useRef(0);
  const seenCursorsRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!ready) return;
    const sequence = ++sequenceRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    seenCursorsRef.current = new Set();
    setError('');
    setNextCursor(null);
    setLoadingMore(false);
    setAccessDegraded(false);
    setSessions(undefined);

    void listIntakeModesPage<Session>({
      enclave: activeEnclave,
      mode: 'Problem-Solving',
      limit: PAGE,
      signal: controller.signal,
    }).then((page) => {
      if (sequence !== sequenceRef.current || controller.signal.aborted) return;
      setSessions(sortSessionsDesc(mergeBySessionId([], page.sessions)));
      setAccessDegraded(page.accessDegraded);
      setNextCursor(page.nextCursor);
    }).catch((cause) => {
      if (sequence !== sequenceRef.current || controller.signal.aborted || isAbortError(cause)) return;
      setError(cause instanceof Error ? cause.message : String(cause));
      setSessions([]);
      setNextCursor(null);
    });

    return () => {
      controller.abort();
      sequenceRef.current += 1;
    };
  }, [activeEnclave, ready, refresh]);

  const loadMore = useCallback(async () => {
    if (!ready || !nextCursor || loadingMore) return;
    const cursor = nextCursor;
    if (seenCursorsRef.current.has(cursor) || seenCursorsRef.current.size >= MAX_CURSOR_PAGES) {
      setNextCursor(null);
      setError('Pagination cursor repeated; stopped loading more problems.');
      return;
    }
    const sequence = sequenceRef.current;
    seenCursorsRef.current.add(cursor);
    setLoadingMore(true);
    setError('');
    try {
      const page = await listIntakeModesPage<Session>({
        enclave: activeEnclave,
        mode: 'Problem-Solving',
        limit: PAGE,
        cursor,
        signal: abortRef.current?.signal,
      });
      if (sequence !== sequenceRef.current) return;
      setSessions((current) => sortSessionsDesc(mergeBySessionId(current ?? [], page.sessions)));
      setAccessDegraded((current) => current || page.accessDegraded);
      if (page.nextCursor && (seenCursorsRef.current.has(page.nextCursor) || seenCursorsRef.current.size >= MAX_CURSOR_PAGES)) {
        setNextCursor(null);
        setError('Pagination cursor repeated; stopped loading more problems.');
      } else {
        setNextCursor(page.nextCursor);
      }
    } catch (cause) {
      seenCursorsRef.current.delete(cursor);
      if (sequence !== sequenceRef.current || isAbortError(cause)) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (sequence === sequenceRef.current) setLoadingMore(false);
    }
  }, [activeEnclave, ready, nextCursor, loadingMore]);

  const metaOf = (session: Session): ProblemMeta | undefined => { const record = metaData.records.find((item) => item.id === metaId(session.session_id)); return record ? metaFromRecord(record) : undefined; };
  const rows = (sessions ?? []).map((session) => {
    const meta = metaOf(session);
    const log = hypothesisLog(session.data.problem_trail ?? []);
    const startedAt = meta?.startedAt || (session.created_at_ms ? new Date(session.created_at_ms).toISOString() : '');
    const stuck = stuckState(log, { startedAt, budgetMinutes: meta?.budgetMinutes ?? 0 });
    const fix = log.find((item) => item.result === 'worked')?.summary;
    const text = [session.inputs.symptom, session.inputs.environment, meta?.restated, meta?.rootCause, meta?.rootWhy, fix, ...log.map((item) => item.summary)].join(' ').toLowerCase();
    return { session, meta, log, stuck, fix, text, open: session.status !== 'completed' };
  });
  const counts = { Open: rows.filter((row) => row.open).length, Stuck: rows.filter((row) => row.open && row.stuck.stuck).length, Resolved: rows.filter((row) => !row.open).length, All: rows.length };
  const shown = rows.filter((row) => (filter === 'All' || (filter === 'Open' ? row.open : filter === 'Stuck' ? row.open && row.stuck.stuck : !row.open))
    && query.trim().toLowerCase().split(/\s+/).every((word) => row.text.includes(word)));

  return <ToolPage title="Problems" icon={KanbanSquare} wide description={`${counts.Open} open · ${counts.Resolved} resolved · enclave ${activeEnclave}`}
    actions={<><Button size="sm" asChild><Link to="/app/noesis-problem?new=1"><Plus />New problem</Link></Button>
      <Button size="sm" variant="ghost" aria-label="Reload" onClick={() => setRefresh((value) => value + 1)}><RefreshCw /></Button></>}
    toolbar={<><FilterTabs label="Problem filter" value={filter} onChange={setFilter} options={(['Open', 'Stuck', 'Resolved', 'All'] as const).map((value) => ({ value, label: value, count: counts[value] }))} />
      <SearchInput className="ml-auto" value={query} onChange={setQuery} label="Search problems" /></>}>
    {error && <p role="alert" className="text-sm text-destructive">Noesis: {error}</p>}
    {accessDegraded && <p role="status" className="text-xs text-muted-foreground">Some linked records in enclave {activeEnclave} are redacted due to scope restrictions.</p>}
    {!sessions ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading problems…</p>
      : !shown.length ? <ToolEmpty icon={KanbanSquare} title={rows.length ? 'Nothing matches' : 'No problems yet'}>{rows.length ? 'Try another filter or fewer words.' : 'Start one in Solve a problem; every problem you work on shows up here.'}</ToolEmpty>
        : <ul className="grid gap-2 md:grid-cols-2">{shown.map(({ session, meta, log, stuck, fix, open }) => {
          const ruledOut = log.filter((item) => item.result === 'failed').length;
          const age = Math.max(0, Math.round((Date.now() - (session.created_at_ms ?? Date.now())) / 60_000));
          return <li key={session.session_id}><Link to={`/app/noesis-problem?session=${encodeURIComponent(session.session_id)}`} className={cn('block space-y-1 rounded-lg border bg-card p-3 text-sm hover:bg-muted/40', open && stuck.stuck ? 'border-warning/50' : 'border-border')}>
            <div className="flex items-start gap-2"><p className="min-w-0 flex-1 font-medium">{(session.inputs.symptom ?? 'Problem').split('\n')[0].slice(0, 140)}</p>
              <span className={cn('shrink-0 text-xs', !open ? 'text-success' : session.status === 'paused' ? 'text-muted-foreground' : stuck.stuck ? 'text-warning' : 'text-info')}>{!open ? 'Resolved' : session.status === 'paused' ? 'Parked' : stuck.stuck ? 'Stuck' : 'Open'}</span></div>
            <p className="text-xs text-muted-foreground">{problemType(meta?.type).label} · {open ? `open ${formatMinutes(age)}` : `resolved${meta?.resolvedAt ? ` ${meta.resolvedAt.slice(0, 10)}` : ''}`} · {log.length} hypotheses, {ruledOut} ruled out
              {open && meta?.budgetMinutes ? ` · ${formatMinutes(stuck.elapsedMinutes)} of ${formatMinutes(meta.budgetMinutes)}` : ''}</p>
            {session.inputs.environment && <p className="line-clamp-1 text-xs text-muted-foreground">{session.inputs.environment}</p>}
            {fix && <p className="text-xs"><span className="text-muted-foreground">Fix: </span>{fix.slice(0, 160)}</p>}
            {meta?.rootCause && <p className="text-xs"><span className="text-muted-foreground">Root cause: </span>{meta.rootCause}{meta.recurring === 'yes' ? ' · likely to recur' : ''}</p>}
            {meta?.parked && open && <p className="text-xs"><span className="text-muted-foreground">Stopped at: </span>{meta.parked.slice(0, 160)}</p>}
          </Link></li>;
        })}</ul>}
    {nextCursor && <div className="pt-2">
      <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
        {loadingMore ? 'Loading more…' : 'Load more'}
      </Button>
    </div>}
  </ToolPage>;
}
