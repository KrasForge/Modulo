import type { Outcome, Step } from './hwApi';

export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
/** Up to four significant digits. */
export const figure = (value: number) => (value === 0 ? '0' : Math.abs(value) >= 1000 ? Math.round(value).toLocaleString() : String(Number(value.toPrecision(4))));
const PREFIX = [[1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']] as const;
/** A measured value with every digit that can decide about a narrow tolerance. */
export const exact = (value: number) => String(Number(value.toPrecision(9)));
/** 0.0000032 s as 3.2 µs. */
export const small = (value: number, unit: string) => { const [size, prefix] = PREFIX.find(([one]) => Math.abs(value) >= one) ?? (value === 0 ? PREFIX[0] : PREFIX[PREFIX.length - 1]); return `${figure(value / size)} ${prefix}${unit}`; };

export const wanted = (step: Step) => (typeof step.expected === 'number'
  ? `${step.limit === 'at_most' ? '≤ ' : step.limit === 'at_least' ? '≥ ' : ''}${exact(step.expected)}${step.unit ? ` ${step.unit}` : ''}${!step.limit || step.limit === 'around' ? ` ± ${figure(step.tolerance_pct ?? 0)} %` : ''}` : step.expected_text || '—');
export const seen = (step: Step) => (typeof step.expected === 'number' ? (typeof step.observed === 'number' ? `${exact(step.observed)}${step.unit ? ` ${step.unit}` : ''}` : '') : step.observed_text ?? '');
export const OUTCOMES: Record<Outcome, string> = { pass: 'Passed', fail: 'Failed', open: 'Open' };

/** A record without the fields that the server sets itself. */
export function without<T extends object, K extends keyof T>(one: T, ...keys: K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(one).filter(([key]) => !keys.includes(key as K))) as Omit<T, K>;
}
