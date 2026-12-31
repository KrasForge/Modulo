import type { BenchRun, Evidence, Instrument, InstrumentCheck, Step } from './hwApi';

/** The order protects the board: nothing gets power before the shorts are ruled out. */
export const PROTOCOL: Step[] = [
  { kind: 'visual', name: 'Visual check', expected_text: 'ok', observed_text: '' },
  { kind: 'shorts', name: 'Rails against ground', expected: 100, limit: 'at_least', unit: 'Ω', observed: null },
  { kind: 'power', name: 'Current at power-on', expected: 150, limit: 'at_most', unit: 'mA', observed: null },
  { kind: 'rail', name: '3V3 rail', expected: 3.3, tolerance_pct: 3, unit: 'V', observed: null },
  { kind: 'ripple', name: '3V3 ripple', expected: 50, limit: 'at_most', unit: 'mV', observed: null },
  { kind: 'clock', name: 'Clock', expected: 100, tolerance_pct: 0.01, unit: 'MHz', observed: null },
  { kind: 'idcode', name: 'JTAG or SWD IDCODE', expected_text: '', observed_text: '' },
  { kind: 'loopback', name: 'Loopback', expected_text: 'ok', observed_text: '' },
];

/** The steps of the newest run without what was observed, so a changed protocol carries over to the next board. */
export const protocolOf = (runs: readonly BenchRun[]): Step[] => (runs[0]?.steps_json.length ? runs[0].steps_json : PROTOCOL).map((step) => {
  const next = { ...step, ...(typeof step.expected === 'number' ? { observed: null } : { observed_text: '' }) };
  delete next.outcome;
  return next;
});

/** SN-001 after SN-000; the highest number counts, not the newest run. */
export function nextSerial(runs: readonly Pick<BenchRun, 'serial'>[]): string {
  const numbers = runs.map((one) => /^SN-(\d+)$/.exec(one.serial)?.[1]).filter((one): one is string => Boolean(one)).map(Number);
  return `SN-${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`;
}

/** The newest run of each board, and what share of boards passed at their first try. */
export function yieldOf(runs: readonly BenchRun[]) {
  const boards = new Map<string, BenchRun[]>();
  for (const one of [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at))) boards.set(one.serial, [...(boards.get(one.serial) ?? []), one]);
  const newest = [...boards.values()].map((all) => all[all.length - 1]).sort((a, b) => a.serial.localeCompare(b.serial, undefined, { numeric: true }));
  const judged = [...boards.values()].map((all) => all[0]).filter((one) => one.result !== 'open');
  return { newest, passed: newest.filter((one) => one.result === 'pass').length, failed: newest.filter((one) => one.result === 'fail').length, firstPass: judged.length ? judged.filter((one) => one.result === 'pass').length / judged.length : null };
}

// ------------------------------------------------------------- instruments

const DAY = 86_400_000;
export const isoDay = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export interface Due { state: 'pass' | 'warn' | 'fail' | 'none'; text: string; dueOn: string | null }

/** Whether an instrument may be trusted on a day. A failed check counts until a later one passes. */
export function calibration(one: Instrument, checks: readonly InstrumentCheck[], today: string): Due {
  const own = checks.filter((check) => check.instrument_id === one.instrument_id && check.kind !== 'bake').sort((a, b) => b.checked_on.localeCompare(a.checked_on));
  if (own[0] && !own[0].passed) return { state: 'fail', text: 'Failed its last check', dueOn: null };
  if (!one.interval_days) return { state: 'none', text: 'Needs no calibration', dueOn: null };
  if (!own[0]) return { state: 'fail', text: 'Never checked', dueOn: null };
  const due = utc(own[0].checked_on) + one.interval_days * DAY, left = Math.round((due - utc(today)) / DAY), dueOn = new Date(due).toISOString().slice(0, 10);
  return left < 0 ? { state: 'fail', text: `Overdue by ${-left} day${left === -1 ? '' : 's'}`, dueOn } : { state: left <= 30 ? 'warn' : 'pass', text: left === 0 ? 'Due today' : `Valid for ${left} day${left === 1 ? '' : 's'}`, dueOn };
}

