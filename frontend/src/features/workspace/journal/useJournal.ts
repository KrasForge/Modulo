import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PluginStateClient } from '../../../services/pluginStateClient';
import { setSharedValue, sharedValue, subscribeShared } from '../../../services/sharedSession';
import { emptyLifeCollection, parseLifeCollection, type LifeCollectionData } from '../lifeStore';
import { usePlugins } from '../plugins/pluginsContext';
import type { WorkspaceStore } from '../useWorkspaceStore';
import { JOURNAL_KEY, keepBoth, OPEN_JOURNAL, readJournal, VAULT, writeJournal, type Opened } from './journalVault';

const subscribe = (listener: () => void) => subscribeShared(JOURNAL_KEY, listener);
export const useJournalKey = (): Uint8Array | undefined => useSyncExternalStore(subscribe, () => sharedValue<Uint8Array>(JOURNAL_KEY));

export const openJournal = () => { window.dispatchEvent(new CustomEvent(OPEN_JOURNAL, { detail: null })); };
export const closeJournal = () => { setSharedValue(JOURNAL_KEY, undefined); };

/** The journal like any other collection. While it is closed there is nothing in it, and it cannot be changed. */
export function useJournalCollection(): WorkspaceStore<LifeCollectionData> {
  const plugins = usePlugins(), key = useJournalKey();
  const [client, setClient] = useState<PluginStateClient>();
  const [data, setData] = useState(emptyLifeCollection);
  const [ready, setReady] = useState(false);
  const current = useRef(data), queue = useRef(Promise.resolve()), waiting = useRef(0), look = useRef<() => void>();
  /** What changed in the meantime is read when the last write is done. */
  const done = useCallback(() => { if (!--waiting.current) look.current?.(); }, []);

  useEffect(() => {
    let over = false, stop: (() => void) | undefined;
    const opened: Opened = new Map();
    const show = (next: LifeCollectionData) => { current.current = next; setData(next); };
    show(emptyLifeCollection()); setReady(false); setClient(undefined);
    if (!key || !plugins.stateSessionKey) return;
    void plugins.workspaceState(VAULT).then((state) => {
      if (over) return;
      const refresh = () => {
        // While something is being written, what is shown is newer than what is stored.
        if (over || state.status === 'closed' || waiting.current) return;
        if (state.conflicts().length) {
          waiting.current++;
          void keepBoth(state, key).catch((cause: unknown) => console.error('[journal]', cause)).finally(done);
          return;
        }
        const { data: next, damaged } = readJournal(state, key, opened);
        if (damaged) console.error(`[journal] ${damaged} entries cannot be opened with this key.`);
        show(next);
        setReady(true);
      };
      look.current = refresh;
      setClient(state);
      stop = state.watch(refresh);
      refresh();
    }).catch((cause: unknown) => console.error('[journal] The journal could not be loaded.', cause));
    return () => { over = true; look.current = undefined; stop?.(); opened.clear(); };
    // The openers of state change with every render; the account is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, plugins.stateSessionKey]);

  const persist = useCallback((next: LifeCollectionData | ((before: LifeCollectionData) => LifeCollectionData)): boolean => {
    if (!client || !key || client.status === 'closed') return false;
    const before = current.current, after = parseLifeCollection(typeof next === 'function' ? next(before) : next);
    current.current = after;
    setData(after);
    waiting.current++;
    queue.current = queue.current.then(() => writeJournal(client, key, before, after))
      .catch((cause: unknown) => console.error('[journal] An entry was not saved.', cause)).finally(done);
    return true;
  }, [client, key, done]);
  return [data, persist, ready];
}
