import { useEffect, useMemo, useState } from 'react';
import { Check, Compass, Newspaper, RotateCcw, Timer, Undo2 } from 'lucide-react';
import { Button, Label, Switch } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';
import { useAction, useToolStore } from '../workspaceTools/shared';
import { FilterTabs, ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { EMPTY_BRIEFING, EMPTY_WATCHLISTS, groupStories, matches, validateBriefing, validateWatchlists } from './model';
import { StoryContent, useAwarenessSignals } from './shared';

type Scope = 'all' | 'matches';

export default function DailyBriefingView({ navigateView }: WorkspaceViewProps) {
  const store = useToolStore('daily-briefing', EMPTY_BRIEFING, validateBriefing); const topics = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists);
  const { newsletters, signals } = useAwarenessSignals(); const action = useAction();
  const [tick, setTick] = useState(Date.now()); const [scope, setScope] = useState<Scope>('all'); const [showReviewed, setShowReviewed] = useState(false); const [limit, setLimit] = useState(20);
  const day = new Date(tick).toLocaleDateString('en-CA');
  const deadline = store.value.day === day ? store.value.deadline : 0;
  const remaining = Math.max(0, Math.ceil((deadline - tick) / 1000));
  useEffect(() => { const timer = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const grouped = useMemo(() => groupStories(signals), [signals]);
  const isMatch = (story: (typeof grouped)[number]) => story.signals.some(signal => topics.value.items.some(watch => matches(watch, signal)));
  const unreviewed = grouped.filter(story => store.value.reviewed[story.key] !== story.revision);
  const stories = grouped.filter(story => (scope === 'all' || isMatch(story)) && (showReviewed || store.value.reviewed[story.key] !== story.revision));
  const reviewedCount = Object.keys(store.value.reviewed).length;
  const toggleReviewed = (key: string, revision: string, reviewed: boolean) => void action.run(() => store.save(previous => {
    const reviewedItems = { ...previous.reviewed }; if (reviewed) delete reviewedItems[key]; else reviewedItems[key] = revision; return { ...previous, reviewed: reviewedItems };
  }));

  return <ToolPage title="Daily Briefing" icon={Newspaper}
    description={`${unreviewed.length} ${unreviewed.length === 1 ? 'story' : 'stories'} to review from feeds, newsletters and web changes`}
    notice={<>{store.notice}{topics.notice}{newsletters.notice}{action.alert}</>}
    actions={deadline > 0 && remaining > 0
      ? <span role="timer" className="flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-sm tabular-nums"><Timer className="size-3.5" aria-hidden="true" />{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>
      : <>{deadline > 0 && <span role="timer" className="text-xs text-muted-foreground">Time is up. Finish this item and stop.</span>}
        <Button size="sm" variant="outline" disabled={!store.ready || action.busy} onClick={() => void action.run(() => store.save(previous => ({ ...previous, day, deadline: Date.now() + 15 * 60 * 1000 })))}><Timer />Start 15-minute scan</Button></>}
    toolbar={<>
      <FilterTabs label="Stories" value={scope} onChange={value => { setScope(value); setLimit(20); }}
        options={[{ value: 'all', label: 'Everything', count: unreviewed.length }, { value: 'matches', label: 'Watchlist matches', count: unreviewed.filter(isMatch).length }]} />
      <div className="ml-auto flex items-center gap-2">
        <Switch id="briefing-include-reviewed" checked={showReviewed} onCheckedChange={value => { setShowReviewed(value); setLimit(20); }} />
        <Label htmlFor="briefing-include-reviewed" className="text-xs font-normal text-muted-foreground">Include reviewed</Label>
      </div>
    </>}>
    {stories.length === 0 ? (
      <ToolEmpty icon={Check} title={scope === 'matches' ? 'No watchlist matches' : 'You are caught up'}
        action={<div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" variant="outline" onClick={() => navigateView('feeds-reading-inbox')}>Feeds</Button>
          <Button size="sm" variant="outline" onClick={() => navigateView('newsletter-inbox')}>Newsletters</Button>
          <Button size="sm" variant="outline" onClick={() => navigateView('bookmark-read-later')}>Watched pages</Button>
          <Button size="sm" variant="outline" onClick={() => navigateView('topic-watchlists')}>Watchlists</Button>
        </div>}>
        New feed items, newsletter issues and changes on watched bookmarks appear here, grouped when they share a URL or title.
      </ToolEmpty>
    ) : (
      <div className="space-y-2">
        {stories.slice(0, limit).map(story => {
          const reviewed = store.value.reviewed[story.key] === story.revision;
          const watchNames = topics.value.items.filter(watch => story.signals.some(signal => matches(watch, signal))).map(watch => watch.name);
          return <article key={story.key} className={reviewed ? 'rounded-lg border border-border p-4 opacity-60' : 'rounded-lg border border-border bg-card p-4'}>
            <StoryContent story={story} navigateView={navigateView} actions={
              <Button size="sm" variant="ghost" className="shrink-0" disabled={!store.ready || action.busy} aria-label={reviewed ? 'Mark unreviewed' : 'Reviewed — dismiss from briefing'}
                onClick={() => toggleReviewed(story.key, story.revision, reviewed)}>{reviewed ? <><Undo2 />Restore</> : <><Check />Done</>}</Button>} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {watchNames.length > 0 && <p className="text-xs text-muted-foreground">Watching: {watchNames.join(', ')}</p>}
              {story.signals[0].url && <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => navigateView(`information-intake?${new URLSearchParams({ explore: story.signals[0].url, title: story.title })}`)}><Compass />Explore in Noesis</Button>}
            </div>
          </article>;
        })}
        {stories.length > limit && <Button variant="outline" size="sm" className="w-full" onClick={() => setLimit(limit + 20)}>Show next 20</Button>}
      </div>
    )}
    {reviewedCount > 0 && (
      <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
        <span>{reviewedCount} reviewed {reviewedCount === 1 ? 'story' : 'stories'} hidden. Source items are unchanged.</span>
        <Button size="sm" variant="ghost" disabled={!store.ready || action.busy} onClick={() => void action.run(() => store.save(previous => ({ ...previous, reviewed: {} })))}><RotateCcw />Reset reviewed history</Button>
      </div>
    )}
  </ToolPage>;
}
