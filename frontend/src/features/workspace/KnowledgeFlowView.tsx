// Knowledge flow overview: the stage diagram drawn live. Each stage shows what waits for it, what is in
// progress and what it handed on this week; arrows thicken with traffic; click a stage to open it.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Workflow } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { FLOW, STAGE_ENTRY, arrowLabel, type Handoff, type Stage } from './knowledgeFlow';
import { edgeTraffic, stageNumbers, stuckHandoffs } from './flowInsights';
import { useHandoffs } from './useHandoffs';
import { ToolPage } from './workspaceTools/ToolPage';
import { STAGE_GUIDES } from './plugins/stageGuides';

const ROWS: Stage[][] = [
  ['Awareness'],
  ['Exploration', 'Deep Research', 'Problem-Solving'],
  ['Decision Support'],
  ['Creation'],
  ['Externalization', 'Internalization'],
  ['Iteration'],
];

interface Line { key: string; d: string; width: number; label: string; count: number; back: boolean }

export function KnowledgeFlowView({ navigateView }: WorkspaceViewProps) {
  const flow = useHandoffs();
  const [topic, setTopic] = useState('');
  const topics = useMemo(() => [...new Set(flow.handoffs.map((item) => item.topic).filter((value): value is string => Boolean(value)))].sort(), [flow.handoffs]);
  const handoffs: Handoff[] = topic ? flow.handoffs.filter((item) => item.topic === topic) : flow.handoffs;
  const numbers = stageNumbers(handoffs);
  const traffic = edgeTraffic(handoffs);
  const stuck = stuckHandoffs(handoffs).length;
  const container = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<Stage, HTMLElement>());
  const [lines, setLines] = useState<Line[]>([]);
  const trafficKey = [...traffic.values()].join(',');

  useLayoutEffect(() => {
    const measure = () => {
      const box = container.current?.getBoundingClientRect();
      if (!box) return;
      const next: Line[] = [];
      for (const [from, targets] of Object.entries(FLOW) as [Stage, readonly Stage[]][]) for (const to of targets) {
        const a = nodes.current.get(from)?.getBoundingClientRect(); const b = nodes.current.get(to)?.getBoundingClientRect();
        if (!a || !b) continue;
        const count = traffic.get(`${from}>${to}`) ?? 0;
        const back = b.top < a.top - 4;
        const sameRow = Math.abs(a.top - b.top) < 4;
        let d: string;
        if (sameRow) {
          const left = a.left < b.left; const y = a.top + a.height / 2 - box.top;
          const x1 = (left ? a.right : a.left) - box.left; const x2 = (left ? b.left : b.right) - box.left;
          d = `M ${x1} ${y - 6} L ${x2} ${y - 6}`;
        } else if (back) {
          // Feedback loop: around the right edge of the diagram.
          const x1 = a.right - box.left; const y1 = a.top + a.height / 2 - box.top;
          const x2 = b.right - box.left; const y2 = b.top + b.height / 2 - box.top;
          const out = Math.max(x1, x2) + 40;
          d = `M ${x1} ${y1} C ${out} ${y1}, ${out} ${y2}, ${x2} ${y2}`;
        } else {
          const x1 = a.left + a.width / 2 - box.left; const y1 = a.bottom - box.top;
          const x2 = b.left + b.width / 2 - box.left; const y2 = b.top - box.top;
          const mid = (y1 + y2) / 2;
          d = `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
        }
        next.push({ key: `${from}>${to}`, d, width: 1.25 + Math.min(5, count), label: `${arrowLabel(from, to)}: ${count} this week`, count, back });
      }
      setLines(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
    // Remeasure when traffic changes; node refs are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trafficKey]);

  return <ToolPage title="Knowledge flow" icon={Workflow} wide
    description={`${handoffs.filter((item) => item.status === 'waiting').length} waiting · ${handoffs.filter((item) => item.status === 'taken').length} in progress${stuck ? ` · ${stuck} stuck for 4+ weeks` : ''}`}
    actions={topics.length > 0 ? <Select value={topic || 'all'} onValueChange={(value) => setTopic(value === 'all' ? '' : value)}>
      <SelectTrigger aria-label="Filter by topic" className="h-8 w-48"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="all">All topics</SelectItem>{topics.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
    </Select> : undefined}>
    {!flow.ready && <p className="text-sm text-muted-foreground">Loading the flow…</p>}
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_14rem]">
      <div ref={container} className="relative space-y-10 py-2 pr-14">
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          <defs><marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="hsl(var(--muted-foreground))" /></marker></defs>
          {lines.map((line) => <path key={line.key} d={line.d} fill="none" strokeLinecap="round" markerEnd="url(#flow-arrow)"
            stroke={line.count ? 'hsl(var(--primary))' : 'hsl(var(--border-strong))'} strokeOpacity={line.count ? 0.8 : 0.9} strokeWidth={line.width} strokeDasharray={line.back ? '4 4' : undefined}><title>{line.label}</title></path>)}
        </svg>
        {ROWS.map((row, index) => <div key={index} className="relative flex justify-center gap-6">
          {row.map((stage) => {
            const value = numbers[stage];
            return <button key={stage} type="button" ref={(element) => { if (element) nodes.current.set(stage, element); }} onClick={() => navigateView(STAGE_ENTRY[stage])}
              title={STAGE_GUIDES[stage]?.question}
              className={cn('relative z-10 w-44 rounded-lg border bg-card px-3 py-2 text-left shadow-sm transition-colors hover:border-primary', value.waiting ? 'border-primary/60' : 'border-border')}>
              <span className="block text-sm font-semibold">{stage}</span>
              <span className="mt-1 flex gap-3 text-xxs text-muted-foreground">
                <span className={cn(value.waiting && 'font-semibold text-primary')}>{value.waiting} waiting</span>
                <span>{value.active} active</span>
                <span>{value.movedOut} out</span>
              </span>
            </button>;
          })}
        </div>)}
      </div>
      <aside className="space-y-3 text-sm">
        <button type="button" ref={(element) => { if (element) nodes.current.set('Maintenance', element); }} onClick={() => navigateView(STAGE_ENTRY.Maintenance)}
          className="w-full rounded-lg border border-dashed border-border bg-card px-3 py-2 text-left hover:border-primary">
          <span className="block text-sm font-semibold">Maintenance</span>
          <span className="text-xxs text-muted-foreground">Runs alongside everything · {stuck} stuck handoffs</span>
        </button>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs font-semibold">This week</p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">{lines.filter((line) => line.count).sort((a, b) => b.count - a.count).map((line) => <li key={line.key}>{line.key.replace('>', ' → ')}: {line.count}</li>)}
            {!lines.some((line) => line.count) && <li>Nothing moved yet.</li>}</ul>
        </div>
        <p className="text-xxs text-muted-foreground">Waiting: handed to the stage, not taken yet. Active: taken, not finished. Out: handed on this week. Dashed arrows are the feedback loop.</p>
      </aside>
    </div>
  </ToolPage>;
}
