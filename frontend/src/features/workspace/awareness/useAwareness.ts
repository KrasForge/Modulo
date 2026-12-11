// Awareness data hooks: current signals and the full history (kept apart from the views for React fast refresh).
import { useLifeCollections } from '../useLifeCollection';
import { useMemo } from 'react';
import { useNewsletterStore } from './useNewsletterStore';
import { collectSignals } from './model';

const SOURCES = ['feeds-reading-inbox', 'bookmark-read-later', 'watched-pages'];

export function useAwarenessSignals() {
  const sources = useLifeCollections(SOURCES);
  const newsletters = useNewsletterStore();
  const signals = useMemo(() => collectSignals(sources['feeds-reading-inbox']?.records ?? [], [...(sources['watched-pages']?.records ?? []), ...(sources['bookmark-read-later']?.records ?? [])], newsletters.value.items), [sources, newsletters.value]);
  // Feed items the server's triage archived in the last week (podcasts, hiring and event posts, stubs).
  const autoArchived = useMemo(() => {
    const since = Date.now() - 7 * 86_400_000;
    return (sources['feeds-reading-inbox']?.records ?? []).filter((item) => item.status === 'Archived' && item.values.tier === '3' && Date.parse(item.values.triagedAt ?? '') >= since).length;
  }, [sources]);
  return { newsletters, signals, autoArchived };
}

/** Everything Modulo still keeps, archived and saved items included, for the topic watchlists. */
export function useAwarenessHistory() {
  const sources = useLifeCollections(SOURCES);
  const newsletters = useNewsletterStore();
  const history = useMemo(() => collectSignals(sources['feeds-reading-inbox']?.records ?? [],
    [...(sources['watched-pages']?.records ?? []), ...(sources['bookmark-read-later']?.records ?? [])], newsletters.value.items, true), [sources, newsletters.value]);
  return { newsletters, history };
}
