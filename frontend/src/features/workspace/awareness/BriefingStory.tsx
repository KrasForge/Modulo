import { BookmarkPlus, Check, Compass, ExternalLink, Library, MoreHorizontal, Radar, Telescope, Undo2, Wrench } from 'lucide-react';
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui';
import { arrowLabel, type Stage } from '../knowledgeFlow';
import { decodeEntities, originOf, type DedupedStory } from './dedupe';
import type { Signal } from './model';
import { ago, excerpt } from './triage';

export type Decision = 'done' | 'restore' | 'later' | 'explore-now' | Stage;
const OPEN_LABEL: Record<Signal['source'], string> = { Feeds: 'Open in Feeds', Newsletters: 'Open in Newsletters', 'Page change': 'Open in Watched pages' };

/**
 * One story of the briefing. `lead` opens the radar, `story` is a radar entry with labelled actions,
 * `line` is a compact row for skimming headlines and the digest.
 */
export function BriefingStory({ story, size, reviewed, reason, watching, showOrigin = true, disabled, flowReady, onDecide, navigateView }: {
  story: DedupedStory; size: 'lead' | 'story' | 'line'; reviewed: boolean; reason?: string; watching: string[]; showOrigin?: boolean;
  disabled: boolean; flowReady: boolean; onDecide: (decision: Decision) => void; navigateView: (id: string) => void;
}) {
  const first = story.signals[0];
  const title = decodeEntities(story.title);
  const text = excerpt(story);
  const line = size === 'line';
  const meta = [showOrigin && originOf(first), first.date && ago(first.date)].filter(Boolean).join(' · ');
  const Heading = line ? 'h3' : 'h2';
  const finish = <Button size={line ? 'icon-sm' : 'sm'} variant={line ? 'ghost' : 'outline'} disabled={disabled} title={line ? (reviewed ? 'Restore' : 'Done') : undefined}
    aria-label={`${reviewed ? 'Restore' : 'Done'}: ${title}`} onClick={() => onDecide(reviewed ? 'restore' : 'done')}>{reviewed ? <Undo2 /> : <Check />}{!line && (reviewed ? 'Restore' : 'Done')}</Button>;
  const later = first.url && !reviewed && <Button size={line ? 'icon-sm' : 'sm'} variant="ghost" disabled={disabled} title={line ? 'Read later' : undefined}
    aria-label={`Read later: ${title}`} onClick={() => onDecide('later')}><BookmarkPlus />{!line && 'Read later'}</Button>;
  const menu = <DropdownMenu>
    <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" disabled={disabled} title="More" aria-label={`More for ${title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {!reviewed && <>
        {line && <DropdownMenuItem disabled={!flowReady} onSelect={() => onDecide('Exploration')}><Compass />{arrowLabel('Awareness', 'Exploration')}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => onDecide('explore-now')}><Telescope />Explore now</DropdownMenuItem>
        <DropdownMenuItem disabled={!flowReady} onSelect={() => onDecide('Deep Research')}><Library />{arrowLabel('Awareness', 'Deep Research')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!flowReady} onSelect={() => onDecide('Problem-Solving')}><Wrench />{arrowLabel('Awareness', 'Problem-Solving')}</DropdownMenuItem>
        <DropdownMenuSeparator />
      </>}
      {[...new Map(story.signals.map((signal) => [signal.route, signal.source]))].map(([route, source]) =>
        <DropdownMenuItem key={route} onSelect={() => navigateView(route)}><ExternalLink />{OPEN_LABEL[source]}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;

  const actions = <div className={cn('mt-3 flex shrink-0 flex-wrap items-center gap-1', size === 'story' && 'lg:mt-0')}>
    {finish}{later}
    {!reviewed && <Button size="sm" variant="ghost" disabled={disabled || !flowReady} aria-label={`Flag for Exploration: ${title}`} onClick={() => onDecide('Exploration')}><Compass />Flag</Button>}
    {menu}
  </div>;

  return <li data-story={story.key} tabIndex={-1} className={cn('px-2 outline-none focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
    line ? 'flex items-start gap-3 rounded-md py-2.5' : size === 'story' ? 'py-4 lg:flex lg:items-start lg:gap-6' : 'py-5', reviewed && 'opacity-60')}>
    <div className="min-w-0 flex-1">
      {!line && <p className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{originOf(first)}</span>
        {first.date && <span>{ago(first.date)}</span>}
        {reason && <span className="inline-flex items-center gap-1"><Radar className="size-3 text-primary" aria-hidden="true" /><span>{reason}</span></span>}
        {watching.length > 0 && <span className="text-primary">Watching: {watching.join(', ')}</span>}
      </p>}
      <Heading className={cn('text-pretty break-words', size === 'lead' ? 'text-xl font-semibold leading-snug' : size === 'story' ? 'text-base font-semibold leading-snug' : 'text-sm font-medium leading-snug')}>
        {first.url ? <a data-story-link className="hover:underline" href={first.url} target="_blank" rel="noreferrer">{title}</a> : title}
      </Heading>
      {line && <p className="mt-0.5 truncate text-xs text-muted-foreground">
        {meta}
        {watching.length > 0 && <span className="text-primary">{meta && ' · '}Watching: {watching.join(', ')}</span>}
        {text && <span className="hidden sm:inline">{(meta || watching.length > 0) && ' · '}{text}</span>}
      </p>}
      {!line && text && <p className={cn('mt-1.5 max-w-prose text-sm leading-relaxed text-muted-foreground', size === 'lead' ? 'line-clamp-4' : 'line-clamp-2')}>{text}</p>}
      {story.coverage.length > 0 && <details className="mt-1.5 text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Also covered by {(story.extraSources.length ? story.extraSources : [...new Set(story.coverage.map(originOf))]).join(', ')}</summary>
        <ul className="mt-1.5 space-y-1 pl-4">{story.coverage.map((signal) => <li key={signal.id}>
          <span className="text-muted-foreground">{originOf(signal)}: </span>{signal.url ? <a className="hover:underline" href={signal.url} target="_blank" rel="noreferrer">{decodeEntities(signal.title)}</a> : decodeEntities(signal.title)}
        </li>)}</ul>
      </details>}
      {size === 'lead' && actions}
    </div>
    {size === 'story' && actions}
    {line && <div className="flex shrink-0 items-center gap-0.5 coarse:gap-3">{later}{menu}{finish}</div>}
  </li>;
}
