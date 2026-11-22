// Shared data for the Exploration views: past sessions from Noesis, dead-end marks, and what became of
// each page elsewhere in Modulo (bookmarked, escalated to research, sent to a decision).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePluginState } from '../usePluginState';
import { useLifeCollection } from '../../useLifeCollection';
import { newLifeId } from '../../lifeStore';
import { useHandoffs } from '../../useHandoffs';
import { intakeCall } from './noesisIntakeApi';
import { canonicalPageUrl, type ExplorationSession, type Outcome } from './explorationTrail';

type Preferences = { namespace: string; lastSessionId?: string };
const MARKS_ID = 'exploration-marks';
const PAGE = 100;
const MAX_PAGES = 5;

export function useIntakeNamespace() {
  const preferences = usePluginState<Preferences>('information-intake', 'preferences', { namespace: 'research' }, 'modulo.intake.preferences');
  return { namespace: preferences.value.namespace, ready: preferences.ready, lastSessionId: preferences.value.lastSessionId };
}

/** All Exploration sessions in the namespace, newest first (up to 500). */
export function useExplorationSessions(namespace: string, ready: boolean) {
  const [sessions, setSessions] = useState<ExplorationSession[]>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!ready) return;
    let active = true; setError('');
    void (async () => {
      const all: ExplorationSession[] = [];
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result = await intakeCall<{ sessions: ExplorationSession[] }>('list_intake_modes', { namespace, mode: 'Exploration', limit: PAGE, offset: page * PAGE });
        const batch = Array.isArray(result.sessions) ? result.sessions : [];
        all.push(...batch);
        if (batch.length < PAGE) break;
      }
      if (active) setSessions(all.sort((a, b) => (b.created_at_ms ?? 0) - (a.created_at_ms ?? 0)));
    })().catch((cause) => { if (active) { setError(cause instanceof Error ? cause.message : String(cause)); setSessions([]); } });
    return () => { active = false; };
  }, [namespace, ready, refresh]);
  return { sessions, error, reload: useCallback(() => setRefresh((value) => value + 1), []) };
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