/** Floor life in hours by moisture level, from J-STD-020: how long a part may lie open at up to 30 °C and 60 % humidity. */
export const FLOOR_HOURS: Record<string, number | null> = { 1: null, 2: 8760, '2a': 672, 3: 168, 4: 72, 5: 48, '5a': 24, 6: 0 };
export function floorLife(msl: string, openedOn: string, now: number): { state: 'pass' | 'warn' | 'fail'; text: string } {
  const hours = FLOOR_HOURS[msl];
  if (hours === null || hours === undefined) return { state: 'pass', text: 'No limit' };
  if (hours === 0) return { state: 'fail', text: 'Bake before every use' };
  // The day counts from its start, which is the careful side.
  const left = hours - (now - new Date(`${openedOn}T00:00:00`).getTime()) / 3_600_000;
  return left <= 0 ? { state: 'fail', text: 'Bake before use' } : { state: left < 24 ? 'warn' : 'pass', text: left < 48 ? `${Math.floor(left)} h left` : `${Math.floor(left / 24)} days left` };
}

// ---------------------------------------------------------------- benchmarks

export interface Bench { kernel?: string; board?: string; commit?: string; cycles_per_sample?: number; buffer_cpu_pct?: number; latency_us?: number; jitter_us?: number; thdn_db?: number; snr_db?: number }
export const FIGURES = [
  { key: 'cycles_per_sample', name: 'Cycles per sample', unit: '', best: 'low' }, { key: 'buffer_cpu_pct', name: 'Buffer CPU', unit: '%', best: 'low' }, { key: 'thdn_db', name: 'THD+N', unit: 'dB', best: 'low' },
  { key: 'snr_db', name: 'SNR', unit: 'dB', best: 'high' }, { key: 'jitter_us', name: 'Jitter', unit: 'µs', best: 'low' }, { key: 'latency_us', name: 'Latency', unit: 'µs', best: 'low' },
] as const;
export type FigureKey = typeof FIGURES[number]['key'];
export interface Regression { kernel: string; board: string; key: FigureKey; before: number; now: number; /** Share for costs, dB for sound. */ worse: number }

const series = (all: readonly Evidence<Bench>[]) => {
  const groups = new Map<string, Evidence<Bench>[]>();
  for (const one of [...all].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const key = `${one.summary.kernel || one.name}\u0001${one.summary.board ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  return groups;
};

/** The newest result of each kernel on each board against the best one before it. More than 5 % slower, or 1 dB worse, is a regression. */
export function regressions(all: readonly Evidence<Bench>[]): Regression[] {
  return [...series(all)].flatMap(([group, runs]) => FIGURES.flatMap(({ key, best }) => {
    const values = runs.map((one) => one.summary[key]).filter((one): one is number => typeof one === 'number');
    if (values.length < 2 || typeof runs[runs.length - 1].summary[key] !== 'number') return [];
    const now = values[values.length - 1], before = (best === 'low' ? Math.min : Math.max)(...values.slice(0, -1));
    const decibel = key === 'thdn_db' || key === 'snr_db', worse = decibel ? (best === 'low' ? now - before : before - now) : before > 0 ? now / before - 1 : 0;
    const [kernel, board] = group.split('\u0001');
    return worse > (decibel ? 1 : 0.05) + 1e-9 ? [{ kernel, board, key, before, now, worse }] : [];
  }));
}

export interface Rank { kernel: string; board: string; runs: Evidence<Bench>[]; best: Partial<Record<FigureKey, number>>; newest: Bench }
export const leaderboard = (all: readonly Evidence<Bench>[]): Rank[] => [...series(all)].map(([group, runs]) => {
  const [kernel, board] = group.split('\u0001');
  const best = Object.fromEntries(FIGURES.flatMap(({ key, best: way }) => { const values = runs.map((one) => one.summary[key]).filter((one): one is number => typeof one === 'number'); return values.length ? [[key, (way === 'low' ? Math.min : Math.max)(...values)]] : []; }));
  return { kernel, board, runs, best, newest: runs[runs.length - 1].summary };
}).sort((a, b) => (a.best.cycles_per_sample ?? Infinity) - (b.best.cycles_per_sample ?? Infinity) || a.kernel.localeCompare(b.kernel));
