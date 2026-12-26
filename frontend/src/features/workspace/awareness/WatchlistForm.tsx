// Add or edit a topic watchlist, with a live preview of what its keywords find in the items Modulo keeps.
import { useDeferredValue, useMemo, useState } from 'react';
import { Button, Combobox, Input, Label, Textarea } from '@/ui';
import { useParaStore } from '../useParaStore';
import type { Story, Watchlist } from './model';
import { ago } from './triage';
import { topicActivity } from './watchActivity';
import { readable } from './watchMatch';
import { Marked } from './WatchlistParts';

const PREVIEW = 5;
const NONE = new Set<string>();
const splitTerms = (value: string) => [...new Set(value.split(/[,\n]/).map((term) => term.trim()).filter(Boolean))];

/** What the keywords find right now: hits per keyword and the latest mentions. */
function Preview({ terms, exclude, stories }: { terms: string[]; exclude: string[]; stories: Story[] }) {
  const watch = useMemo<Watchlist>(() => ({ id: 'preview', name: '', terms, exclude, areaId: '', enabled: true }), [terms, exclude]);
  const topic = useMemo(() => topicActivity(watch, stories, NONE), [watch, stories]);
  const excluded = useMemo(() => exclude.length ? topicActivity({ ...watch, exclude: [] }, stories, NONE).mentions.length - topic.mentions.length : 0, [watch, exclude, stories, topic]);
  if (!terms.length) return <p className="text-sm text-muted-foreground">Type a keyword to see what it finds in the {stories.length} items Modulo keeps now.</p>;
  return <div className="space-y-4">
    <p className="text-sm"><strong className="font-semibold">{topic.mentions.length} {topic.mentions.length === 1 ? 'mention' : 'mentions'}</strong> <span className="text-muted-foreground">in {stories.length} items{excluded > 0 && `, ${excluded} excluded`}</span></p>
    <ul aria-label="Hits per keyword" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">{terms.map((term) =>
      <li key={term} className={topic.termHits[term] ? 'font-medium' : 'text-muted-foreground'}>{term} <span className="tabular-nums font-normal text-muted-foreground">{topic.termHits[term]}</span></li>)}</ul>
    {topic.mentions.length > 0 && <ul aria-label="Latest mentions" className="space-y-2.5">{topic.mentions.slice(0, PREVIEW).map((mention) => {
      const first = mention.story.signals[0];
      return <li key={mention.story.key} className="text-sm leading-snug"><Marked text={readable(mention.story.title)} terms={mention.terms} />
        <span className="block text-xs text-muted-foreground">{[first.origin ?? first.source, mention.time ? ago(new Date(mention.time).toISOString()) : '', mention.terms.join(', ')].filter(Boolean).join(' · ')}</span></li>;
    })}</ul>}
  </div>;
}

export function WatchlistForm({ initial, stories, disabled, onSave, onCancel }: { initial: Watchlist; stories: Story[]; disabled: boolean; onSave: (watch: Watchlist) => void; onCancel: () => void }) {
  const [para] = useParaStore();
  const [draft, setDraft] = useState(initial);
  const [keywords, setKeywords] = useState(initial.terms.join(', '));
  const [excluded, setExcluded] = useState(initial.exclude.join(', '));
  const liveKeywords = useDeferredValue(keywords); const liveExcluded = useDeferredValue(excluded);
  const terms = useMemo(() => splitTerms(liveKeywords), [liveKeywords]);
  const exclude = useMemo(() => splitTerms(liveExcluded), [liveExcluded]);
  const areaLabel = (area: (typeof para.areas)[number]) => `${area.parentId ? `${para.areas.find((parent) => parent.id === area.parentId)?.name ?? ''} / ` : ''}${area.name}`;
  return <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
    <form className="min-w-0 space-y-5" onSubmit={(event) => { event.preventDefault(); onSave({ ...draft, name: draft.name.trim(), terms: splitTerms(keywords), exclude: splitTerms(excluded) }); }}>
      <h2 className="text-lg font-semibold leading-snug">{initial.name && initial.terms.length ? `Edit ${initial.name}` : 'New watchlist'}</h2>
      <div className="grid gap-1.5"><Label htmlFor="watch-name">Name</Label><Input id="watch-name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required maxLength={1000} /></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-terms">Keywords or phrases (comma-separated)</Label>
        <Textarea id="watch-terms" rows={3} aria-describedby="watch-help" value={keywords} onChange={(event) => setKeywords(event.target.value)} required placeholder="climate adaptation, urban gardening" />
        <ul id="watch-help" className="space-y-0.5 text-xs text-muted-foreground">
          <li>Keywords match whole words, and any one of them is enough.</li>
          <li><code>React</code> needs the capital, so it skips “react to”. <code>react</code> matches both.</li>
          <li><code>Gewerbe*</code> also finds “Gewerbesteuer”.</li>
        </ul></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-exclude">Exclude keywords</Label><Input id="watch-exclude" aria-describedby="exclude-help" value={excluded} onChange={(event) => setExcluded(event.target.value)} />
        <p id="exclude-help" className="text-xs text-muted-foreground">Skips every item that contains one of these.</p></div>
      <div className="grid gap-1.5"><Label htmlFor="watch-area">PARA Area</Label>
        <Combobox
          id="watch-area"
          className="w-full min-w-0"
          value={draft.areaId}
          onValueChange={(next) => setDraft({ ...draft, areaId: next })}
          options={[
            { value: '', label: 'No area' },
            ...para.areas
              .filter((area) => !area.archivedAt || area.id === draft.areaId)
              .map((area) => ({ value: area.id, label: areaLabel(area) })),
            ...(draft.areaId && !para.areas.some((area) => area.id === draft.areaId)
              ? [{ value: draft.areaId, label: 'Unavailable area' }]
              : []),
          ]}
        /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={draft.autoFlag === true} onChange={(event) => setDraft({ ...draft, autoFlag: event.target.checked })} />Flag new matches for Exploration automatically</label>
      <div className="flex gap-2"><Button size="sm" disabled={disabled}>Save watchlist</Button><Button size="sm" type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
    <section aria-label="Preview" className="min-w-0 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
      <Preview terms={terms} exclude={exclude} stories={stories} />
    </section>
  </div>;
}
