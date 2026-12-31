import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ENCLAVES } from '../../praxis/enclaves';
import type { TaskEnclave } from '../../praxis/praxisApi';
import { usePlugins } from '../plugins/pluginsContext';
import { leavesOf } from './structure';
import { sweApi, SweError, type Board, type Register, type Scope, type SwePackage } from './sweApi';

/** Repository, release and enclave stay the same from tab to tab, and so does the calendar of the schedule. */
export interface SweChoice { enclave: TaskEnclave; repo: string; release: string; start: string; minutesPerDay: number; slots: number }
const KEY = 'swe.context', SCHEMA = 'modulo.workspace.swe-context';
const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };

export function readChoice(value: unknown): SweChoice {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Partial<SweChoice>;
  const whole = (n: unknown, least: number, most: number, otherwise: number) => (Number.isInteger(n) && (n as number) >= least && (n as number) <= most ? n as number : otherwise);
  return {
    enclave: raw.enclave && raw.enclave in ENCLAVES ? raw.enclave : 'internal_eng', repo: typeof raw.repo === 'string' ? raw.repo : '', release: typeof raw.release === 'string' ? raw.release : '',
    start: typeof raw.start === 'string' && /^\d{4}-\d\d-\d\d$/.test(raw.start) ? raw.start : today(), minutesPerDay: whole(raw.minutesPerDay, 30, 1440, 360), slots: whole(raw.slots, 1, 12, 4),
  };
}

export interface Swe {
  scope: Scope; choice: SweChoice; choose: (next: Partial<SweChoice>) => void; board: Board;
  /** Leaves of the chosen release: the packages that are work and no heading. */
  leaves: SwePackage[];
  /** Runs a change and reads the board again. Says what went wrong, and answers whether it worked. */
  run: (change: () => Promise<unknown>) => Promise<boolean>;
  fail: (reason: unknown) => void;
  save: (register: Register, id: string | null, body: unknown) => Promise<boolean>; remove: (register: Register, id: string) => Promise<boolean>;
}

export function useSwe() {
  const { preferences } = usePlugins();
  const [params] = useSearchParams();
  const [choice, setChoice] = useState<SweChoice>(() => {
    const kept = readChoice(preferences?.get(KEY)?.value);
    const enclave = params.get('enclave'), repo = params.get('repo');
    return { ...kept, ...(repo && { repo, release: '' }), ...(enclave && enclave in ENCLAVES && { enclave: enclave as TaskEnclave }) };
  });
  const [loaded, setLoaded] = useState<{ key: string; board: Board } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enclave, repo } = choice;
  const scope = useMemo(() => ({ enclave, repo }), [enclave, repo]);
  const key = `${enclave} ${repo}`;
  const fail = useCallback((reason: unknown) => setError(reason instanceof SweError ? reason.message : 'Modulo cannot be reached right now.'), []);
  const load = useCallback(async () => {
    const board = await sweApi.board(scope);
    setLoaded({ key, board });
  }, [scope, key]);
  useEffect(() => { setError(null); load().catch(fail); }, [load, fail]);
  const choose = useCallback((next: Partial<SweChoice>) => setChoice((now) => {
    const after = { ...now, ...next };
    if (preferences && preferences.status !== 'closed') void preferences.set(KEY, { ...after }, SCHEMA, 1).catch(() => undefined);
    return after;
  }), [preferences]);
  const run = useCallback(async (change: () => Promise<unknown>) => {
    setError(null);
    try { await change(); await load(); return true; } catch (reason) { fail(reason); return false; }
  }, [load, fail]);
  // Never the packages of the repository or enclave that was open before.
  const board = loaded?.key === key ? loaded.board : null;
  const leaves = useMemo(() => leavesOf(board?.packages ?? []).filter((one) => !choice.release || one.release_slice === choice.release), [board, choice.release]);
  const reload = useCallback(() => { setError(null); load().catch(fail); }, [load, fail]);
  return { choice, choose, scope, board, leaves, error, setError, run, fail, reload };
}
