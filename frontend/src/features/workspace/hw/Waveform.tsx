import { useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/ui';
import { figure, small } from './format';
import type { Capture, Channel } from './hwApi';
import { edgesBefore, levelAt, type Frame } from './signals';

const W = 720, NAME = 88, ROW = 46, ANALOG = 110;
/** More edges than this in one picture would only be a filled bar. */
const MOST = 1500;

/** The channels of a recording under one time axis, with the decoded frames below them. */
export function Waveform({ capture, frames = [], marked }: { capture: Capture; frames?: readonly Frame[]; marked?: number | null }) {
  const [[from, to], setWindow] = useState<[number, number]>([0, capture.length_s]);
  const [pointer, setPointer] = useState<number | null>(null);
  const span = to - from, x = (at: number) => NAME + ((at - from) / span) * (W - NAME), end = capture.length_s;
  const show = (middle: number, wide: number) => { const size = Math.min(end, Math.max(end / 1e6, wide)), start = Math.min(end - size, Math.max(0, middle - size / 2)); setWindow([start, start + size]); };
  const tops: number[] = [];
  let height = 0;
  for (const one of capture.channels) { tops.push(height); height += one.digital ? ROW : ANALOG; }
  const inside = frames.filter((one) => one.to >= from && one.at <= to), lane = height;
  if (frames.length) height += 34;
  const shape = (one: Channel, top: number) => {
    if (one.digital) {
      const first = edgesBefore(one.edges, from), last = edgesBefore(one.edges, to), y = (level: number) => top + ROW - 10 - level * (ROW - 22);
      if (last - first > MOST) return <rect x={NAME} width={W - NAME} y={y(1)} height={y(0) - y(1)} className="fill-primary" fillOpacity={0.35} />;
      let level = levelAt(one, from), path = `M${NAME},${y(level)}`;
      for (let i = first; i < last; i += 1) { path += `H${x(one.edges[i])}`; level = level ? 0 : 1; path += `V${y(level)}`; }
      return <path d={`${path}H${W}`} fill="none" className="stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
    }
    const range = one.max - one.min || 1, y = (value: number) => top + ANALOG - 12 - ((value - one.min) / range) * (ANALOG - 26);
    const seen = one.columns.filter(([at]) => at >= from - span / 50 && at <= to + span / 50);
    return <><path d={`M${seen.map(([at,, high]) => `${x(at)},${y(high)}`).join('L')}L${[...seen].reverse().map(([at, low]) => `${x(at)},${y(low)}`).join('L')}Z`} className="fill-primary stroke-primary" fillOpacity={0.25} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <text x={NAME - 6} y={y(one.max) + 4} textAnchor="end" className="fill-muted-foreground text-xxs">{figure(one.max)}</text><text x={NAME - 6} y={y(one.min) + 4} textAnchor="end" className="fill-muted-foreground text-xxs">{figure(one.min)}</text></>;
  };
  const at = pointer === null ? null : from + pointer * span;
  const reading = (one: Channel, when: number) => { if (one.digital) return String(levelAt(one, when)); const near = one.columns.reduce((best, each) => (Math.abs(each[0] - when) < Math.abs(best[0] - when) ? each : best), one.columns[0]); return figure((near[1] + near[2]) / 2); };
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-xs tabular-nums text-muted-foreground">{at === null ? `${small(from, 's')} to ${small(to, 's')}` : `${small(at, 's')}: ${capture.channels.map((one) => `${one.name} ${reading(one, at)}`).join(' · ')}`}</p>
        {([['Earlier', ChevronLeft, () => show((from + to) / 2 - span / 2, span)], ['Later', ChevronRight, () => show((from + to) / 2 + span / 2, span)], ['Zoom out', ZoomOut, () => show((from + to) / 2, span * 4)], ['Zoom in', ZoomIn, () => show(marked ?? (from + to) / 2, span / 4)]] as const).map(([label, Icon, act]) =>
          <Button key={label} type="button" size="icon" variant="ghost" className="size-8" aria-label={label} onClick={act}><Icon className="size-4" aria-hidden="true" /></Button>)}
      </div>
      <svg role="img" aria-label={`Recording of ${capture.channels.map((one) => one.name).join(', ')}`} viewBox={`0 0 ${W} ${height + 18}`} className="h-auto w-full" onPointerLeave={() => setPointer(null)}
        onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(), part = (((event.clientX - box.left) / box.width) * W - NAME) / (W - NAME); setPointer(part >= 0 && part <= 1 ? part : null); }}>
        <defs><clipPath id="waveform"><rect x={NAME} y={0} width={W - NAME} height={height + 18} /></clipPath></defs>
        {capture.channels.map((one, index) => <g key={index}><line x1={0} x2={W} y1={tops[index]} y2={tops[index]} className="stroke-border" /><text x={0} y={tops[index] + (one.digital ? ROW : ANALOG) / 2 + 4} className="fill-foreground text-xs">{one.name.length > 12 ? `${one.name.slice(0, 11)}…` : one.name}</text><g clipPath="url(#waveform)">{shape(one, tops[index])}</g></g>)}
        {frames.length > 0 && <g><line x1={0} x2={W} y1={lane} y2={lane} className="stroke-border" /><text x={0} y={lane + 21} className="fill-foreground text-xs">Decoded</text><g clipPath="url(#waveform)">{inside.slice(0, 400).map((one, index) => { const left = x(one.at), wide = Math.max(2, x(one.to) - left); return <g key={index}><title>{one.text}{one.error ? `: ${one.error}` : ''}</title><rect x={left} y={lane + 8} width={wide} height={20} rx={3} className={one.error ? 'fill-destructive/20 stroke-destructive' : 'fill-muted stroke-border-strong'} />
          {wide > one.text.length * 6.5 + 6 && <text x={left + wide / 2} y={lane + 22} textAnchor="middle" className="fill-foreground text-xxs">{one.text}</text>}</g>; })}</g></g>}
        {marked !== null && marked !== undefined && marked >= from && marked <= to && <line x1={x(marked)} x2={x(marked)} y1={0} y2={height} className="stroke-foreground" strokeDasharray="4 3" />}
        {pointer !== null && <line x1={NAME + pointer * (W - NAME)} x2={NAME + pointer * (W - NAME)} y1={0} y2={height} className="stroke-foreground" strokeOpacity={0.4} />}
        {[0, 0.5, 1].map((part) => <text key={part} x={NAME + part * (W - NAME)} y={height + 14} textAnchor={part === 0 ? 'start' : part === 1 ? 'end' : 'middle'} className="fill-muted-foreground text-xxs">{small(from + part * span, 's')}</text>)}
      </svg>
    </div>
  );
}
