import { useEffect, useMemo, useState } from 'react';
import { Archive, BookmarkPlus, Brain, Check, ChevronRight, Compass, Library, Newspaper, Radar, RotateCcw, Timer, Undo2, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLifeCollection } from '../useLifeCollection';
import { dueCards } from '../researchInsights';
import { Button, Label, Switch } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';
import { useAction, useToolStore } from '../workspaceTools/shared';
import { FilterTabs, ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { EMPTY_BRIEFING, EMPTY_WATCHLISTS, groupStories, matches, validateBriefing, validateWatchlists } from './model';
import { StoryContent, useAwarenessSignals } from './shared';
import { collapseStories, decodeEntities } from './dedupe';
import { useStoryEmbeddings } from './useStoryEmbeddings';
import { exploreRoute } from '../explore';
import { useFlowSend } from '../useFlowSend';
import { arrowLabel, type Stage } from '../knowledgeFlow';
import { ago, briefingCutoff, isCurrent, pruneReviewed, radarRank, storyLane, storyReason, type Lane } from './triage';

type Scope = Lane | 'matches';

const EMPTY_TEXT: Record<Scope, string> = {
  radar: 'Nothing on the radar. Slow-feed essays, events covered by several feeds and matches for your research land here.',
  headlines: 'No headlines left.',
  digest: 'The digest is empty.',
  matches: 'No watchlist matches.',
};

export default function DailyBriefingView({ navigateView }: WorkspaceViewProps) {
  const store = useToolStore('daily-briefing', EMPTY_BRIEFING, validateBriefing); const topics = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists);
  const { newsletters, signals, autoArchived } = useAwarenessSignals(); const action = useAction();
  const [tick, setTick] = useState(Date.now()); const [scope, setScope] = useState<Scope>('radar'); const [showReviewed, setShowReviewed] = useState(false); const [showEarlier, setShowEarlier] = useState(false); const [limit, setLimit] = useState(20);
  // The last bulk "Done", so it can be taken back.
  const [undo, setUndo] = useState<{ label: string; reviewed: Record<string, string> } | null>(null);
  const day = new Date(tick).toLocaleDateString('en-CA');
  const deadline = store.value.day === day ? store.value.deadline : 0;
  const remaining = Math.max(0, Math.ceil((deadline - tick) / 1000));
  useEffect(() => { const timer = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  // Same story from several feeds within 48 hours: one primary card with "+N sources". The server's
  // event clusters join first; multilingual embeddings join the same story in another language.
  const baseStories = useMemo(() => groupStories(signals), [signals]);
  const storyEmbeddings = useStoryEmbeddings(baseStories);
  const grouped = useMemo(() => collapseStories(baseStories, storyEmbeddings), [baseStories, storyEmbeddings]);
  type Grouped = (typeof grouped)[number];
  const isMatch = (story: Grouped) => story.signals.some(signal => topics.value.items.some(watch => matches(watch, signal)));
  const isReviewed = (story: Grouped) => store.value.reviewed[story.key] === story.revision;
  const lanes = useMemo(() => new Map(grouped.map((story) => [story.key, storyLane(story)])), [grouped]);
  // Headlines and the digest cover the latest day's sync; their unread items from earlier days wait
  // behind a switch instead of piling up. The radar is small and deliberate, so it keeps everything.
  const cutoff = useMemo(() => briefingCutoff(grouped), [grouped]);
  const isEarlier = (story: Grouped) => lanes.get(story.key) !== 'radar' && !isCurrent(story, cutoff);
  const isToday = (story: Grouped) => showEarlier || !isEarlier(story);
  const earlierCount = grouped.filter(story => !isReviewed(story) && isEarlier(story)).length;
  const unreviewed = grouped.filter(story => !isReviewed(story) && isToday(story));
  const inScope = (story: Grouped) => scope === 'matches' ? isMatch(story) : lanes.get(story.key) === scope;
  const filtered = grouped.filter(story => inScope(story) && isToday(story) && (showReviewed || !isReviewed(story)));
  const stories = scope === 'radar' ? [...filtered].sort((a, b) => radarRank(b) - radarRank(a)) : filtered;
  const count = (lane: Lane) => unreviewed.filter(story => lanes.get(story.key) === lane).length;
  const reviewedCount = Object.keys(store.value.reviewed).length;
  // Awareness flags work for other stages without leaving the scan: Exploration, Deep Research, Problem-Solving.
  const { send, readLater, ready: flowReady, flow } = useFlowSend();
  // Keep Exploration's queue small: past 20 waiting, suggest reading later instead of flagging.
  const flaggedWaiting = flow.handoffs.filter((item) => item.to === 'Exploration' && item.status === 'waiting').length;
  const decide = (story: Grouped, decision: 'later' | 'explore-now' | Stage) => {
    const first = story.signals[0];
    const item = { title: story.title, url: first.url, note: first.body.slice(0, 600), kind: 'story' as const, topic: topics.value.items.find((watch) => story.signals.some((signal) => matches(watch, signal)))?.name };
    if (decision === 'later') readLater(item);
    else if (decision !== 'explore-now') void send('Awareness', decision, item, 'daily briefing');
    toggleReviewed(story.key, story.revision, false);
    if (decision === 'explore-now') navigateView(exploreRoute(story.title, first.url));
  };
  const toggleReviewed = (key: string, revision: string, reviewed: boolean) => void action.run(() => store.save(previous => {
    const reviewedItems = { ...previous.reviewed }; if (reviewed) delete reviewedItems[key]; else reviewedItems[key] = revision; return { ...previous, reviewed: reviewedItems };
  }));
  /** Marks many stories done in one save, keeping the briefing history to stories still present. */
  const doneAll = (batch: Grouped[], label: string) => {
    if (batch.length === 0) return;
    const before = store.value.reviewed;
    const live = new Set(grouped.map((story) => story.key));
    void action.run(async () => {
      await store.save(previous => {
        const reviewed = pruneReviewed(previous.reviewed, live);
        for (const story of batch) reviewed[story.key] = story.revision;
        return { ...previous, reviewed };
      });
      setUndo({ label, reviewed: before });
    });
  };
  const undoBulk = () => { if (!undo) return; const previous = undo.reviewed; setUndo(null); void action.run(() => store.save(current => ({ ...current, reviewed: previous }))); };

  // Internalization in the daily rhythm: flashcards due today, one click away.
  const [flashcards] = useLifeCollection('flashcards-spaced-repetition');
  const dueReviews = dueCards(flashcards.records).length;
  const counts = { radar: count('radar'), headlines: count('headlines'), digest: count('digest') };
  const digestGroups = useMemo(() => {
    if (scope !== 'digest') return [];
    const byFeed = new Map<string, Grouped[]>();
    for (const story of stories) { const feed = story.signals[0].origin ?? story.signals[0].source; byFeed.set(feed, [...(byFeed.get(feed) ?? []), story]); }
    return [...byFeed].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [scope, stories]);
  const open = (lane: Scope) => { setScope(lane); setLimit(20); };

  return <ToolPage title="Daily Briefing" icon={Newspaper}
    description={`${counts.radar} on the radar · ${counts.headlines} ${counts.headlines === 1 ? 'headline' : 'headlines'} · ${counts.digest} in the fast-feed digest`}
    notice={<>{store.notice}{topics.notice}{newsletters.notice}{action.alert}</>}
    actions={deadline > 0 && remaining > 0
      ? <span role="timer" className="flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-sm tabular-nums"><Timer className="size-3.5" aria-hidden="true" />{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>
      : <>{deadline > 0 && <span role="timer" className="text-xs text-muted-foreground">Time is up. Finish this item and stop.</span>}
        <Button size="sm" variant="outline" disabled={!store.ready || action.busy} onClick={() => void action.run(() => store.save(previous => ({ ...previous, day, deadline: Date.now() + 15 * 60 * 1000 })))}><Timer />Start 15-minute scan</Button></>}
    toolbar={<>
      {dueReviews > 0 && <Link to="/app/flashcards-spaced-repetition" className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:border-primary">
        <Brain className="size-3.5" aria-hidden="true" />{dueReviews} {dueReviews === 1 ? 'card' : 'cards'} to review today</Link>}
      {flaggedWaiting >= 20 && <span className="text-xs text-warning">{flaggedWaiting} flagged for Exploration already: prefer Read later.</span>}
      <FilterTabs label="Briefing lanes" value={scope} onChange={open}
        options={[{ value: 'radar', label: 'Radar', count: counts.radar }, { value: 'headlines', label: 'Headlines', count: counts.headlines },
          { value: 'digest', label: 'Digest', count: counts.digest }, { value: 'matches', label: 'Watchlist matches', count: unreviewed.filter(isMatch).length }]} />
      <div className="ml-auto flex items-center gap-3">
        {autoArchived > 0 && <button type="button" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => navigateView('feeds-reading-inbox')}
          title="Podcast and video announcements, hiring and event posts and empty items, archived by the morning triage. They are in Feeds → Archived.">
          <Archive className="size-3.5" aria-hidden="true" />{autoArchived} auto-archived this week</button>}
        {earlierCount > 0 && <>
          <Switch id="briefing-include-earlier" checked={showEarlier} onCheckedChange={value => { setShowEarlier(value); setLimit(20); }} />
          <Label htmlFor="briefing-include-earlier" className="text-xs font-normal text-muted-foreground">Earlier days ({earlierCount})</Label>
        </>}
        <Switch id="briefing-include-reviewed" checked={showReviewed} onCheckedChange={value => { setShowReviewed(value); setLimit(20); }} />
        <Label htmlFor="briefing-include-reviewed" className="text-xs font-normal text-muted-foreground">Include reviewed</Label>
      </div>
    </>}>
    {undo && <div role="status" className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
      <span>{undo.label}</span>
      <Button size="sm" variant="ghost" disabled={action.busy} onClick={undoBulk}><Undo2 />Undo</Button>
    </div>}
    {stories.length === 0 ? (
      <ToolEmpty icon={scope === 'radar' ? Radar : Check} title={scope === 'radar' && counts.headlines + counts.digest > 0 ? 'Radar clear' : reviewedCount ? 'Done for today' : 'You are caught up'}
        action={<div className="flex flex-wrap justify-center gap-2">
          {scope === 'radar' && counts.headlines > 0 && <Button size="sm" onClick={() => open('headlines')}>Headlines ({counts.headlines})</Button>}
          {scope !== 'digest' && counts.digest > 0 && <Button size="sm" variant="outline" onClick={() => open('digest')}>Digest ({counts.digest})</Button>}
          <Button size="sm" variant="outline" onClick={() => navigateView('feeds-reading-inbox')}>Feeds</Button>
          <Button size="sm" variant="outline" onClick={() => navigateView('newsletter-inbox')}>Newsletters</Button>
          <Button size="sm" variant="outline" onClick={() => navigateView('topic-watchlists')}>Watchlists</Button>
        </div>}>
        {EMPTY_TEXT[scope]}
      </ToolEmpty>
    ) : scope === 'digest' ? (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>Fast feeds past their three headlines a day, by feed. Skim the titles; open what catches your eye.</span>
          <Button size="sm" variant="outline" disabled={!store.ready || action.busy} onClick={() => doneAll(stories.filter((story) => !isReviewed(story)), `Marked the whole digest done (${stories.length}).`)}><Check />Done with the whole digest</Button>
        </div>
        {digestGroups.map(([feed, items]) => (
          <details key={feed} className="group rounded-lg border border-border bg-card">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
              <span className="font-medium">{feed}</span>
              <span className="tabular-nums text-muted-foreground">{items.length}</span>
              <span className="ml-1 hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">{items.slice(0, 3).map((story) => decodeEntities(story.title)).join(' · ')}</span>
              <Button size="sm" variant="ghost" className="ml-auto h-7" disabled={!store.ready || action.busy} aria-label={`Done with ${items.length} from ${feed}`}
                onClick={(event) => { event.preventDefault(); doneAll(items.filter((story) => !isReviewed(story)), `Marked ${items.length} from ${feed} done.`); }}><Check />Done</Button>
            </summary>
            <ul className="divide-y divide-border border-t border-border">
              {items.map((story) => {
                const first = story.signals[0]; const reviewed = isReviewed(story);
                return <li key={story.key} className={reviewed ? 'flex items-center gap-2 px-4 py-1.5 text-sm opacity-60' : 'flex items-center gap-2 px-4 py-1.5 text-sm'}>
                  <span className="min-w-0 flex-1 truncate">{first.url ? <a className="hover:underline" href={first.url} target="_blank" rel="noreferrer">{decodeEntities(story.title)}</a> : decodeEntities(story.title)}</span>
                  {first.date && <span className="shrink-0 text-xs text-muted-foreground">{ago(first.date)}</span>}
                  {first.url && !reviewed && <Button size="sm" variant="ghost" className="h-7 shrink-0" disabled={!store.ready || action.busy} aria-label={`Read later: ${decodeEntities(story.title)}`} onClick={() => decide(story, 'later')}><BookmarkPlus /></Button>}
                  <Button size="sm" variant="ghost" className="h-7 shrink-0" disabled={!store.ready || action.busy} aria-label={reviewed ? `Restore: ${decodeEntities(story.title)}` : `Done: ${decodeEntities(story.title)}`}
                    onClick={() => toggleReviewed(story.key, story.revision, reviewed)}>{reviewed ? <Undo2 /> : <Check />}</Button>
                </li>;
              })}
            </ul>
          </details>
        ))}
      </div>
    ) : (
      <div className="space-y-2">
        {scope === 'headlines' && <div className="flex justify-end">
          <Button size="sm" variant="outline" disabled={!store.ready || action.busy} onClick={() => doneAll(stories.slice(0, limit).filter((story) => !isReviewed(story)), `Marked ${Math.min(limit, stories.length)} headlines done.`)}><Check />Done with these {Math.min(limit, stories.length)}</Button>
        </div>}
        {stories.slice(0, limit).map(story => {
          const reviewed = isReviewed(story);
          const watchNames = topics.value.items.filter(watch => story.signals.some(signal => matches(watch, signal))).map(watch => watch.name);
          const reason = lanes.get(story.key) === 'radar' ? storyReason(story) : undefined;
          return <article key={story.key} className={reviewed ? 'rounded-lg border border-border p-4 opacity-60' : 'rounded-lg border border-border bg-card p-4'}>
            <StoryContent story={story} navigateView={navigateView} actions={
              <Button size="sm" variant="ghost" className="shrink-0" disabled={!store.ready || action.busy} aria-label={reviewed ? 'Mark unreviewed' : 'Reviewed — dismiss from briefing'}
                onClick={() => toggleReviewed(story.key, story.revision, reviewed)}>{reviewed ? <><Undo2 />Restore</> : <><Check />Done</>}</Button>} />
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {(reason || watchNames.length > 0) && <p className="mr-auto flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                {reason && <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-xxs font-medium text-foreground"><Radar className="size-3 text-primary" aria-hidden="true" />{reason}</span>}
                {watchNames.length > 0 && <span>Watching: {watchNames.join(', ')}</span>}
              </p>}
              {!reviewed && <span className="ml-auto flex flex-wrap gap-1">
                {(['Exploration', 'Deep Research', 'Problem-Solving'] as const).map((to) => <Button key={to} size="sm" variant={to === 'Exploration' ? 'outline' : 'ghost'} className="h-7" disabled={!store.ready || action.busy || !flowReady} onClick={() => decide(story, to)}>
                  {to === 'Exploration' ? <Compass /> : to === 'Deep Research' ? <Library /> : <Wrench />}{arrowLabel('Awareness', to)}</Button>)}
                {story.signals[0].url && <Button size="sm" variant="ghost" className="h-7" disabled={!store.ready || action.busy} onClick={() => decide(story, 'later')}><BookmarkPlus />Read later</Button>}
                <Button size="sm" variant="link" className="h-7 px-1 text-xs text-muted-foreground" disabled={!store.ready || action.busy} onClick={() => decide(story, 'explore-now')}>Explore now</Button>
              </span>}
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
