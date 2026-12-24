/**
 * Props cross the frame border in parts: only values that changed, so that a list of thousands of notes is not
 * copied each time something is drawn. Functions are named, and the latest one is called.
 */
export interface PropsUpdate { values: [path: string, value: unknown][]; functions: string[] }

/** `data` holds the notes and their functions; its members are sent one by one. */
export function flatten(props: Record<string, unknown>): Map<string, unknown> {
  const flat = new Map<string, unknown>();
  for (const [key, value] of Object.entries(props)) {
    if (key === 'data' && value && typeof value === 'object') for (const [name, member] of Object.entries(value)) flat.set(`data.${name}`, member);
    else flat.set(key, value);
  }
  return flat;
}

export function changes(before: Map<string, unknown>, now: Map<string, unknown>): PropsUpdate {
  const values: [string, unknown][] = [], functions: string[] = [];
  for (const [path, value] of now) {
    if (typeof value === 'function') { if (typeof before.get(path) !== 'function') functions.push(path); }
    else if (!before.has(path) || before.get(path) !== value) values.push([path, value]);
  }
  for (const path of before.keys()) if (!now.has(path)) values.push([path, undefined]);
  return { values, functions };
}

export function apply(flat: ReadonlyMap<string, unknown>, update: PropsUpdate, call: (path: string, args: unknown[]) => Promise<unknown>): Map<string, unknown> {
  const next = new Map(flat);
  for (const [path, value] of update.values) next.set(path, value);
  for (const path of update.functions) next.set(path, (...args: unknown[]) => call(path, args));
  return next;
}

export function unflatten(flat: ReadonlyMap<string, unknown>): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [path, value] of flat) {
    if (path.startsWith('data.')) ((props.data ??= {}) as Record<string, unknown>)[path.slice(5)] = value;
    else props[path] = value;
  }
  return props;
}
