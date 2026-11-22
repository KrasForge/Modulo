// Awareness for academics: new papers citing sources you mark "Watch citations" arrive in Feeds (and so in
// the Daily Briefing), checked at most once a day per source.
import { useEffect, useRef } from 'react';
import { scholarServer } from '@/platform';
import { useOptionalPlugins } from './plugins/PluginProvider';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { normalizeDoi } from './scholarly';

const DAY = 86_400_000;
export function CitationWatch() {
  const plugins = useOptionalPlugins();
  if (!plugins?.isEnabled('evidence-library') || !plugins.isEnabled('feeds-reading-inbox')) return null;
  return <Watch />;
}

function Watch() {
  const [sources, persistSources] = useLifeCollection('evidence-library');
  const [feeds, persistFeeds] = useLifeCollection('feeds-reading-inbox');
  const running = useRef(false);
  const due = sources.records.filter((source) => source.values.watchCitations === 'Yes' && (source.values.doi || source.values.openalexId)
    && (!source.values.citationsCheckedAt || Date.now() - Date.parse(source.values.citationsCheckedAt) > DAY)).slice(0, 10);
  const key = due.map((source) => source.id).join('|');
  useEffect(() => {
    if (!due.length || running.current) return;
    running.current = true;
    void (async () => {
      const known = new Set(feeds.records.map((item) => item.values.externalId).filter(Boolean));
      const items: LifeRecord[] = []; const checked = new Map<string, string>();
      for (const source of due) {
        const since = (source.values.citationsCheckedAt ?? new Date(Date.now() - 30 * DAY).toISOString()).slice(0, 10);
        try {
          const page = await scholarServer.citing(normalizeDoi(source.values.doi ?? '') || source.values.openalexId, 1, since);
          for (const work of page.works) {
            const externalId = `openalex:cites:${source.id}:${work.openalexId || work.doi}`;
            if (known.has(externalId)) continue;
            known.add(externalId);
            items.push({ id: newLifeId('record'), title: work.title.slice(0, 1000), status: 'Unread', category: 'Article', recurrence: 'Once', favorite: false, tags: ['citation'], checklist: [], log: [],
              values: { url: work.url, feedUrl: `https://openalex.org/${source.values.openalexId || 'works'}?cites=${encodeURIComponent(source.title.slice(0, 80))}`, source: `Cites: ${source.title.slice(0, 80)}`,
                author: work.authors.slice(0, 3).join(', '), publishedAt: work.year ? String(work.year) : '', summary: `Cites “${source.title}”.${work.abstract ? `\n\n${work.abstract.slice(0, 800)}` : ''}`, externalId } });
          }
          checked.set(source.id, new Date().toISOString());
        } catch { /* try again on the next load */ }
      }
      if (items.length) persistFeeds((current) => ({ ...current, records: [...items, ...current.records] }));
      if (checked.size) persistSources((current) => ({ ...current, records: current.records.map((source) => checked.has(source.id) ? { ...source, values: { ...source.values, citationsCheckedAt: checked.get(source.id)! } } : source) }));
    })().finally(() => { running.current = false; });
    // Run when the set of due sources changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
