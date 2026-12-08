import { useLifeCollections } from '../useLifeCollection';
import { useMemo } from 'react';
import { useNewsletterStore } from './useNewsletterStore';
import { collectSignals, type Signal, type Story } from './model';
import { decodeEntities, originOf, type DedupedStory } from './dedupe';
import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/ui';
import { ago } from './triage';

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
const SOURCE_TONE: Record<Signal['source'], string> = { Feeds: 'bg-info/15 text-info', Newsletters: 'bg-primary/15 text-primary', 'Page change': 'bg-warning/15 text-warning' };
const OPEN_LABEL: Record<Signal['source'], string> = { Feeds: 'Open in Feeds', Newsletters: 'Open newsletter', 'Page change': 'Open watched page' };
/** A grouped story: source chips, title, the first excerpt and links to the article and its sources. */
export function StoryContent({ story, navigateView, actions }: { story: Story; navigateView: (id: string) => void; actions?: ReactNode }) {
  const first = story.signals[0];
  const sources = [...new Set(story.signals.map(signal => signal.source))];
  const latest = story.signals.map(signal => signal.date).sort().pop() ?? '';
  // Collapsed cross-feed duplicates: the primary card shows "+N sources" and lists the other coverage.
  const deduped = 'coverage' in story ? story as DedupedStory : undefined;
  const extra = deduped?.extraSources ?? [];
  return <div className="min-w-0 flex-1 space-y-1.5">
    <div className="flex items-center gap-1.5 text-xxs text-muted-foreground">
      {sources.map(source => <span key={source} className={cn('rounded px-1.5 py-0.5 font-medium', SOURCE_TONE[source])}>{source}</span>)}
      {extra.length > 0 ? <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground" title={`Also covered by ${extra.join(', ')}`}>+{extra.length} {extra.length === 1 ? 'source' : 'sources'}</span>
        : story.signals.length > 1 && <span>{story.signals.length} items</span>}
      {first.origin && <span>{first.origin}</span>}
      {latest && <span className="ml-auto">{ago(latest)}</span>}
    </div>
    <div className="flex items-start gap-3">
      <h2 className="min-w-0 flex-1 text-sm font-medium leading-snug">{first.url ? <a className="hover:underline" href={first.url} target="_blank" rel="noreferrer">{decodeEntities(story.title)}</a> : decodeEntities(story.title)}</h2>
      {actions}
    </div>
    {first.body && <p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{decodeEntities(first.body)}</p>}
    {deduped && deduped.coverage.length > 0 && <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">Also covered by {extra.join(', ')}</summary>
      <ul className="mt-1 space-y-0.5 border-l border-border pl-2">{deduped.coverage.map(signal => <li key={signal.id}>
        <span className="text-muted-foreground">{originOf(signal)}: </span>{signal.url ? <a className="hover:underline" href={signal.url} target="_blank" rel="noreferrer">{decodeEntities(signal.title)}</a> : decodeEntities(signal.title)}
        {signal.date && <span className="text-muted-foreground"> · {ago(signal.date)}</span>}</li>)}</ul>
    </details>}
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {first.url && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={first.url} target="_blank" rel="noreferrer">Open article<ExternalLink className="size-3" aria-hidden="true" /></a>}
      {[...new Set(story.signals.map(signal => signal.route))].map(route => <button key={route} type="button" className="text-muted-foreground hover:text-foreground" onClick={() => navigateView(route)}>{OPEN_LABEL[story.signals.find(signal => signal.route === route)?.source ?? 'Feeds']}</button>)}
    </div>
  </div>;
}
