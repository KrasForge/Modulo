// Explore's starting point: what Awareness flagged for Exploration, grouped by watchlist or source.
// Pick items to seed a session's trail; stale items (4+ weeks) are offered back to Bookmarks or dropped.
import { BookmarkPlus, Compass, Inbox, X } from 'lucide-react';
import { Button, Checkbox, cn } from '@/ui';
import { STALE_DAYS, isStale, type Handoff } from '../../knowledgeFlow';

const age = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days}d ago`; };

export function ExplorationQueue({ queue, selected, onToggle, onExplore, onReturn, onDrop, disabled }: {
  queue: Handoff[]; selected: Set<string>; onToggle: (id: string) => void; onExplore: (items: Handoff[]) => void;
  onReturn: (item: Handoff) => void; onDrop: (item: Handoff) => void; disabled?: boolean;
}) {
  if (!queue.length) {
    return <section aria-label="Flagged in Awareness" className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
      <p className="flex items-center gap-2 font-medium text-foreground"><Inbox className="size-4" />Nothing flagged yet</p>
      <p className="mt-1">Flag stories in Daily Briefing, Feeds or the browser extension (“Flag for Exploration”); they collect here for your weekly session.</p>
    </section>;
  }
  const groups = new Map<string, Handoff[]>();
  for (const item of queue) { const key = item.topic || item.origin; groups.set(key, [...(groups.get(key) ?? []), item]); }
  const chosen = queue.filter((item) => selected.has(item.id));
  const stale = queue.filter((item) => isStale(item));
  return <section aria-label="Flagged in Awareness" className="space-y-3 rounded-lg border border-border bg-card p-4">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-sm font-semibold">Flagged in Awareness <span className="font-normal text-muted-foreground">· {queue.length} waiting</span></h2>
      <Button size="sm" className="ml-auto" disabled={disabled || !chosen.length} onClick={() => onExplore(chosen)}><Compass />Explore {chosen.length || ''} selected</Button>
    </div>
    {stale.length > 0 && <p className="rounded-md bg-warning/10 px-3 py-1.5 text-xs text-warning">{stale.length} waited more than {STALE_DAYS / 7} weeks. Explore them now, return them to Bookmarks, or drop them.</p>}
    {[...groups].map(([group, items]) => <div key={group}>
      <p className="mb-1 text-xxs font-semibold uppercase tracking-wide text-muted-foreground">{group}</p>
      <ul className="divide-y divide-border">{items.map((item) => <li key={item.id} className={cn('flex items-start gap-2 py-1.5', isStale(item) && 'opacity-80')}>
        <Checkbox className="mt-0.5" checked={selected.has(item.id)} onCheckedChange={() => onToggle(item.id)} aria-label={`Select ${item.title}`} />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-snug">{item.url ? <a href={item.url} target="_blank" rel="noreferrer" className="hover:underline">{item.title}</a> : item.title}</p>
          <p className={cn('text-xxs text-muted-foreground', isStale(item) && 'text-warning')}>{item.origin} · {age(item.createdAt)}{item.selection ? ` · “${item.selection.slice(0, 80)}${item.selection.length > 80 ? '…' : ''}”` : ''}</p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label={`Back to Bookmarks: ${item.title}`} title="Back to Bookmarks" onClick={() => onReturn(item)}><BookmarkPlus /></Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Drop ${item.title}`} title="Drop" onClick={() => onDrop(item)}><X /></Button>
      </li>)}</ul>
    </div>)}
  </section>;
}

export type FlaggedDecision = 'nothing' | 'bookmarked' | 'Deep Research' | 'Decision Support';

/** Wrap-up: every item that seeded this session gets an outcome, nothing is a valid one. */
export function FlaggedOutcomes({ items, onDecide }: { items: Handoff[]; onDecide: (item: Handoff, decision: FlaggedDecision) => void }) {
  if (!items.length) return null;
  return <section aria-label="Flagged items" className="space-y-2 rounded-lg border border-warning/40 bg-card p-4">
    <div><h3 className="text-sm font-semibold">Close the flagged items <span className="font-normal text-muted-foreground">· {items.length} undecided</span></h3>
      <p className="text-xs text-muted-foreground">Awareness is only done when every flagged item ends somewhere. “Nothing” is a fine outcome.</p></div>
    <ul className="divide-y divide-border">{items.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-1 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate">{item.title}</span>
      <Button size="sm" variant="ghost" className="h-7" onClick={() => onDecide(item, 'nothing')}>Nothing</Button>
      <Button size="sm" variant="ghost" className="h-7" onClick={() => onDecide(item, 'bookmarked')}>Bookmark</Button>
      <Button size="sm" variant="ghost" className="h-7" onClick={() => onDecide(item, 'Deep Research')}>Escalate to Deep Research</Button>
      <Button size="sm" variant="ghost" className="h-7" onClick={() => onDecide(item, 'Decision Support')}>Decide on this</Button>
    </li>)}</ul>
  </section>;
}
