import { useState, type ReactNode } from 'react';
import { cn, Collapsible, CollapsibleContent, CollapsibleTrigger, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { BOTTOM, ceiling, H, LEFT, px, py, RIGHT, TOP, W } from './chartScale';

/** Small charts in the colours of the theme. Each has a readout for the pointer and a table for everybody else. */
export function AsTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:underline">Show as a table</CollapsibleTrigger>
      <CollapsibleContent className="max-h-64 overflow-auto">
        <Table><TableHeader><TableRow>{head.map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map((row, index) => <TableRow key={index}>{row.map((cell, at) => <TableCell key={at} className="tabular-nums">{cell}</TableCell>)}</TableRow>)}</TableBody></Table>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function Frame({ label, high, formatY, ticks, children, onMove, onLeave, compact }: { /** For a narrow place, where the plot is drawn at half its size. */ compact?: boolean; label: string; high: number; formatY: (value: number) => string; ticks: { x: number; text: string }[]; children: ReactNode; onMove?: (x: number) => void; onLeave?: () => void }) {
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" onPointerLeave={onLeave}
      onPointerMove={onMove && ((event) => { const box = event.currentTarget.getBoundingClientRect(); onMove(((event.clientX - box.left) / box.width) * W); })}>
      {[0, 0.5, 1].map((part) => <g key={part}>
        <line x1={LEFT} x2={W - RIGHT} y1={py(high * part, high)} y2={py(high * part, high)} className="stroke-border" strokeWidth={1} />
        <text x={LEFT - 6} y={py(high * part, high) + 3} textAnchor="end" className={cn('fill-muted-foreground', compact ? 'text-xl' : 'text-xxs')}>{formatY(high * part)}</text>
      </g>)}
      {ticks.map((tick, index) => <text key={index} x={tick.x} y={H - 8} textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'} className={cn('fill-muted-foreground', compact ? 'text-xl' : 'text-xxs')}>{tick.text}</text>)}
      {children}
    </svg>
  );
}

export interface Series { name: string; values: number[]; /** Strength of the one hue, from 0 to 1. */ strength: number; dashed?: boolean }

export function Legend({ series, area }: { series: readonly Series[]; area?: boolean }) {
  return <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">{series.map((one) => <li key={one.name} className="flex items-center gap-1.5">
    <span aria-hidden="true" className={cn(area ? 'size-2.5 rounded-sm bg-primary' : cn('w-4 border-t-2 border-primary', one.dashed && 'border-dashed'))} style={{ opacity: one.strength }} />{one.name}</li>)}</ul>;
}

/** Lines, or bands on top of each other. */
export function TimeChart({ label, x, series, stacked, formatX, formatY = String, unit }: { label: string; x: number[]; series: Series[]; stacked?: boolean; formatX: (value: number) => string; formatY?: (value: number) => string; unit: string }) {
  const [at, setAt] = useState<number | null>(null);
  if (!x.length) return null;
  const range = [x[0], x.length > 1 ? x[x.length - 1] : x[0] + 1] as const;
  const tops: number[][] = [];
  series.forEach((one, index) => tops.push(one.values.map((value, i) => value + (stacked && index ? tops[index - 1][i] : 0))));
  const high = ceiling(tops.flat());
  const line = (values: number[]) => values.map((value, i) => `${i ? 'L' : 'M'}${px(x[i], range)},${py(value, high)}`).join('');
  const back = (index: number) => x.map((_, i) => x.length - 1 - i).map((i) => `L${px(x[i], range)},${py(index ? tops[index - 1][i] : 0, high)}`).join('');
  const nearest = (point: number) => x.reduce((best, value, i) => (Math.abs(px(value, range) - point) < Math.abs(px(x[best], range) - point) ? i : best), 0);
  const middle = x[Math.floor(x.length / 2)];
  const shown = at ?? x.length - 1;
  return (
    <div>
      <Legend series={series} area={stacked} />
      <p aria-live="off" className="text-xs tabular-nums">{formatX(x[shown])}: {series.map((one) => `${one.name} ${formatY(one.values[shown])}`).join(' · ')}</p>
      <Frame label={label} high={high} formatY={formatY} onMove={(point) => setAt(nearest(point))} onLeave={() => setAt(null)}
        ticks={x.length > 2 ? [x[0], middle, x[x.length - 1]].map((value) => ({ x: px(value, range), text: formatX(value) })) : [{ x: LEFT, text: formatX(x[0]) }]}>
        {series.map((one, index) => stacked
          ? <path key={one.name} d={`${line(tops[index])}${back(index)}Z`} className="fill-primary stroke-background" strokeWidth={1} fillOpacity={one.strength} />
          : <path key={one.name} d={line(tops[index])} className="stroke-primary" fill="none" strokeWidth={2} strokeOpacity={one.strength} strokeDasharray={one.dashed ? '6 4' : undefined} />)}
        {at !== null && <line x1={px(x[at], range)} x2={px(x[at], range)} y1={TOP} y2={H - BOTTOM} className="stroke-foreground" strokeOpacity={0.4} />}
      </Frame>
      <AsTable head={['Date', ...series.map((one) => `${one.name} (${unit})`)]} rows={x.map((value, i) => [formatX(value), ...series.map((one) => formatY(one.values[i]))])} />
    </div>
  );
}

