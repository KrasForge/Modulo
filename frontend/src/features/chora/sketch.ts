import type { SketchReading } from '@/vendor/chora';

export type Shape = 'box' | 'ellipse' | 'arrow' | 'line' | 'text' | 'stroke';
export type Point = [number, number];
export interface SketchElement { id: string; shape: Shape; points: Point[]; text?: string }
export interface Sketch { schema: 'chora.sketch-v1'; name?: string; elements: SketchElement[] }

export const SIZE = { width: 800, height: 400 };
/** The part of the plane to show: it grows downward with the drawing. */
export const heightOf = (sketch: Sketch): number => Math.max(SIZE.height, ...sketch.elements.flatMap((e) => e.points.map((p) => p[1] + 40)));
export const EMPTY: Sketch = { schema: 'chora.sketch-v1', name: 'My model', elements: [] };
/** A tank with an inflow and a drain: something to change instead of an empty page. */
export const EXAMPLE: Sketch = {
  schema: 'chora.sketch-v1',
  name: 'Bathtub',
  elements: [
    { id: 'tub', shape: 'box', points: [[320, 120], [470, 200]], text: 'Water = 20' },
    { id: 'tap', shape: 'arrow', points: [[140, 160], [320, 160]], text: 'tap = opening' },
    { id: 'drain', shape: 'arrow', points: [[470, 160], [650, 160]], text: 'drain = 0.05' },
    { id: 'open', shape: 'ellipse', points: [[160, 260], [290, 315]], text: 'opening = 2' },
  ],
};

const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v));
/** Saved state may come from another version or program. */
export function isSketch(value: unknown): value is Sketch {
  const it = value as Sketch | null;
  return it?.schema === 'chora.sketch-v1' && Array.isArray(it.elements) && it.elements.length <= 2000
    && it.elements.every((e) => typeof e?.id === 'string' && ['box', 'ellipse', 'arrow', 'line', 'text', 'stroke'].includes(e.shape) && Array.isArray(e.points) && e.points.length > 0 && e.points.every(isPoint));
}

export function nextId(sketch: Sketch, shape: Shape): string {
  const taken = new Set(sketch.elements.map((e) => e.id));
  for (let i = 1; ; i += 1) if (!taken.has(`${shape}-${i}`)) return `${shape}-${i}`;
}
const bounds = (e: SketchElement) => {
  const xs = e.points.map((p) => p[0]);
  const ys = e.points.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
/** A free place for a new shape, so that a model can be made without a pointer. */
export function freePlace(sketch: Sketch, shape: Shape): Point[] {
  const [w, h] = shape === 'text' ? [0, 0] : [140, 64];
  const solid = sketch.elements.filter((e) => e.shape === 'box' || e.shape === 'ellipse' || e.shape === 'text').map(bounds);
  for (let y = 40; ; y += 130)
    for (let x = 70; x + w <= SIZE.width; x += 260)
      if (!solid.some((b) => b.x0 < x + w + 60 && b.x1 > x - 60 && b.y0 < y + h + 33 && b.y1 > y - 33)) return w ? [[x, y], [x + w, y + h]] : [[x, y]];
}
/** An arrow between two shapes; without one of them it starts or ends outside the model. */
export function connect(sketch: Sketch, from?: string, to?: string): Point[] | undefined {
  const find = (id?: string) => sketch.elements.find((e) => e.id === id);
  const [a, b] = [find(from), find(to)];
  if (!a && !b) return undefined;
  const middle = (e: SketchElement): Point => { const r = bounds(e); return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]; };
  const edge = (e: SketchElement, toward: Point): Point => {
    const r = bounds(e);
    const [x, y] = middle(e);
    const [dx, dy] = [toward[0] - x, toward[1] - y];
    const k = Math.min(dx ? (r.x1 - r.x0) / 2 / Math.abs(dx) : Infinity, dy ? (r.y1 - r.y0) / 2 / Math.abs(dy) : Infinity);
    return Number.isFinite(k) ? [x + dx * k, y + dy * k] : [r.x1, y];
  };
  if (a && b) return [edge(a, middle(b)), edge(b, middle(a))];
  // Outside is where no other shape is near: the reader ties an end that comes close to a shape to it.
  const only = (a ?? b)!;
  const r = bounds(only);
  const others = sketch.elements.filter((e) => e !== only && (e.shape === 'box' || e.shape === 'ellipse')).map(bounds);
  const room = ([x, y]: Point) => Math.min(200, ...others.map((o) => Math.hypot(Math.max(o.x0 - x, 0, x - o.x1), Math.max(o.y0 - y, 0, y - o.y1))));
  const [x, y] = middle(only);
  const ways: [Point, Point][] = [
    ...(a ? [1, -1] : [-1, 1]).map((side): [Point, Point] => { const near = side > 0 ? r.x1 : r.x0; return [[near, y], [near + side * 110, y]]; }),
    ...[1, -1].flatMap((down) => [1, -1].map((side): [Point, Point] => {
      const near: Point = [side > 0 ? r.x1 : r.x0, down > 0 ? r.y1 : r.y0];
      // Into the corner between the rows and columns that freePlace makes.
      return [only.shape === 'ellipse' ? edge(only, near) : near, [near[0] + side * 60, near[1] + down * 33]];
    })),
    ...[1, -1].map((down): [Point, Point] => { const near = down > 0 ? r.y1 : r.y0; return [[x, near], [x, near + down * 110]]; }),
  ];
  const best = ways.reduce((found, way) => (room(way[1]) > room(found[1]) + 1 ? way : found));
  return a ? best : [best[1], best[0]];
}
export const move = (e: SketchElement, dx: number, dy: number): SketchElement => ({ ...e, points: e.points.map(([x, y]) => [x + dx, y + dy]) });

const READ_AS: Record<string, string> = { stock: 'stock', flow: 'flow', parameter: 'parameter', influence: 'influence', label: 'label' };
export function meaning(reading: SketchReading | undefined, id: string): string {
  const found = reading?.elements.find((e) => e.id === id);
  return found ? `${READ_AS[found.read_as] ?? found.read_as}${found.name ? ` ${found.name}` : ''}` : '';
}
