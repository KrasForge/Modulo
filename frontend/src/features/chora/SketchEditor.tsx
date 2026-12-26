import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowRight, Circle, MousePointer2, Pencil, Square, Trash2, Type, type LucideIcon } from 'lucide-react';
import { Button, Combobox, Input, cn } from '@/ui';
import type { SketchReading } from '@/vendor/chora';
import { SIZE, connect, freePlace, heightOf, meaning, move, nextId, type Point, type Shape, type Sketch, type SketchElement } from './sketch';

type Tool = 'select' | Exclude<Shape, 'line'>;
const TOOLS: { id: Tool; name: string; icon: LucideIcon }[] = [
  { id: 'select', name: 'Select and move', icon: MousePointer2 }, { id: 'box', name: 'Stock', icon: Square }, { id: 'ellipse', name: 'Parameter', icon: Circle },
  { id: 'arrow', name: 'Flow', icon: ArrowRight }, { id: 'text', name: 'Text', icon: Type }, { id: 'stroke', name: 'Freehand', icon: Pencil },
];
const HINT: Record<string, string> = { box: 'Water = 20 l', ellipse: 'opening = 2', arrow: 'drain = 0.05', text: 'text' };
const SHAPE_OPTIONS = [
  { value: 'box', label: 'Stock' },
  { value: 'ellipse', label: 'Parameter' },
  { value: 'arrow', label: 'Flow' },
  { value: 'text', label: 'Text' },
] as const;

function Drawn({ element: e, selected }: { element: SketchElement; selected: boolean }) {
  const [a, b = a] = e.points;
  const colour = selected ? 'stroke-primary' : 'stroke-foreground';
  const box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) };
  const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const line = `M${e.points.map((p) => p.join(' ')).join('L')}`;
  const open = e.shape === 'arrow' || e.shape === 'line' || e.shape === 'stroke';
  return (
    <>
      {e.shape === 'box' && <rect {...box} rx={4} className={cn('fill-muted', colour)} strokeWidth={2} />}
      {e.shape === 'ellipse' && <ellipse cx={middle[0]} cy={middle[1]} rx={box.width / 2} ry={box.height / 2} className={cn('fill-muted', colour)} strokeWidth={2} />}
      {/* The invisible wide line makes thin ones easy to hit. */}
      {open && <><path d={line} fill="none" stroke="transparent" strokeWidth={24} /><path d={line} fill="none" className={colour} strokeWidth={2} markerEnd={e.shape === 'arrow' ? 'url(#chora-head)' : undefined} /></>}
      {e.text && <text x={middle[0]} y={middle[1] + (open ? -10 : 5)} textAnchor="middle" className={cn('select-none fill-foreground text-[15px]', selected && 'font-semibold')}>{e.text}</text>}
      {e.shape === 'text' && !e.text && <circle cx={a[0]} cy={a[1]} r={4} className="fill-foreground" />}
    </>
  );
}