export interface Dot { id: string; x: number; y: number; name: string; strong?: boolean }
export function DotChart({ label, dots, lines, formatX, formatY }: { label: string; dots: Dot[]; lines: { y: number; name: string }[]; formatX: (value: number) => string; formatY: (value: number) => string }) {
  const [over, setOver] = useState<Dot | null>(null);
  if (!dots.length) return null;
  const xs = dots.map((dot) => dot.x), range = [Math.min(...xs), Math.max(...xs) + (Math.min(...xs) === Math.max(...xs) ? 1 : 0)] as const;
  const high = ceiling([...dots.map((dot) => dot.y), ...lines.map((line) => line.y)]);
  return (
    <div>
      <p className="h-4 truncate text-xs tabular-nums">{over ? `${over.name}: ${formatY(over.y)}, ${formatX(over.x)}` : lines.map((line) => `${line.name} ${formatY(line.y)}`).join(' · ')}</p>
      <Frame label={label} high={high} formatY={formatY} onLeave={() => setOver(null)} ticks={[...new Set(xs.length > 1 ? [range[0], range[1]] : [range[0]])].map((value) => ({ x: px(value, range), text: formatX(value) }))}>
        {lines.map((line) => <g key={line.name}><line x1={LEFT} x2={W - RIGHT} y1={py(line.y, high)} y2={py(line.y, high)} className="stroke-muted-foreground" strokeDasharray="4 4" /><text x={W - RIGHT} y={py(line.y, high) - 4} textAnchor="end" className="fill-muted-foreground text-xxs">{line.name}</text></g>)}
        {dots.map((dot) => <g key={dot.id} onPointerEnter={() => setOver(dot)}>
          <circle cx={px(dot.x, range)} cy={py(dot.y, high)} r={12} fill="transparent" />
          <circle cx={px(dot.x, range)} cy={py(dot.y, high)} r={4.5} className={cn('stroke-background', dot.strong ? 'fill-destructive' : 'fill-primary')} strokeWidth={2} /></g>)}
      </Frame>
      <AsTable head={['Package', 'Date', 'Time']} rows={dots.map((dot) => [dot.name, formatX(dot.x), formatY(dot.y)])} />
    </div>
  );
}

export function BarChart({ label, bars, formatY, marks = [], unit }: { label: string; bars: { name: string; value: number }[]; formatY: (value: number) => string; marks?: { index: number; name: string }[]; unit: string }) {
  const [over, setOver] = useState<number | null>(null);
  if (!bars.length) return null;
  const high = ceiling(bars.map((bar) => bar.value)), width = (W - LEFT - RIGHT) / bars.length;
  return (
    <div>
      <p className="h-4 text-xs tabular-nums">{over !== null ? `${bars[over].name}: ${formatY(bars[over].value)}` : ''}</p>
      <Frame label={label} high={high} formatY={formatY} onLeave={() => setOver(null)} ticks={(bars.length > 1 ? [0, bars.length - 1] : [0]).map((index) => ({ x: LEFT + index * width + (index ? width : 0), text: bars[index].name }))}>
        {bars.map((bar, index) => <g key={bar.name} onPointerEnter={() => setOver(index)}>
          <rect x={LEFT + index * width} y={TOP} width={width} height={H - TOP - BOTTOM} fill="transparent" />
          <rect x={LEFT + index * width + Math.min(1, width / 6)} width={Math.min(28, Math.max(1, width - Math.min(2, width / 3)))} y={py(bar.value, high)} height={Math.max(0, H - BOTTOM - py(bar.value, high))} rx={Math.min(3, width / 4)} className="fill-primary" fillOpacity={over === null || over === index ? 0.85 : 0.4} /></g>)}
        {marks.map((mark) => <g key={mark.name}><line x1={LEFT + (mark.index + 0.5) * width} x2={LEFT + (mark.index + 0.5) * width} y1={TOP} y2={H - BOTTOM} className="stroke-foreground" strokeDasharray="3 3" /><text x={LEFT + (mark.index + 0.5) * width + 3} y={TOP + 8} className="fill-foreground text-xxs">{mark.name}</text></g>)}
      </Frame>
      <AsTable head={['', unit]} rows={bars.map((bar) => [bar.name, formatY(bar.value)])} />
    </div>
  );
}
