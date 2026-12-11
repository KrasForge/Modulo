import { useEffect, useState } from 'react';
import type { PluginStateClient, StateView } from '../../services/pluginStateClient';
import { usePlugins } from './plugins/pluginsContext';

/** Live records of one plugin namespace. */
export function usePluginNamespace(id: string) {
  const plugins = usePlugins();
  const [client, setClient] = useState<PluginStateClient>();
  const [records, setRecords] = useState<StateView[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true; let stop: (() => void) | undefined;
    void plugins.state(id).then(async state => {
      if (!live) return;
      setClient(state);
      const update = () => { if (live && state.status !== 'closed') setRecords(state.list()); };
      stop = state.watch(update); update();
      await state.refreshAll(); update();
    }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; stop?.(); };
  }, [id, plugins.stateSessionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return { client, records, error };
}
