import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Maximize2, Minus, Plus } from 'lucide-react';
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { TimelineView, describe, type Timeline } from '@/vendor/chora';
import { PictureFrame } from './PictureFrame';
import { number } from './number';
import { useGestures, useStage } from './useStage';

const AROUND = 10;

export function TimelinePicture({ label, timeline, tick: given, onTick, fallback }: {
  label: string; timeline: Timeline; tick?: number; onTick?: (tick: number) => void; fallback?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { view, error } = useStage(canvas, (element, shaders, theme) => new TimelineView(element, shaders, { theme }));
  const [own, setOwn] = useState(0);
  const last = timeline.length - 1;
  const tick = Math.min(last, Math.max(0, given ?? own));
  const go = useCallback((to: number) => {
    const next = Math.min(last, Math.max(0, Math.round(to)));
    setOwn(next);
    onTick?.(next);
  }, [last, onTick]);

  useEffect(() => { view?.setTimeline(timeline); }, [view, timeline]);
  useEffect(() => { view?.setTick(tick); }, [view, tick, timeline]);
  useGestures(canvas, {
    drag: (dx, _dy, x, shift) => { if (shift) view?.pan(dx); else if (view) go(view.toTick(x)); },
    zoom: (factor, x) => view?.zoom(factor, x),
    tap: (x) => { if (view) go(view.toTick(x)); },
  });

  const far = Math.max(1, Math.round(last / 20));
  const keys: Record<string, () => void> = {
    ArrowLeft: () => go(tick - 1), ArrowDown: () => go(tick - 1), ArrowRight: () => go(tick + 1), ArrowUp: () => go(tick + 1),
    PageDown: () => go(tick - far), PageUp: () => go(tick + far), Home: () => go(0), End: () => go(last),
    '+': () => view?.zoom(1.5), '=': () => view?.zoom(1.5), '-': () => view?.zoom(1 / 1.5), 0: () => view?.show(0, last),
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const act = event.ctrlKey || event.metaKey || event.altKey ? undefined : keys[event.key];
    if (act) { event.preventDefault(); act(); }
  };

  const here = useMemo(() => describe(timeline, tick), [timeline, tick]);
  const sentence = [here.where, ...here.values.slice(0, 6).map((v) => `${v.name} ${number(v.value)}${v.unit ? ` ${v.unit}` : ''}`),
    ...here.events.slice(0, 3).map((e) => `${e.lane}: ${e.label}`)].join(', ');
  const from = Math.max(0, Math.min(last - 2 * AROUND, tick - AROUND));
  const button = (name: string, icon: ReactNode, act: () => void, disabled = false) =>
    <Button size="icon" variant="ghost" aria-label={name} title={name} disabled={disabled} onClick={act}>{icon}</Button>;

  return (
    <PictureFrame
      label={label} error={error} fallback={fallback} status={sentence}
      controls={<>
        {button('To the start', <ChevronsLeft />, () => go(0), tick === 0)}
        {button('One step back', <ChevronLeft />, () => go(tick - 1), tick === 0)}
        {button('One step forward', <ChevronRight />, () => go(tick + 1), tick === last)}
        {button('To the end', <ChevronsRight />, () => go(last), tick === last)}
        {timeline.marks.length > 0 && <Button size="sm" variant="outline" onClick={() => go(timeline.marks[0])}>To the failure</Button>}
        {button('Zoom out', <Minus />, () => view?.zoom(1 / 1.5))}
        {button('Zoom in', <Plus />, () => view?.zoom(1.5))}
        {button('Show everything', <Maximize2 />, () => view?.show(0, last))}
      </>}
      canvas={<canvas
        ref={canvas} role="slider" tabIndex={0} aria-label={`Position in ${label}`} aria-valuemin={0} aria-valuemax={last} aria-valuenow={tick} aria-valuetext={sentence}
        aria-orientation="horizontal" onKeyDown={onKeyDown}
        className="block h-72 w-full cursor-ew-resize touch-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      />}
      table={() => (
        <Table>
          <TableHeader><TableRow><TableHead scope="col">Position</TableHead>{timeline.series.map((s) => <TableHead scope="col" key={s.name}>{s.name}{s.unit && ` (${s.unit})`}</TableHead>)}{timeline.events.length > 0 && <TableHead scope="col">Events</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {Array.from({ length: Math.min(last + 1, 2 * AROUND + 1) }, (_, i) => from + i).map((position) => {
              const row = describe(timeline, position);
              return (
                <TableRow key={position} aria-current={position === tick ? 'true' : undefined} className={position === tick ? 'font-semibold' : undefined}>
                  <TableCell>{row.where}</TableCell>
                  {row.values.map((v) => <TableCell key={v.name}>{number(v.value)}</TableCell>)}
                  {timeline.events.length > 0 && <TableCell>{row.events.map((e) => `${e.lane}: ${e.label}${e.bad ? ' (problem)' : ''}`).join('; ')}</TableCell>}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    />
  );
}
