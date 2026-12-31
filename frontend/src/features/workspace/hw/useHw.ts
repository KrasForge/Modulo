import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ENCLAVES } from '../../praxis/enclaves';
import type { TaskEnclave } from '../../praxis/praxisApi';
import { usePlugins } from '../plugins/pluginsContext';
import { randomUuid } from '../swe/ids';
import { HwError, hwApi, type HwBoard, type HwSystem, type HwTable } from './hwApi';

/** System, revision and enclave stay the same from tab to tab. */
export interface HwChoice { enclave: TaskEnclave; system: string; revision: string }
const KEY = 'hw.context', SCHEMA = 'modulo.workspace.hw-context';

export function readChoice(value: unknown): HwChoice {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Partial<HwChoice>;
  return { enclave: raw.enclave && raw.enclave in ENCLAVES ? raw.enclave : 'internal_eng', system: typeof raw.system === 'string' ? raw.system : '', revision: typeof raw.revision === 'string' ? raw.revision : '' };
}

export interface Hw {
  choice: HwChoice; board: HwBoard; system: HwSystem; /** The revision on screen. */ revision: string; revisions: string[];
  /** Runs a change and reads the board again. Says what went wrong, and answers whether it worked. */
  run: (change: () => Promise<unknown>) => Promise<boolean>; fail: (reason: unknown) => void;
  /** The identifier of the record, or null when it was not saved. */
  save: (table: HwTable, id: string | null, body: unknown) => Promise<string | null>; remove: (table: HwTable | 'evidence', id: string) => Promise<boolean>;
}

const EMPTY = { raid: [], daci: [], postmortems: [], baselines: [], rollup: [], blocks: [], runs: [], errata: [], dfmea: [], tasks: [], links: [], reviews: [], evidence: [] };
const byRevision = (a: string, b: string) => a.length - b.length || a.localeCompare(b);

export function useHw() {
  const { preferences } = usePlugins();
  const [params] = useSearchParams();
  // A new preferences object must not read the board again.
  const store = useRef(preferences);
  useEffect(() => { store.current = preferences; }, [preferences]);
  const [choice, setChoice] = useState<HwChoice>(() => {
    const kept = readChoice(preferences?.get(KEY)?.value), enclave = params.get('enclave'), system = params.get('system');
    return { ...kept, ...(system && { system, revision: '' }), ...(enclave && enclave in ENCLAVES && { enclave: enclave as TaskEnclave }) };
  });
  const [loaded, setLoaded] = useState<{ key: string; board: HwBoard } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enclave, system: chosen } = choice;
  const key = `${enclave} ${chosen}`;
  const fail = useCallback((reason: unknown) => setError(reason instanceof HwError ? reason.message : 'Modulo cannot be reached right now.'), []);
  const choose = useCallback((next: Partial<HwChoice>) => setChoice((now) => {
    const after = { ...now, ...next };
    if (store.current && store.current.status !== 'closed') void store.current.set(KEY, { ...after }, SCHEMA, 1).catch(() => undefined);
    return after;
  }), []);
  const load = useCallback(async () => {
    try {
      setLoaded({ key, board: { ...EMPTY, ...await hwApi.board(enclave, chosen || undefined) } });
    } catch (reason) {
      // The system that was open last is gone, or lies in another enclave.
      if (chosen && reason instanceof HwError && reason.code === 'not_found') choose({ system: '', revision: '' });
      else throw reason;
    }
  }, [enclave, chosen, key, choose]);
  useEffect(() => { setError(null); load().catch(fail); }, [load, fail]);
  const run = useCallback(async (change: () => Promise<unknown>) => {
    setError(null);
    try { await change(); await load(); return true; } catch (reason) { fail(reason); return false; }
  }, [load, fail]);
  // Never the records of the system or enclave that was open before.
  const board = loaded?.key === key ? loaded.board : null;
  const hw = useMemo<Hw | null>(() => {
    const system = board?.systems.find((one) => one.system_id === chosen);
    if (!board || !system) return null;
    const revisions = [...new Set([system.revision, ...board.evidence.map((one) => one.revision), ...board.runs.map((one) => one.revision), ...board.reviews.map((one) => one.revision), ...board.errata.flatMap((one) => [one.found_in_rev, one.target_fix_rev]), ...(choice.revision ? [choice.revision] : [])])].sort(byRevision);
    return {
      choice, board, system, revisions, revision: choice.revision || system.revision, run, fail,
      save: async (table, id, body) => { const used = id ?? randomUuid(); return await run(() => hwApi.save(enclave, chosen, table, used, body)) ? used : null; },
      remove: (table, id) => run(() => hwApi.remove(enclave, table, id)),
    };
  }, [board, choice, chosen, enclave, run, fail]);
  return { choice, choose, board, hw, error, setError, run };
}
