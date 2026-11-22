import { useEffect, useState } from 'react';
import { Pause, Pencil, Play, Plus, Radar } from 'lucide-react';
import { Button, Input, Label, cn } from '@/ui';
import { useParaStore } from '../useParaStore';
import type { WorkspaceViewProps } from '../plugins/types';
import { field, uid, useAction, useToolStore } from '../workspaceTools/shared';
import { ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { EMPTY_WATCHLISTS, groupStories, matches, validateWatchlists, type Watchlist } from './model';
import { StoryContent, useAwarenessSignals } from './shared';
import { HandOffMenu } from '../FlowControls';
import { useIncomingHandoff } from '../useIncomingHandoff';
const terms = (value: string) => [...new Set(value.split(',').map(term => term.trim()).filter(Boolean))];

export default function TopicWatchlistsView({ navigateView }: WorkspaceViewProps) {
  const store = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists); const action = useAction(); const [para] = useParaStore();
  const { newsletters, signals } = useAwarenessSignals(); const [draft, setDraft] = useState<Watchlist>(); const [keywords, setKeywords] = useState(''); const [excluded, setExcluded] = useState(''); const [selected, setSelected] = useState('');
  const selectedWatch = store.value.items.find(item => item.id === selected);
  const stories = groupStories(signals.filter(signal => selectedWatch ? matches(selectedWatch, signal) : store.value.items.some(watch => matches(watch, signal))));
  const countFor = (watch: Watchlist) => groupStories(signals.filter(signal => matches(watch, signal))).length;
  const edit = (watch: Watchlist) => { setDraft(watch); setKeywords(watch.terms.join(', ')); setExcluded(watch.exclude.join(', ')); };
  // Iteration hands open questions back to Awareness ("Watch for this"): open them as a draft watchlist.
  const incoming = useIncomingHandoff();
  const [fromHandoff, setFromHandoff] = useState<string | null>(null);
  useEffect(() => {
    const handoff = incoming.handoff;
    if (!handoff) return;
    edit({ id: uid(), name: handoff.title.slice(0, 200), terms: [handoff.title.slice(0, 200)], exclude: [], areaId: '', enabled: true });
    setFromHandoff(handoff.id);
    incoming.consume();
    // Prefill once when the handoff arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming.handoff?.id]);
  const areaName = (id: string) => para.areas.find(area => area.id === id)?.name ?? 'Unavailable area';
  const addButton = <Button size="sm" onClick={() => edit({ id: uid(), name: '', terms: [], exclude: [], areaId: '', enabled: true })}><Plus />Add watchlist</Button>;

  return <ToolPage title="Topic Watchlists" icon={Radar} wide
    description="Keywords and phrases matched across feeds, newsletters and web changes"
    notice={<>{store.notice}{newsletters.notice}{action.alert}</>} actions={store.value.items.length || draft ? addButton : undefined}>
    {draft && <form className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void action.run(async () => { if (!draft.name.trim()) throw new Error('Name this watchlist.'); const next = { ...draft, name: draft.name.trim(), terms: terms(keywords), exclude: terms(excluded) }; await store.save(previous => ({ items: [...previous.items.filter(item => item.id !== next.id), next] })); setSelected(next.id); setDraft(undefined);
      if (fromHandoff) { incoming.complete(fromHandoff, `Became watchlist: ${next.name}`); setFromHandoff(null); } }); }}>
      <div className="grid gap-1.5"><Label htmlFor="watch-name">Name</Label><Input id="watch-name" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required maxLength={1000} /></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-area">PARA Area</Label><select id="watch-area" className={field} value={draft.areaId} onChange={e => setDraft({ ...draft, areaId: e.target.value })}><option value="">No area</option>{para.areas.filter(area => !area.archivedAt || area.id === draft.areaId).map(area => <option key={area.id} value={area.id}>{area.parentId ? `${para.areas.find(parent => parent.id === area.parentId)?.name ?? ''} / ` : ''}{area.name}</option>)}{draft.areaId && !para.areas.some(area => area.id === draft.areaId) && <option value={draft.areaId}>Unavailable area</option>}</select></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-terms">Keywords or phrases (comma-separated)</Label><Input id="watch-terms" value={keywords} onChange={e => setKeywords(e.target.value)} required placeholder="climate adaptation, urban gardening" /></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-exclude">Exclude keywords</Label><Input id="watch-exclude" value={excluded} onChange={e => setExcluded(e.target.value)} /></div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-primary" checked={draft.autoFlag === true} onChange={e => setDraft({ ...draft, autoFlag: e.target.checked })} />Flag new matches for Exploration automatically</label>
      <div className="flex gap-2 sm:col-span-2"><Button size="sm" disabled={!store.ready || action.busy}>Save watchlist</Button><Button size="sm" type="button" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button></div>
    </form>}

    {store.value.items.length === 0 && !draft ? (
      <ToolEmpty icon={Radar} title="No watchlists yet" action={addButton}>
        A watchlist collects every feed item, newsletter issue and page change that mentions its keywords, so you can skip the rest.
      </ToolEmpty>
    ) : store.value.items.length > 0 && (
      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <nav aria-label="Watchlists" className="space-y-1">
          <button type="button" onClick={() => setSelected('')} className={cn('flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm', !selected ? 'bg-muted font-medium' : 'hover:bg-muted/50')}>
            All watchlists<span className="text-xs tabular-nums text-muted-foreground">{groupStories(signals.filter(signal => store.value.items.some(watch => matches(watch, signal)))).length}</span>
          </button>
          {store.value.items.map(watch => <div key={watch.id} className={cn('group rounded-md px-3 py-2', selected === watch.id ? 'bg-muted' : 'hover:bg-muted/50', !watch.enabled && 'opacity-60')}>
            <button type="button" className="flex w-full items-center justify-between text-left text-sm font-medium" onClick={() => setSelected(watch.id)}>
              <span className="truncate">{watch.name}</span><span className="text-xs font-normal tabular-nums text-muted-foreground">{watch.enabled ? countFor(watch) : 'Paused'}</span>
            </button>
            <div className="mt-1 flex flex-wrap gap-1">{watch.terms.map(term => <span key={term} className="rounded bg-background px-1.5 py-0.5 text-xxs text-muted-foreground">{term}</span>)}</div>
            <div className="mt-1 flex items-center gap-1 text-xxs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">{watch.areaId ? areaName(watch.areaId) : ''}{watch.autoFlag ? `${watch.areaId ? ' · ' : ''}auto-flags for Exploration` : ''}</span>
              <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => edit(watch)} aria-label={`Edit ${watch.name}`}><Pencil /></Button>
              <Button size="sm" variant="ghost" className="h-6 px-1.5" disabled={!store.ready || action.busy} aria-label={watch.enabled ? 'Pause' : 'Resume'}
                onClick={() => void action.run(() => store.save(previous => ({ items: previous.items.map(item => item.id === watch.id ? { ...item, enabled: !item.enabled } : item) })))}>{watch.enabled ? <Pause /> : <Play />}</Button>
            </div>
          </div>)}
        </nav>
        <section aria-label="Matches" className="min-w-0 space-y-2">
          <h2 className="text-sm font-semibold">{selectedWatch ? selectedWatch.name : 'All watchlists'} <span className="font-normal text-muted-foreground">· {stories.length} matches</span></h2>
          {stories.map(story => <article key={story.key} className="rounded-lg border border-border bg-card p-4"><StoryContent story={story} navigateView={navigateView} actions={<HandOffMenu from="Awareness" origin="watchlist" item={{ title: story.title, url: story.signals[0].url || undefined, note: story.signals[0].body.slice(0, 600), kind: 'story', topic: selectedWatch?.name }} />} /></article>)}
          {!stories.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No matches in the current intake. Add keywords, import newsletters, or sync your sources.</p>}
        </section>
      </div>
    )}
  </ToolPage>;
}
