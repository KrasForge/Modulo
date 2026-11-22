// Knowledge flow controls: the Hand-off menu on records and stories, and the Incoming panel per stage.
import { useState } from 'react';
import { ArrowRight, Check, Inbox, Send, X } from 'lucide-react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  Popover, PopoverContent, PopoverTrigger, cn, type ButtonProps,
} from '@/ui';
import { FLOW, arrowLabel, isStale, waitingFor, type Handoff, type Stage } from './knowledgeFlow';
import { takeRoute } from './flowRoutes';
import { useFlowSend, type FlowItem } from './useFlowSend';

const age = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`; };

/** Menu listing only the stages this one may hand off to, with what each arrow means. */
export function HandOffMenu({ from, item, origin, onSent, label = 'Hand off', size = 'sm', variant = 'ghost', className }: {
  from: Stage; item: FlowItem; origin: string; onSent?: (to: Stage) => void; label?: string; size?: ButtonProps['size']; variant?: ButtonProps['variant']; className?: string;
}) {
  const { ready, send } = useFlowSend();
  const [sent, setSent] = useState<Stage>();
  const [error, setError] = useState('');
  const targets = FLOW[from];
  if (!targets.length) return null;
  if (sent) return <span className="flex items-center gap-1 text-xs text-success"><Check className="size-3" />{arrowLabel(from, sent)}</span>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button size={size} variant={variant} className={className} disabled={!ready} title={error || (label ? undefined : 'Hand off to another stage')} aria-label={label || 'Hand off to another stage'}><Send />{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuLabel className="text-xs">From {from} to…</DropdownMenuLabel>
      <DropdownMenuSeparator />
      {targets.map((to) => <DropdownMenuItem key={to} onSelect={() => void send(from, to, item, origin).then(() => { setSent(to); onSent?.(to); }).catch((cause) => setError(String(cause)))}>
        <span className="flex flex-col"><span>{arrowLabel(from, to)}</span><span className="text-xxs text-muted-foreground">→ {to}</span></span>
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** "N incoming" for a stage: take over, send on along the flow, or drop. */
export function IncomingButton({ stage, onOpen }: { stage: Stage; onOpen: (route: string) => void }) {
  const { ready, flow, send } = useFlowSend();
  const waiting = waitingFor(flow.handoffs, stage);
  if (!ready || !waiting.length) return null;
  const take = async (handoff: Handoff) => { await flow.update(handoff.id, { status: 'taken' }); onOpen(takeRoute(handoff)); };
  const sendOn = async (handoff: Handoff, to: Stage) => {
    await send(stage, to, { title: handoff.title, url: handoff.url, note: handoff.note, selection: handoff.selection, ref: handoff.ref, kind: handoff.kind, topic: handoff.topic }, `${stage.toLowerCase()} queue`);
    await flow.update(handoff.id, { status: 'sent', outcome: `Sent to ${to}` });
  };
  return <Popover>
    <PopoverTrigger asChild><button type="button" className="flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 font-medium text-primary hover:bg-primary/25"><Inbox className="size-3" />{waiting.length} incoming</button></PopoverTrigger>
    <PopoverContent align="start" className="w-[26rem] p-0">
      <p className="border-b border-border px-3 py-2 text-xs font-semibold">Incoming to {stage}</p>
      <ul className="max-h-96 divide-y divide-border overflow-y-auto">{waiting.map((handoff) => <li key={handoff.id} className="space-y-1 px-3 py-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium leading-snug">{handoff.url ? <a href={handoff.url} target="_blank" rel="noreferrer" className="hover:underline">{handoff.title}</a> : handoff.title}</p>
            <p className={cn('text-xxs text-muted-foreground', isStale(handoff) && 'text-warning')}>from {handoff.from} · {handoff.origin}{handoff.topic ? ` · ${handoff.topic}` : ''} · {age(handoff.createdAt)}</p>
            {(handoff.selection || handoff.note) && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{handoff.selection || handoff.note}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" className="h-7" onClick={() => void take(handoff)}><ArrowRight />Take</Button>
          {FLOW[stage].map((to) => <Button key={to} size="sm" variant="ghost" className="h-7" onClick={() => void sendOn(handoff, to)}>{arrowLabel(stage, to)}</Button>)}
          <Button size="sm" variant="ghost" className="ml-auto h-7 text-muted-foreground" aria-label={`Drop ${handoff.title}`} onClick={() => void flow.update(handoff.id, { status: 'dropped', outcome: 'Dropped' })}><X /></Button>
        </div>
      </li>)}</ul>
    </PopoverContent>
  </Popover>;
}
