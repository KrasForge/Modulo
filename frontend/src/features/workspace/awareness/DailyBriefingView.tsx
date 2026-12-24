import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, Brain, Check, Newspaper, Radar, RotateCcw, Undo2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLifeCollection } from '../useLifeCollection';
import { dueCards } from '../researchInsights';
import { Button, Label, Progress, Switch } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';
import { useAction, useToolStore } from '../workspaceTools/shared';
import { FilterTabs, ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { EMPTY_BRIEFING, EMPTY_WATCHLISTS, groupStories, matches, validateBriefing, validateWatchlists } from './model';
import { useAwarenessSignals } from './useAwareness';
import { collapseStories, originOf, type DedupedStory } from './dedupe';
import { useStoryEmbeddings } from './useStoryEmbeddings';
import { exploreRoute } from '../explore';
import { useFlowSend } from '../useFlowSend';
import { BriefingStory, type Decision } from './BriefingStory';
import { ScanTimer } from './ScanTimer';
import { briefingCutoff, groupBy, isCurrent, lastSync, pruneReviewed, radarRank, storyLane, storyReason, storyTopic, type Lane } from './triage';

type Scope = Lane | 'matches';
const LANES: Lane[] = ['radar', 'headlines', 'digest'];
const LANE_NAME: Record<Lane, string> = { radar: 'Radar', headlines: 'Headlines', digest: 'Digest' };
const EMPTY_TITLE: Record<Scope, string> = { radar: 'Radar clear', headlines: 'No headlines left', digest: 'Digest done', matches: 'No watchlist matches' };
const KEYS: [string, string][] = [['J / K', 'Next / previous'], ['O', 'Open article'], ['D', 'Done'], ['L', 'Read later'], ['F', 'Flag for Exploration'], ['Z', 'Undo']];
const SENT: Partial<Record<Decision, string>> = { later: 'Saved to Read later.', Exploration: 'Flagged for Exploration.', 'Deep Research': 'Sent to Deep Research.', 'Problem-Solving': 'Sent to Problem-Solving.' };
const plural = (count: number) => `${count} ${count === 1 ? 'story' : 'stories'}`;

export default function DailyBriefingView({ navigateView }: WorkspaceViewProps) {
  const store = useToolStore('daily-briefing', EMPTY_BRIEFING, validateBriefing); const topics = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists);
  const { newsletters, signals, autoArchived } = useAwarenessSignals(); const action = useAction();
  const [scope, setScope] = useState<Scope>('radar'); const [showReviewed, setShowReviewed] = useState(false); const [showEarlier, setShowEarlier] = useState(false);
  // What the last action did. `before` holds the reviewed marks it replaced, when it can be taken back.
  const [notice, setNotice] = useState<{ label: string; before?: Record<string, string | undefined> } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // Same story from several feeds within 48 hours: one entry listing the other coverage. The server's
  // event clusters join first; multilingual embeddings join the same story in another language.
  const baseStories = useMemo(() => groupStories(signals), [signals]);
  const { vectors: storyEmbeddings, unavailable: noesisAway } = useStoryEmbeddings(baseStories);
  const grouped = useMemo(() => collapseStories(baseStories, storyEmbeddings), [baseStories, storyEmbeddings]);
  const lanes = useMemo(() => new Map(grouped.map((story) => [story.key, storyLane(story)])), [grouped]);
  const watching = useMemo(() => new Map(grouped.map((story) => [story.key,
    topics.value.items.filter((watch) => story.signals.some((signal) => matches(watch, signal))).map((watch) => watch.name)])), [grouped, topics.value]);
  const watchNames = (story: DedupedStory) => watching.get(story.key) ?? [];
  const isReviewed = (story: DedupedStory) => store.value.reviewed[story.key] === story.revision;

  // Headlines and the digest cover the latest day's sync; their unread items from earlier days wait
  // behind a switch instead of piling up. The radar is small and deliberate, so it keeps everything.
  const cutoff = useMemo(() => briefingCutoff(grouped), [grouped]);
  const synced = useMemo(() => lastSync(grouped), [grouped]);
  const isEarlier = (story: DedupedStory) => lanes.get(story.key) !== 'radar' && !isCurrent(story, cutoff);
  const earlierCount = grouped.filter((story) => !isReviewed(story) && isEarlier(story)).length;
  const briefing = grouped.filter((story) => showEarlier || !isEarlier(story));
  const unreviewed = briefing.filter((story) => !isReviewed(story));
  const doneCount = briefing.length - unreviewed.length;
  const reviewedCount = Object.keys(store.value.reviewed).length;
  const counts = Object.fromEntries(LANES.map((lane) => [lane, unreviewed.filter((story) => lanes.get(story.key) === lane).length])) as Record<Lane, number>;

  const inScope = (showReviewed ? briefing : unreviewed).filter((story) => scope === 'matches' ? watchNames(story).length > 0 : lanes.get(story.key) === scope);
  const stories = scope === 'radar' ? [...inScope].sort((a, b) => radarRank(b) - radarRank(a)) : inScope;
  const open = stories.filter((story) => !isReviewed(story));
  const groups = scope === 'headlines' ? groupBy(stories, storyTopic) : scope === 'digest' ? groupBy(stories, (story) => originOf(story.signals[0])) : [];
  const nextLane = LANES.find((lane) => lane !== scope && counts[lane] > 0);

  const { send, readLater, ready: flowReady } = useFlowSend();
  const disabled = !store.ready || action.busy;

  /** Marks stories done in one save, dropping marks of stories that left the briefing. */
  const markDone = async (batch: DedupedStory[], label: string, undoable = true) => {
    const before = Object.fromEntries(batch.map((story) => [story.key, store.value.reviewed[story.key]]));
    const live = new Set(grouped.map((story) => story.key));
    await store.save((previous) => ({ ...previous, reviewed: { ...pruneReviewed(previous.reviewed, live), ...Object.fromEntries(batch.map((story) => [story.key, story.revision])) } }));
    setNotice({ label, before: undoable ? before : undefined });
  };
  const doneAll = (batch: DedupedStory[], label: string) => { if (batch.length) void action.run(() => markDone(batch, label)); };
  const restore = (before: Record<string, string | undefined>) => void action.run(async () => {
    await store.save((previous) => {
      const reviewed = { ...previous.reviewed };
      for (const [key, revision] of Object.entries(before)) { if (revision === undefined) delete reviewed[key]; else reviewed[key] = revision; }
      return { ...previous, reviewed };
    });
    setNotice(null);
  });
  const resetHistory = () => void action.run(async () => {
    const before = store.value.reviewed;
    await store.save((previous) => ({ ...previous, reviewed: {} }));
    setNotice({ label: 'Reviewed history reset.', before });
  });

  const elements = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-story]') ?? [])];
  const decide = (story: DedupedStory, decision: Decision) => {
    if (disabled) return;
    if (decision === 'restore') { restore({ [story.key]: undefined }); return; }
    // The story leaves the list, so move focus to its neighbour before it goes.
    if (!showReviewed) {
      const rows = elements(); const index = rows.findIndex((row) => row.dataset.story === story.key);
      (rows[index + 1] ?? rows[index - 1])?.focus({ preventScroll: true });
    }
    void action.run(async () => {
      const first = story.signals[0];
      const item = { title: story.title, url: first.url, note: first.body.slice(0, 600), kind: 'story' as const, topic: watchNames(story)[0] };
      if (decision === 'later') readLater(item);
      else if (decision !== 'done' && decision !== 'explore-now') await send('Awareness', decision, item, 'daily briefing');
      await markDone([story], SENT[decision] ?? 'Marked 1 story done.', decision === 'done');
      if (decision === 'explore-now') navigateView(exploreRoute(story.title, first.url));
    });
  };

  // One key per decision, so the scan works without the mouse. The current story is the focused one.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('[role="dialog"], [role="menu"]')) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    const rows = elements(); const index = rows.findIndex((row) => row.contains(document.activeElement));
    if (key === 'j' || key === 'k') { event.preventDefault(); rows[index < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, index + (key === 'j' ? 1 : -1)))]?.focus(); return; }
    if (event.repeat) return;
    if (key === 'z' && notice?.before && !disabled) { restore(notice.before); return; }
    const story = index < 0 ? undefined : stories.find((item) => item.key === rows[index].dataset.story);
    if (!story) return;
    if (key === 'o') rows[index].querySelector<HTMLAnchorElement>('[data-story-link]')?.click();
    else if (isReviewed(story)) return;
    else if (key === 'd') decide(story, 'done');
    else if (key === 'l' && story.signals[0].url) decide(story, 'later');
    else if (key === 'f' && flowReady) decide(story, 'Exploration');
  };
  useEffect(() => { const listener = (event: KeyboardEvent) => onKey.current(event); window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener); }, []);

  // Internalization in the daily rhythm: flashcards due today, one click away.
  const [flashcards] = useLifeCollection('flashcards-spaced-repetition');
  const [annotations] = useLifeCollection('reading-annotations');
  const dueReviews = dueCards(flashcards.records, undefined, annotations.records).length;

  // "Slow feed" is the usual reason to be on the radar, so only the others are worth a label.
  const reasonFor = (story: DedupedStory) => { const reason = lanes.get(story.key) === 'radar' ? storyReason(story) : undefined; return reason === 'Slow feed' ? undefined : reason; };
  const row = (story: DedupedStory, size: 'lead' | 'story' | 'line', showOrigin = true): ReactNode => <BriefingStory key={story.key} story={story} size={size} showOrigin={showOrigin}
    reviewed={isReviewed(story)} reason={reasonFor(story)} watching={reasonFor(story)?.startsWith('Matches ') ? [] : watchNames(story)}
    disabled={disabled} flowReady={flowReady} onDecide={(decision) => decide(story, decision)} navigateView={navigateView} />;

  return <ToolPage wide title="Daily Briefing" icon={Newspaper}
    description={[unreviewed.length ? `${plural(unreviewed.length)} left` : briefing.length ? 'All done' : 'No stories',
      synced > 0 && `feeds synced ${new Date(synced).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`].filter(Boolean).join(' · ')}
    notice={<>{noesisAway && <p role="status" className="text-sm text-muted-foreground">Noesis does not answer. The same story in two languages may appear twice until it is back.</p>}{store.notice}{topics.notice}{newsletters.notice}{action.alert}</>}
    actions={<ScanTimer day={store.value.day} deadline={store.value.deadline} disabled={disabled} onStart={(day, deadline) => void action.run(() => store.save((previous) => ({ ...previous, day, deadline })))} />}
    toolbar={<FilterTabs label="Briefing lanes" value={scope} onChange={setScope}
      options={[...LANES.map((lane) => ({ value: lane as Scope, label: LANE_NAME[lane], count: counts[lane] })),
        { value: 'matches', label: 'Watchlists', count: unreviewed.filter((story) => watchNames(story).length > 0).length }]} />}>
    <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_14rem]">
      <div ref={list} className="min-w-0">
        {stories.length === 0 ? (
          <ToolEmpty icon={unreviewed.length && scope === 'radar' ? Radar : Check} title={unreviewed.length ? EMPTY_TITLE[scope] : briefing.length ? 'Done for today' : 'Nothing to read yet'}
            action={<div className="flex flex-wrap justify-center gap-2">
              {nextLane && <Button size="sm" onClick={() => setScope(nextLane)}>Go to {LANE_NAME[nextLane].toLowerCase()} ({counts[nextLane]})</Button>}
              {!unreviewed.length && !showEarlier && earlierCount > 0 && <Button size="sm" variant="outline" onClick={() => { setShowEarlier(true); setScope('headlines'); }}>Catch up on {earlierCount} from earlier days</Button>}
              {!briefing.length && <Button size="sm" variant="outline" onClick={() => navigateView('feeds-reading-inbox')}>Open Feeds</Button>}
            </div>}>
            {unreviewed.length ? (scope === 'matches' ? 'Nothing left mentions your watchlist keywords.' : nextLane ? `Next: ${plural(counts[nextLane])} in ${LANE_NAME[nextLane].toLowerCase()}.` : undefined)
              : briefing.length ? `You went through ${briefing.length === 1 ? 'the only story' : `all ${briefing.length} stories`}.` : 'Stories appear here after the next feed sync.'}
          </ToolEmpty>
        ) : scope === 'headlines' || scope === 'digest' ? (
          <div className="space-y-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">{scope === 'headlines' ? 'Grouped by topic.' : 'What fast feeds published beyond their three headlines a day.'}</p>
              {open.length > 0 && <Button size="sm" variant="outline" disabled={disabled} onClick={() => doneAll(open, `Marked ${plural(open.length)} done.`)}><Check />Done with all {open.length}</Button>}
            </div>
            {groups.map(([name, items]) => {
              const left = items.filter((story) => !isReviewed(story));
              return <section key={name} aria-label={name}>
                <div className="flex items-center gap-2 border-b border-border px-2 pb-1">
                  <h2 className="min-w-0 truncate text-sm font-semibold" title={name}>{name}</h2>
                  <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
                  {left.length > 1 && <Button size="sm" variant="ghost" className="ml-auto h-7 shrink-0" disabled={disabled} aria-label={`Done with ${left.length} from ${name}`}
                    onClick={() => doneAll(left, `Marked ${plural(left.length)} from ${name} done.`)}><Check />Done with {left.length}</Button>}
                </div>
                <ul className="mt-1">{items.map((story) => row(story, 'line', scope === 'headlines'))}</ul>
              </section>;
            })}
          </div>
        ) : <ul className="-mt-5 divide-y divide-border">{stories.map((story, index) => row(story, index === 0 && scope === 'radar' ? 'lead' : 'story'))}</ul>}
        {notice && <div role="status" className="sticky bottom-4 z-10 mx-auto mt-6 flex min-h-11 w-fit max-w-full items-center gap-3 rounded-lg border border-border bg-popover py-1.5 pl-4 pr-2 text-sm text-popover-foreground shadow-lg">
          <span className="min-w-0 pr-2">{notice.label}</span>
          {notice.before && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => restore(notice.before!)}><Undo2 />Undo</Button>}
        </div>}
      </div>

      <aside aria-label="Briefing overview" className="space-y-6 border-t border-border pt-6 text-sm lg:sticky lg:top-6 lg:self-start lg:border-t-0 lg:pt-0">
        {briefing.length > 0 && <div className="space-y-2">
          <p className="tabular-nums"><span className="font-semibold">{doneCount}</span> <span className="text-muted-foreground">of {briefing.length} done</span></p>
          <Progress className="h-1.5" aria-label="Briefing progress" value={Math.round(doneCount / briefing.length * 100)} />
        </div>}
        <div className="space-y-3">
          {(earlierCount > 0 || showEarlier) && <div className="flex items-center justify-between gap-3">
            <Label htmlFor="briefing-include-earlier" className="font-normal text-muted-foreground">Earlier days ({earlierCount})</Label>
            <Switch id="briefing-include-earlier" checked={showEarlier} onCheckedChange={setShowEarlier} />
          </div>}
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="briefing-include-reviewed" className="font-normal text-muted-foreground">Include reviewed</Label>
            <Switch id="briefing-include-reviewed" checked={showReviewed} onCheckedChange={setShowReviewed} />
          </div>
        </div>
        <div className="flex flex-col items-start gap-2.5 text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
          {dueReviews > 0 && <Link to="/app/flashcards-spaced-repetition" className="inline-flex items-center gap-2 hover:text-foreground"><Brain aria-hidden="true" />{dueReviews} {dueReviews === 1 ? 'card' : 'cards'} to review</Link>}
          {autoArchived > 0 && <button type="button" className="inline-flex items-center gap-2 text-left hover:text-foreground" onClick={() => navigateView('feeds-reading-inbox')}
            title="Podcast and video announcements, hiring and event posts and empty items, archived by the morning triage. They are in Feeds → Archived."><Archive aria-hidden="true" />{autoArchived} auto-archived this week</button>}
          {reviewedCount > 0 && <button type="button" className="inline-flex items-center gap-2 text-left hover:text-foreground disabled:opacity-50" disabled={disabled} onClick={resetHistory}
            title="Brings every reviewed story back into the briefing."><RotateCcw aria-hidden="true" />Reset reviewed history</button>}
        </div>
        <dl className="hidden grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5 text-xs text-muted-foreground lg:grid coarse:hidden" aria-label="Keyboard shortcuts">
          {KEYS.map(([key, label]) => <div key={key} className="contents"><dt><kbd className="rounded border border-border px-1.5 py-0.5 font-sans text-xxs">{key}</kbd></dt><dd>{label}</dd></div>)}
        </dl>
      </aside>
    </div>
  </ToolPage>;
}
