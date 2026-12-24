import { useId } from 'react';
import { Button, Input } from '@/ui';
import { number } from './number';

/** A slider reaches from zero to twice the value in the model; the field beside it takes any number. */
export function ParameterSliders({ defaults, values, onChange }: { defaults: Record<string, number>; values: Record<string, number>; onChange: (values: Record<string, number>) => void }) {
  const id = useId();
  const names = Object.keys(defaults);
  if (!names.length) return null;
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">Parameters</legend>
      {names.map((name) => {
        const usual = defaults[name];
        const value = values[name] ?? usual;
        const [low, high] = [Math.min(0, 2 * usual, value), Math.max(usual === 0 ? 1 : 0, 2 * usual, value)];
        return (
          <div key={name} className="flex flex-wrap items-center gap-3">
            <label htmlFor={`${id}-${name}`} className="w-32 truncate text-sm" title={name}>{name}</label>
            <input id={`${id}-${name}`} type="range" className="h-9 min-w-32 flex-1 accent-[hsl(var(--primary))] coarse:h-11" min={low} max={high} step={(high - low) / 200} value={value} aria-valuetext={number(value)}
              onChange={(event) => onChange({ ...values, [name]: Number(event.target.value) })} />
            <Input type="number" step="any" className="w-28" aria-label={`${name}, exact value`} value={+value.toPrecision(6)} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) onChange({ ...values, [name]: event.target.valueAsNumber }); }} />
          </div>
        );
      })}
      <Button size="sm" variant="ghost" disabled={!Object.keys(values).length} onClick={() => onChange({})}>Values of the model</Button>
    </fieldset>
  );
}
