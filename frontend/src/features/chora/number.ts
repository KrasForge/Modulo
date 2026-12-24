/** Short enough to read; the exact value is in the model or recording. */
export const number = (value: number): string => (Number.isFinite(value) ? String(+value.toPrecision(5)) : 'none');
