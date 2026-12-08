// Pieces of the Topic Watchlists page: the 14-day activity strip and a mention with its keywords marked.
import { Check } from 'lucide-react';
import { Button, cn } from '@/ui';
import { HandOffMenu } from '../FlowControls';
import { ACTIVITY_DAYS, type Mention } from './watchActivity';
import { excerpt, highlight, readable } from './watchMatch';
import { ago, withoutClosing } from './triage';

/** Mentions per day, today on the right. Empty days keep a baseline so gaps stay readable. */
export function ActivityStrip({ days, tall }: { days: number[]; tall?: boolean }) {
  const max = Math.max(1, ...days);
  const total = days.reduce((sum, count) => sum + count, 0);
  const label = (index: number) => { const date = new Date(); date.setDate(date.getDate() - (ACTIVITY_DAYS - 1 - index)); return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
  return <div>
    <div role="img" aria-label={`${total} ${total === 1 ? 'mention' : 'mentions'} in the last ${ACTIVITY_DAYS} days`} className={cn('flex items-end gap-0.5', tall ? 'h-16' : 'h-8')}>
      {days.map((count, index) => <span key={index} title={`${label(index)}: ${count}`} className="flex h-full flex-1 items-end">
        <span className={cn('w-full rounded-sm', count ? 'bg-primary' : 'bg-border')} style={{ height: count ? `${Math.max(20, (count / max) * 100)}%` : '2px' }} />
      </span>)}
    </div>
    <div className="mt-1 flex justify-between text-xxs text-muted-foreground" aria-hidden="true"><span>{ACTIVITY_DAYS} days</span><span>today</span></div>
  </div>;
}

export function Marked({ text, terms }: { text: string; terms: string[] }) {
  return <>{highlight(text, terms).map((piece, index) => piece.hit
    ? <mark key={index} className="rounded-sm bg-warning/25 px-0.5 text-foreground">{piece.text}</mark> : piece.text)}</>;
}

export function MentionRow({ mention, topic, navigateView, onSeen, disabled }: {
  mention: Mention; topic: string; navigateView: (id: string) => void; onSeen: () => void; disabled: boolean;
}) {
  const { story, terms, isNew } = mention;
  // Show the coverage that contains the keyword, not just the first one.
  const signal = story.signals.find((item) => highlight(`${readable(item.title)}\n${readable(item.body)}`, terms).some((piece) => piece.hit)) ?? story.signals[0];
  const title = <Marked text={readable(signal.title)} terms={terms} />;
  const opened = () => { if (isNew && !disabled) onSeen(); };
  const body = excerpt(withoutClosing(readable(signal.body), readable(signal.title)), terms);
  const filed = story.signals.every((item) => item.filed) ? signal.filed : undefined;
  return <li className="flex items-start gap-3 py-3">
    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', isNew ? 'bg-primary' : 'bg-transparent')}>{isNew && <span className="sr-only">New</span>}</span>
    <div className="min-w-0 flex-1">
      <h3 className={cn('text-sm leading-snug', isNew ? 'font-semibold' : 'font-medium text-muted-foreground')}>
        {signal.url ? <a className="hover:underline" href={signal.url} target="_blank" rel="noreferrer" onClick={opened} onAuxClick={opened}>{title}</a>
          : <button type="button" className="text-left hover:underline" onClick={() => { opened(); navigateView(signal.route); }}>{title}</button>}
      </h3>
      {body && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground"><Marked text={body} terms={terms} /></p>}
      <p className="mt-1 text-xs text-muted-foreground">{[signal.origin ?? signal.source, mention.time ? ago(new Date(mention.time).toISOString()) : '', filed ?? ''].filter(Boolean).join(' · ')}</p>
    </div>
    <div className="flex shrink-0 items-center">
      {isNew && <Button size="sm" variant="ghost" className="h-7 px-2" disabled={disabled} onClick={onSeen} aria-label={`Mark seen: ${readable(signal.title)}`} title="Mark seen"><Check /></Button>}
      <HandOffMenu from="Awareness" origin="watchlist" label="" className="h-7 px-2" onSent={opened}
        item={{ title: story.title, url: signal.url || undefined, note: signal.body.slice(0, 600), kind: 'story', topic }} />
    </div>
  </li>;
}
