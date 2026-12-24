import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { FieldView } from '@/vendor/chora';
import { PictureFrame } from './PictureFrame';
import { number } from './number';
import { useGestures, useStage } from './useStage';

const PARTS = 8;

export function FieldPicture({ label, size, values, fallback }: { label: string; size: [number, number]; values: Float32Array; fallback?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { view, error } = useStage(canvas, (element, shaders, theme) => new FieldView(element, shaders, { theme }));
  const [cell, setCell] = useState<{ x: number; y: number; value: number } | null>(null);
  const [width, height] = size;
  useEffect(() => { view?.setField([width, height], values); setCell(null); }, [view, width, height, values]);
  useGestures(canvas, {
    drag: (dx, dy) => view?.pan(dx, dy),
    zoom: (factor, x, y) => view?.zoom(factor, x, y),
    tap: (x, y) => setCell(view?.pick(x, y) ?? null),
  });
  const ends = useMemo(() => {
    let [low, high] = [0, 0];
    values.forEach((v, i) => { if (v < values[low]) low = i; if (v > values[high]) high = i; });
    return [low, high].map((i) => ({ x: i % width, y: Math.floor(i / width), value: values[i] }));
  }, [values, width]);
  // The highest value in each of up to 8 x 8 parts, upper row first, as in the picture.
  const parts = useMemo(() => {
    const [across, up] = [Math.min(PARTS, width), Math.min(PARTS, height)];
    const out = Array.from({ length: up }, () => new Array<number>(across).fill(-Infinity));
    values.forEach((v, i) => {
      const row = up - 1 - Math.floor((Math.floor(i / width) * up) / height);
      const column = Math.floor(((i % width) * across) / width);
      out[row][column] = Math.max(out[row][column], v);
    });
    return out;
  }, [values, width, height]);
  const move = (dx: number, dy: number) => {
    const x = Math.min(width - 1, Math.max(0, (cell?.x ?? ends[1].x) + dx));
    const y = Math.min(height - 1, Math.max(0, (cell?.y ?? ends[1].y) + dy));
    setCell({ x, y, value: values[y * width + x] });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => move(-step, 0), ArrowRight: () => move(step, 0), ArrowUp: () => move(0, step), ArrowDown: () => move(0, -step),
      '+': () => view?.zoom(1.5), '=': () => view?.zoom(1.5), '-': () => view?.zoom(1 / 1.5), 0: () => view?.fit(),
    };
    if (!event.ctrlKey && !event.metaKey && !event.altKey && keys[event.key]) { event.preventDefault(); keys[event.key](); }
  };
  const [low, high] = ends;
  return (
    <PictureFrame
      label={label} error={error} fallback={fallback}
      status={`${width} by ${height} cells, from ${number(low.value)} (light) to ${number(high.value)} (dark). ${cell ? `Cell ${cell.x}, ${cell.y}: ${number(cell.value)}.` : 'Select a cell to read its value.'}`}
      controls={<>
        <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => view?.zoom(1 / 1.5)}><Minus /></Button>
        <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => view?.zoom(1.5)}><Plus /></Button>
        <Button size="icon" variant="ghost" aria-label="Show everything" title="Show everything" onClick={() => view?.fit()}><Maximize2 /></Button>
      </>}
      canvas={<canvas
        ref={canvas} role="application" tabIndex={0} aria-roledescription="field" aria-label={`${label}. Arrow keys go from cell to cell, plus and minus zoom, 0 shows everything.`} onKeyDown={onKeyDown}
        className="block h-96 w-full touch-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      />}
      table={() => (
        <Table>
          <caption className="p-2 text-left text-sm text-muted-foreground">Highest value in each part. Lowest cell: {low.x}, {low.y}; highest cell: {high.x}, {high.y}.</caption>
          <TableHeader><TableRow><TableHead scope="col">Rows from the top</TableHead>{parts[0].map((_, i) => <TableHead scope="col" key={i}>{Math.floor((i * width) / parts[0].length)}+</TableHead>)}</TableRow></TableHeader>
          <TableBody>{parts.map((row, i) => <TableRow key={i}><TableHead scope="row">{i + 1}</TableHead>{row.map((v, k) => <TableCell key={k}>{number(v)}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      )}
    />
  );
}
