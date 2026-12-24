import { useEffect, useMemo, useRef, useState } from 'react';
import type { CoreNote } from '@modulo/core';
import { collectLifeOsEntities, type LifeOsEntity } from './lifeOs';
import { usePlugins } from './plugins/pluginsContext';
import { stateEntities } from './searchIndex';
import { useLifeOsServerSnapshot } from './useLifeOsServerSnapshot';

export function useWorkspaceIndex(notes: CoreNote[] = []) {
  const plugins = usePlugins();
  const key = ['project-workspaces', 'executable-runbooks', 'decision-journal'].filter(plugins.isEnabled).join(',');
  const stores = useLifeOsServerSnapshot();
  const [snapshot, setSnapshot] = useState<{ session: string; key: string; entities: LifeOsEntity[] }>({ session: '', key: '', entities: [] });
  useEffect(() => {
    let active = true;
    const stops: (() => void)[] = [];
    const records = new Map<string, LifeOsEntity[]>();
    setSnapshot({ session: plugins.stateSessionKey, key, entities: [] });
    for (const id of key.split(',').filter(Boolean)) void plugins.state(id).then(client => {
      if (!active || client.status === 'closed') return;
      const update = () => {
        if (!active) return;
        records.set(id, client.status === 'closed' ? [] : client.list().flatMap(entry => entry.schemaId === 'workspace-tool' && entry.schemaVersion === 1 ? stateEntities(id, plugins.manifest(id)?.name ?? id, entry.value) : []));
        setSnapshot({ session: plugins.stateSessionKey, key, entities: [...records.values()].flat() });
      };
      stops.push(client.watch(update)); update();
    }).catch(() => { /* Unavailable namespaces contribute no cached results. */ });
    return () => { active = false; stops.forEach(stop => stop()); };
    // Session and enabled namespace identity determine subscription lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugins.stateSessionKey, key]);
  const [before, after] = useSame(useMemo(() => {
    const current = snapshot.session === plugins.stateSessionKey && snapshot.key === key ? snapshot.entities : [];
    return [collectLifeOsEntities([], stores).filter(entity => !(entity.route === 'decision-journal' && key.split(',').includes('decision-journal'))), current];
  }, [stores, snapshot, plugins.stateSessionKey, key]));
  const ofNotes = useMemo(() => collectLifeOsEntities(notes), [notes]);
  return useMemo(() => [...before, ...ofNotes, ...after], [before, ofNotes, after]);
}

/**
 * The last value as long as the content is the same. The stores of twenty plugins arrive one after the other, most of them
 * empty, and each new list goes to the frames of the plugins with every note in it.
 */
function useSame<T>(value: T): T {
  const text = useMemo(() => JSON.stringify(value), [value]);
  const kept = useRef({ text, value });
  if (kept.current.text !== text) kept.current = { text, value };
  return kept.current.value;
}