/** Draws stocks, flows and parameters. Everything can also be done with the form and the list below the drawing. */
export function SketchEditor({ sketch, reading, onChange }: { sketch: Sketch; reading?: SketchReading; onChange: (sketch: Sketch) => void }) {
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<SketchElement>();
  const drag = useRef<{ id: string; at: Point }>();
  const svg = useRef<SVGSVGElement>(null);
  const [form, setForm] = useState({ shape: 'box' as Shape, text: '', from: '', to: '' });
  const id = useId();
  const moving = useRef<number>(); // the page keeps its size while something is dragged
  const height = moving.current ?? heightOf(sketch);
  const change = (elements: SketchElement[]) => onChange({ ...sketch, elements });
  const update = (key: string, value: (e: SketchElement) => SketchElement) => change(sketch.elements.map((e) => (e.id === key ? value(e) : e)));
  const remove = (key: string) => { change(sketch.elements.filter((e) => e.id !== key)); setSelected(undefined); };

  const place = (event: PointerEvent): Point => {
    const box = svg.current!.getBoundingClientRect();
    return [Math.round(((event.clientX - box.left) / box.width) * SIZE.width), Math.round(((event.clientY - box.top) / box.height) * height)];
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const at = place(event);
    moving.current = height;
    if (tool === 'select') {
      const hit = (event.target as Element).closest('[data-element]')?.getAttribute('data-element') ?? undefined;
      setSelected(hit);
      drag.current = hit ? { id: hit, at } : undefined;
    } else setDraft({ id: nextId(sketch, tool), shape: tool, points: tool === 'text' || tool === 'stroke' ? [at] : [at, at] });
    svg.current!.setPointerCapture(event.pointerId);
  };
  const onMove = (event: PointerEvent) => {
    const at = place(event);
    if (draft) {
      if (draft.shape === 'stroke') setDraft({ ...draft, points: [...draft.points, at] });
      else if (draft.shape !== 'text') setDraft({ ...draft, points: [draft.points[0], at] });
    } else if (drag.current) {
      const { id: key, at: before } = drag.current;
      drag.current.at = at;
      update(key, (e) => move(e, at[0] - before[0], at[1] - before[1]));
    }
  };
  const onUp = () => {
    drag.current = undefined;
    moving.current = undefined;
    if (!draft) return;
    const [a, b = a] = [draft.points[0], draft.points[draft.points.length - 1]];
    const tiny = draft.shape !== 'text' && draft.points.every((p) => Math.hypot(p[0] - a[0], p[1] - a[1]) < 12);
    // A click without a drag gives a shape of the usual size there.
    const done = tiny && (draft.shape === 'box' || draft.shape === 'ellipse') ? { ...draft, points: [[a[0] - 70, a[1] - 32], [b[0] + 70, b[1] + 32]] as Point[] } : draft;
    setDraft(undefined);
    if (tiny && done === draft) return;
    change([...sketch.elements, done]);
    setSelected(done.id);
    if (draft.shape !== 'stroke') setTool('select');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!selected) return;
    const step = event.shiftKey ? 40 : 10;
    const by: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (by[event.key]) { event.preventDefault(); update(selected, (e) => move(e, ...by[event.key])); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(selected); }
    else if (event.key === 'Escape') setSelected(undefined);
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    const points = form.shape === 'arrow' ? connect(sketch, form.from, form.to) : freePlace(sketch, form.shape);
    if (!points) return;
    const element: SketchElement = { id: nextId(sketch, form.shape), shape: form.shape, points, ...(form.text.trim() ? { text: form.text.trim() } : {}) };
    change([...sketch.elements, element]);
    setSelected(element.id);
    setForm({ ...form, text: '' });
  };
  const ends = sketch.elements.filter((e) => e.shape === 'box' || e.shape === 'ellipse');
  const title = (e: SketchElement) => e.text || e.id;
  const endOptions = [
    { value: '', label: 'outside' },
    ...ends.map((e) => ({ value: e.id, label: title(e) })),
  ];

  return (
    <div className="space-y-3">
      <div role="toolbar" aria-label="Drawing tools" className="flex flex-wrap gap-1">
        {TOOLS.map(({ id: key, name, icon: Icon }) => <Button key={key} size="sm" variant={tool === key ? 'secondary' : 'ghost'} aria-pressed={tool === key} onClick={() => setTool(key)}><Icon aria-hidden /> {name}</Button>)}
      </div>
      <svg
        ref={svg} viewBox={`0 0 ${SIZE.width} ${height}`} role="application" tabIndex={0} aria-label="Drawing. Select an element in the list, then move it with the arrow keys or remove it with Delete."
        className={cn('block w-full touch-none rounded-md border border-border bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring', tool !== 'select' && 'cursor-crosshair')}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { setDraft(undefined); drag.current = undefined; moving.current = undefined; }} onKeyDown={onKeyDown}
      >
        <defs><marker id="chora-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="fill-foreground" /></marker></defs>
        {sketch.elements.map((e) => <g key={e.id} data-element={e.id}><Drawn element={e} selected={e.id === selected} /></g>)}
        {draft && <g opacity={0.6}><Drawn element={draft} selected /></g>}
      </svg>
      <form onSubmit={add} aria-label="Add an element" className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1 text-sm">
          <label htmlFor={`${id}-element`}>Element</label>
          <Combobox
            id={`${id}-element`}
            className="min-w-32"
            options={SHAPE_OPTIONS}
            value={form.shape}
            onValueChange={(next) => setForm({ ...form, shape: next as Shape })}
          />
        </div>
        {form.shape === 'arrow' && (['from', 'to'] as const).map((end) => (
          <div key={end} className="grid gap-1 text-sm">
            <label htmlFor={`${id}-${end}`}>{end === 'from' ? 'From' : 'To'}</label>
            <Combobox
              id={`${id}-${end}`}
              className="min-w-32"
              options={endOptions}
              value={form[end]}
              onValueChange={(next) => setForm({ ...form, [end]: next })}
            />
          </div>
        ))}
        <label className="grid min-w-48 flex-1 gap-1 text-sm">Name and value<Input value={form.text} placeholder={HINT[form.shape]} maxLength={500} onChange={(event) => setForm({ ...form, text: event.target.value })} /></label>
        <Button type="submit" size="sm" variant="outline" disabled={form.shape === 'arrow' && !form.from && !form.to}>Add</Button>
      </form>
      {sketch.elements.length > 0 && (
        <ul aria-label="Elements" className="divide-y divide-border rounded-md border border-border">
          {sketch.elements.map((e) => {
            const problems = reading?.problems.filter((p) => p.element === e.id) ?? [];
            return (
              <li key={e.id} className={cn('flex flex-wrap items-center gap-2 p-2', e.id === selected && 'bg-muted')}>
                <Button size="sm" variant="ghost" className="text-foreground" aria-pressed={e.id === selected} onClick={() => setSelected(e.id === selected ? undefined : e.id)}>{meaning(reading, e.id) || e.id}</Button>
                <Input className="min-w-40 flex-1" aria-label={`Text of ${e.id}`} aria-describedby={problems.length ? `${id}-${e.id}` : undefined} value={e.text ?? ''} maxLength={500} onFocus={() => setSelected(e.id)} onChange={(event) => update(e.id, (old) => ({ ...old, text: event.target.value }))} />
                <Button size="icon" variant="ghost" aria-label={`Remove ${title(e)}`} onClick={() => remove(e.id)}><Trash2 /></Button>
                {problems.length > 0 && <p id={`${id}-${e.id}`} className="w-full text-sm text-muted-foreground">{problems.map((p) => p.detail).join(' ')}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
