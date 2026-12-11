// Topic Watchlists: what your intake said about the topics you follow. The overview gives every active topic
// its recent activity and top mentions and folds the silent ones into a short list; a topic opens to all its
// mentions, filterable by keyword. A mention is new until you open it, hand it off or mark it seen.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCheck, Pause, Pencil, Play, Plus, Radar, Trash2 } from 'lucide-react';
import { Button, cn } from '@/ui';
import { useParaStore } from '../useParaStore';
import type { WorkspaceViewProps } from '../plugins/types';
import { uid, useAction, useToolStore } from '../workspaceTools/shared';
import { ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { useIncomingHandoff } from '../useIncomingHandoff';
import { EMPTY_WATCHLISTS, groupStories, validateWatchlists, type Watchlist } from './model';
import { useAwarenessHistory } from './useAwareness';
import { ACTIVITY_DAYS, addSeen, topicActivity, type Mention, type Topic } from './watchActivity';
import { WatchlistForm } from './WatchlistForm';
import { ActivityStrip, MentionRow } from './WatchlistParts';

/** Per topic in the overview: its newest unseen mentions, or just the latest one when nothing is new. */
const TOP_MENTIONS = 3;
const highlights = (topic: Topic) => topic.mentions.slice(0, topic.fresh ? Math.min(topic.fresh, TOP_MENTIONS) : 1);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const blank = (): Watchlist => ({ id: uid(), name: '', terms: [], exclude: [], areaId: '', enabled: true });

export default function TopicWatchlistsView({ navigateView }: WorkspaceViewProps) {
  const store = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists);
  const action = useAction();
  const [para] = useParaStore();
  const { newsletters, history } = useAwarenessHistory();
  const [draft, setDraft] = useState<Watchlist>();
  const [selected, setSelected] = useState('');
  const [keyword, setKeyword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const busy = !store.ready || action.busy;

  const stories = useMemo(() => groupStories(history), [history]);
  const topics = useMemo(() => {
    const seen = new Set(store.value.seen);
    return store.value.items.map((watch) => topicActivity(watch, stories, seen));
  }, [store.value, stories]);
  const active = topics.filter((topic) => topic.watch.enabled && topic.mentions.length)
    .sort((a, b) => b.fresh - a.fresh || b.mentions[0].time - a.mentions[0].time);
  const quiet = topics.filter((topic) => !active.includes(topic));
  const open = topics.find((topic) => topic.watch.id === selected);
  const freshKeys = [...new Set(active.flatMap((topic) => topic.mentions.filter((mention) => mention.isNew).map((mention) => mention.story.key)))];

  const show = (id: string, term = '') => { setSelected(id); setKeyword(term); setDeleting(false); };
  const markSeen = (keys: string[]) => void action.run(() => store.save((previous) => ({ ...previous, seen: addSeen(previous.seen, keys, stories) })));
  const toggle = (watch: Watchlist) => void action.run(() => store.save((previous) => ({ ...previous, items: previous.items.map((item) => item.id === watch.id ? { ...item, enabled: !item.enabled } : item) })));
  const remove = (watch: Watchlist) => void action.run(async () => {
    await store.save((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== watch.id) }));
    show(''); setDraft(undefined);
  });

  // Iteration hands open questions back to Awareness ("Watch for this"): open them as a draft watchlist.
  const incoming = useIncomingHandoff();
  const [fromHandoff, setFromHandoff] = useState<string | null>(null);
  useEffect(() => {
    const handoff = incoming.handoff;
    if (!handoff) return;
    setDraft({ ...blank(), name: handoff.title.slice(0, 200), terms: [handoff.title.slice(0, 200)] });
    setFromHandoff(handoff.id);
    incoming.consume();
    // Prefill once when the handoff arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming.handoff?.id]);
  const save = (next: Watchlist) => void action.run(async () => {
    if (!next.name) throw new Error('Name this watchlist.');
    await store.save((previous) => ({ ...previous, items: previous.items.some((item) => item.id === next.id)
      ? previous.items.map((item) => item.id === next.id ? next : item) : [...previous.items, next] }));
    show(next.id); setDraft(undefined);
    if (fromHandoff) { incoming.complete(fromHandoff, `Became watchlist: ${next.name}`); setFromHandoff(null); }
  });

  const areaName = (id: string) => id ? para.areas.find((area) => area.id === id)?.name ?? 'Unavailable area' : '';
  const addButton = <Button size="sm" onClick={() => { setFromHandoff(null); setDraft(blank()); }}><Plus />Add watchlist</Button>;
  const mentionRow = (topic: Topic, mention: Mention) => <MentionRow key={mention.story.key} mention={mention} topic={topic.watch.name} navigateView={navigateView}
    disabled={busy} onSeen={() => markSeen([mention.story.key])} />;

  const overview = () => <>
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 text-sm"><strong className="font-semibold">{freshKeys.length ? plural(freshKeys.length, 'new mention') : 'Nothing new'}</strong>
        <span className="text-muted-foreground"> in {plural(stories.length, 'item')}, archived ones included</span></p>
      {freshKeys.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => markSeen(freshKeys)}><CheckCheck />Mark all seen</Button>}
    </div>
    {active.length > 0 && <div className="divide-y divide-border border-y border-border">
      {active.map((topic) => <section key={topic.watch.id} aria-label={topic.watch.name} className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="space-y-3">
          <div>
            <h2 className="text-base font-semibold leading-snug"><button type="button" className="text-left hover:underline" onClick={() => show(topic.watch.id)}>{topic.watch.name}</button></h2>
            <p className="text-xs text-muted-foreground">{topic.fresh > 0 && <span className="font-medium text-primary">{topic.fresh} new · </span>}{plural(topic.mentions.length, 'mention')}</p>
          </div>
          <ActivityStrip days={topic.days} />
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{topic.watch.terms.filter((term) => topic.termHits[term]).sort((a, b) => topic.termHits[b] - topic.termHits[a]).map((term) =>
            <button key={term} type="button" className="text-muted-foreground hover:text-foreground hover:underline" onClick={() => show(topic.watch.id, term)}>{term} <span className="tabular-nums">{topic.termHits[term]}</span></button>)}</p>
        </div>
        <div className="min-w-0">
          <ul className="-my-3 divide-y divide-border/60">{highlights(topic).map((mention) => mentionRow(topic, mention))}</ul>
          {topic.mentions.length > highlights(topic).length && <Button size="sm" variant="ghost" className="mt-4" onClick={() => show(topic.watch.id)}>Show all {topic.mentions.length}</Button>}
        </div>
      </section>)}
    </div>}
    {quiet.length > 0 && <section aria-labelledby="quiet-topics">
      <h2 id="quiet-topics" className="text-sm font-semibold">No mentions</h2>
      <p className="text-xs text-muted-foreground">Your feeds, newsletters and watched pages did not mention these. They only find what your sources cover.</p>
      <ul className="mt-2 divide-y divide-border/60">{quiet.map((topic) => <li key={topic.watch.id} className="flex items-baseline gap-3 py-2 text-sm">
        <button type="button" className="w-60 shrink-0 truncate text-left font-medium hover:underline" onClick={() => show(topic.watch.id)}>{topic.watch.name}</button>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={topic.watch.terms.join(', ')}>{topic.watch.terms.join(', ')}</span>
        {!topic.watch.enabled && <span className="shrink-0 text-xs text-muted-foreground">Paused</span>}
      </li>)}</ul>
    </section>}
  </>;

  const detail = (topic: Topic) => {
    const { watch } = topic;
    const shown = topic.mentions.filter((mention) => !keyword || mention.terms.includes(keyword));
    const fresh = shown.filter((mention) => mention.isNew);
    const earlier = shown.filter((mention) => !mention.isNew);
    const hit = watch.terms.filter((term) => topic.termHits[term]).sort((a, b) => topic.termHits[b] - topic.termHits[a]);
    const silent = watch.terms.filter((term) => !topic.termHits[term]);
    return <>
      <Button size="sm" variant="ghost" className="-ml-2" onClick={() => show('')}><ArrowLeft />All topics</Button>
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold leading-snug">{watch.name}</h2>
          <p className="text-xs text-muted-foreground">{[watch.enabled ? '' : 'Paused', areaName(watch.areaId), watch.autoFlag ? 'Flags new matches for Exploration' : '', watch.exclude.length ? `Excludes ${watch.exclude.join(', ')}` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        {deleting ? <div role="group" aria-label={`Delete ${watch.name}`} className="flex items-center gap-2 text-sm">Delete this watchlist?
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => remove(watch)}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setDeleting(false)}>Keep</Button></div>
          : <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" onClick={() => { setFromHandoff(null); setDraft(watch); }}><Pencil />Edit</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => toggle(watch)}>{watch.enabled ? <><Pause />Pause</> : <><Play />Resume</>}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleting(true)}><Trash2 />Delete</Button>
          </div>}
      </header>
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <aside className="space-y-5 lg:order-last">
          <ActivityStrip days={topic.days} tall />
          {hit.length > 0 && <div><h3 className="text-xs font-semibold">Keywords that matched</h3>
            <ul className="mt-1">{hit.map((term) => <li key={term}><button type="button" aria-pressed={keyword === term} onClick={() => setKeyword(keyword === term ? '' : term)}
              className={cn('flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm', keyword === term ? 'bg-muted font-medium' : 'hover:bg-muted/50')}><span className="truncate">{term}</span><span className="text-xs tabular-nums text-muted-foreground">{topic.termHits[term]}</span></button></li>)}</ul></div>}
          {silent.length > 0 && <div><h3 className="text-xs font-semibold">No hits</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{silent.join(', ')}</p></div>}
        </aside>
        <div className="min-w-0 space-y-6">
          {fresh.length > 0 && <section aria-label="New mentions"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">New <span className="font-normal text-muted-foreground">{fresh.length}</span></h3>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => markSeen(fresh.map((mention) => mention.story.key))}><CheckCheck />Mark seen</Button></div>
            <ul className="divide-y divide-border/60">{fresh.map((mention) => mentionRow(topic, mention))}</ul></section>}
          {earlier.length > 0 && <section aria-label="Seen mentions"><h3 className="text-sm font-semibold">{watch.enabled ? 'Seen' : 'Mentions'} <span className="font-normal text-muted-foreground">{earlier.length}</span></h3>
            <ul className="divide-y divide-border/60">{earlier.map((mention) => mentionRow(topic, mention))}</ul></section>}
          {!shown.length && <p className="text-sm text-muted-foreground">None of the {plural(stories.length, 'item')} Modulo still keeps mention these keywords. A watchlist only finds what your feeds, newsletters and watched pages cover; archived feed items stay {ACTIVITY_DAYS} days.</p>}
        </div>
      </div>
    </>;
  };

  return <ToolPage title="Topic Watchlists" icon={Radar} wide
    description="What your feeds, newsletters and watched pages say about the topics you follow"
    notice={<>{store.notice}{newsletters.notice}{action.alert}</>} actions={topics.length && !draft ? addButton : undefined}>
    {draft ? <WatchlistForm key={draft.id} initial={draft} stories={stories} disabled={busy} onSave={save} onCancel={() => { setDraft(undefined); setFromHandoff(null); }} />
      : open ? detail(open) : topics.length ? overview() : (
      <ToolEmpty icon={Radar} title="No watchlists yet" action={addButton}>
        A watchlist collects every feed item, newsletter issue and page change that mentions its keywords, so you can skip the rest.
      </ToolEmpty>
    )}
  </ToolPage>;
}
