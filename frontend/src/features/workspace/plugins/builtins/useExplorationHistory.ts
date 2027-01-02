// Shared data for the Exploration views: past sessions from Noesis, dead-end marks, and what became of
// each page elsewhere in Modulo (bookmarked, escalated to research, sent to a decision).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePluginState } from '../usePluginState';
import { useLifeCollection } from '../../useLifeCollection';
import { newLifeId } from '../../lifeStore';
import { useHandoffs } from '../../useHandoffs';
import { DEFAULT_INTAKE_ENCLAVE, listIntakeModesPage, resolveIntakeEnclave } from './noesisIntakeApi';
import { canonicalPageUrl, type ExplorationSession, type Outcome } from './explorationTrail';

type Preferences = { namespace: string; enclave?: string; lastSessionId?: string };
const MARKS_ID = 'exploration-marks';
const PAGE = 100;
const MAX_CURSOR_PAGES = 1000;

function isAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'AbortError';
}

function mergeBySessionId<T extends { session_id: string }>(existing: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of existing) byId.set(item.session_id, item);
  for (const item of incoming) byId.set(item.session_id, item);
  return Array.from(byId.values());
}

function sortByCreatedDesc(items: ExplorationSession[]): ExplorationSession[] {
  return items.sort((a, b) => (b.created_at_ms ?? 0) - (a.created_at_ms ?? 0));
}

export function useIntakeNamespace() {
  const preferences = usePluginState<Preferences>('information-intake', 'preferences', { namespace: DEFAULT_INTAKE_ENCLAVE }, 'modulo.intake.preferences');
  const explicitEnclave = preferences.value.enclave?.trim().toLowerCase();
  const enclave = explicitEnclave || resolveIntakeEnclave(preferences.value.namespace);
  return {
    namespace: preferences.value.namespace,
    enclave,
    ready: preferences.ready,
    lastSessionId: preferences.value.lastSessionId,
  };
}

/** Enclave-scoped Exploration sessions from list_intake_modes using cursor pagination, newest first. */
export function useExplorationSessions(enclave: string, ready: boolean) {
  const [sessions, setSessions] = useState<ExplorationSession[]>();
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [accessDegraded, setAccessDegraded] = useState(false);
  const [refresh, setRefresh] = useState(0);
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

    void listIntakeModesPage<ExplorationSession>({
      enclave,
      mode: 'Exploration',
      limit: PAGE,
      signal: controller.signal,
    }).then((page) => {
      if (sequence !== sequenceRef.current || controller.signal.aborted) return;
      setSessions(sortByCreatedDesc(mergeBySessionId([], page.sessions)));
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
  }, [enclave, ready, refresh]);

  const loadMore = useCallback(async () => {
    if (!ready || !nextCursor || loadingMore) return;
    const cursor = nextCursor;
    if (seenCursorsRef.current.has(cursor) || seenCursorsRef.current.size >= MAX_CURSOR_PAGES) {
      setNextCursor(null);
      setError('Pagination cursor repeated; stopped loading more sessions.');
      return;
    }
    const sequence = sequenceRef.current;
    seenCursorsRef.current.add(cursor);
    setLoadingMore(true);
    setError('');
    try {
      const page = await listIntakeModesPage<ExplorationSession>({
        enclave,
        mode: 'Exploration',
        limit: PAGE,
        cursor,
        signal: abortRef.current?.signal,
      });
      if (sequence !== sequenceRef.current) return;
      setSessions((current) => sortByCreatedDesc(mergeBySessionId(current ?? [], page.sessions)));
      setAccessDegraded((current) => current || page.accessDegraded);
      if (page.nextCursor && (seenCursorsRef.current.has(page.nextCursor) || seenCursorsRef.current.size >= MAX_CURSOR_PAGES)) {
        setNextCursor(null);
        setError('Pagination cursor repeated; stopped loading more sessions.');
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
  }, [enclave, ready, nextCursor, loadingMore]);

  return {
    sessions,
    error,
    reload: useCallback(() => setRefresh((value) => value + 1), []),
    hasMore: nextCursor !== null,
    nextCursor,
    loadingMore,
    loadMore,
    accessDegraded,
  };
}

/** Pages you marked as dead ends, per session. */
export function useDeadEnds() {
  const [data, persist] = useLifeCollection(MARKS_ID);
  const marks = useMemo(() => new Set(data.records.map((record) => `${record.values.sessionId}|${record.values.visitKey}`)), [data.records]);
  const toggle = (sessionId: string, visitKey: string, title: string) => persist((current) => {
    const existing = current.records.find((record) => record.values.sessionId === sessionId && record.values.visitKey === visitKey);
    if (existing) return { ...current, records: current.records.filter((record) => record !== existing) };
    return { ...current, records: [{ id: newLifeId('record'), title: title.slice(0, 200), status: 'Dead end', category: 'Exploration', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
      values: { sessionId, visitKey, markedAt: new Date().toISOString() } }, ...current.records] };
  });
  return { marks, toggle };
}

/** What became of a page elsewhere: research beats decision beats bookmark. */
export function usePageOutcomes() {
  const [bookmarks] = useLifeCollection('bookmark-read-later');
  const [sources] = useLifeCollection('evidence-library');
  const [projects] = useLifeCollection('research-projects');
  const { handoffs } = useHandoffs();
  return useMemo(() => {
    const result = new Map<string, Outcome>();
    const set = (url: string | undefined, outcome: Outcome) => {
      if (!url) return;
      const key = canonicalPageUrl(url); const order: Outcome[] = ['research', 'decision', 'bookmarked'];
      const current = result.get(key);
      if (!current || order.indexOf(outcome) < order.indexOf(current)) result.set(key, outcome);
    };
    for (const record of bookmarks.records) set(record.values.url, 'bookmarked');
    for (const record of sources.records) if (record.values.researchProjectId) set(record.values.url, 'research');
    for (const record of projects.records) set(record.values.candidateUrl, 'research');
    for (const handoff of handoffs) {
      if (handoff.status === 'dropped') continue;
      if (handoff.to === 'Deep Research') set(handoff.url, 'research');
      if (handoff.to === 'Decision Support') set(handoff.url, 'decision');
    }
    return (url: string) => result.get(canonicalPageUrl(url));
  }, [bookmarks.records, sources.records, projects.records, handoffs]);
}
