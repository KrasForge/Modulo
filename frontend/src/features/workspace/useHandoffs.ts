// Read and write Knowledge flow handoffs: one plugin-state record per handoff in the knowledge-flow
// namespace, so the app and the browser extension can add items without overwriting each other.
import { useEffect, useReducer, useRef, useState } from 'react';
import type { PluginStateClient, StateJson } from '../../services/pluginStateClient';
import { useOptionalPlugins } from './plugins/PluginProvider';
import { CAPTURE_JSON_SCHEMA, CAPTURE_SCHEMA, FLOW_PLUGIN_ID, HANDOFF_JSON_SCHEMA, HANDOFF_SCHEMA, STATUS_JSON_SCHEMA, STATUS_SCHEMA, TRAIL_JSON_SCHEMA, TRAIL_SCHEMA, newHandoff, parseCapture, parseHandoff, type Capture, type ExplorationTrail, type FlowStatus, type Handoff } from './knowledgeFlow';
import { request } from './workspaceTools/shared';

let schemaRegistered: Promise<unknown> | null = null;
/** One refresh loop per state client, however many components read the flow. */
const pollers = new Map<PluginStateClient, { users: number; timer: number }>();
function poll(state: PluginStateClient): () => void {
  const refresh = () => { if (state.status !== 'closed') void state.refreshAll().catch(() => undefined); };
  const current = pollers.get(state);
  if (current) { current.users += 1; }
  else { refresh(); pollers.set(state, { users: 1, timer: window.setInterval(refresh, 60_000) }); }
  return () => {
    const entry = pollers.get(state);
    if (!entry) return;
    entry.users -= 1;
    if (entry.users <= 0) { window.clearInterval(entry.timer); pollers.delete(state); }
  };
}
const STATUS_KEY = 'flow-status';
const TRAIL_KEY = 'exploration-trail';
const schemaPath = (id: string) => `/api/workspaces/personal/plugin-state-schemas/${FLOW_PLUGIN_ID}/${id}/1`;
/** Registers the handoff, capture and status schemas (also used by the browser extension) once per session. */
const registerSchema = () => (schemaRegistered ??= Promise.all([
  request(schemaPath(HANDOFF_SCHEMA), HANDOFF_JSON_SCHEMA, 'PUT'),
  request(schemaPath(CAPTURE_SCHEMA), CAPTURE_JSON_SCHEMA, 'PUT'),
  request(schemaPath(STATUS_SCHEMA), STATUS_JSON_SCHEMA, 'PUT'),
  request(schemaPath(TRAIL_SCHEMA), TRAIL_JSON_SCHEMA, 'PUT'),
]).catch((error) => { schemaRegistered = null; throw error; }));

export interface HandoffStore {
  ready: boolean;
  handoffs: Handoff[];
  /** Read later / Save source captures from the browser extension, waiting to be filed. */
  captures: Capture[];
  removeCapture: (id: string) => Promise<void>;
  status: FlowStatus | null;
  setStatus: (status: FlowStatus) => Promise<void>;
  /** Publish (or clear, with null) the running Exploration trail for the browser extension. */
  setTrail: (trail: ExplorationTrail | null) => Promise<void>;
  hasTrail: boolean;
  add: (input: Parameters<typeof newHandoff>[0]) => Promise<Handoff>;
  update: (id: string, patch: Partial<Pick<Handoff, 'status' | 'outcome' | 'note' | 'topic'>>) => Promise<void>;
}

export function useHandoffs(): HandoffStore {
  const plugins = useOptionalPlugins();
  const enabled = plugins?.isEnabled(FLOW_PLUGIN_ID) ?? false;
  const [client, setClient] = useState<PluginStateClient>();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  // The plugin context object changes on every workspace-state change. Depending on it re-ran this
  // effect, and each run refreshed the namespace, which changed state again: a request loop.
  const pluginsRef = useRef(plugins);
  pluginsRef.current = plugins;
  const available = Boolean(plugins);
  const sessionKey = plugins?.stateSessionKey;
  useEffect(() => {
    const plugins = pluginsRef.current;
    if (!plugins || !enabled) { setClient(undefined); return; }
    let disposed = false; let stop: (() => void) | undefined;
    let release: (() => void) | undefined;
    void plugins.state(FLOW_PLUGIN_ID).then((state) => {
      if (disposed) return;
      setClient(state); stop = state.watch(rerender);
      void registerSchema().catch(() => undefined);
      // Load the namespace, then poll: the browser extension writes handoffs from outside this tab.
      release = poll(state);
    }).catch(() => { if (!disposed) setClient(undefined); });
    return () => { disposed = true; stop?.(); release?.(); };
  }, [available, sessionKey, enabled]);

  const active = client && client.status !== 'closed' ? client : undefined;
  const handoffs = active ? active.list().filter((view) => view.schemaId === HANDOFF_SCHEMA).map((view) => parseHandoff(view.value)).filter((item): item is Handoff => Boolean(item)) : [];
  const captures = active ? active.list().filter((view) => view.schemaId === CAPTURE_SCHEMA).map((view) => parseCapture(view.value)).filter((item): item is Capture => Boolean(item)) : [];
  const statusView = active?.get(STATUS_KEY);
  const status = statusView && !statusView.deleted ? statusView.value as unknown as FlowStatus : null;
  return {
    ready: Boolean(active),
    handoffs,
    captures,
    removeCapture: async (id) => { if (active?.get(id)) await active.delete(id); },
    status,
    setStatus: async (next) => {
      if (!active) return;
      await registerSchema();
      await active.set(STATUS_KEY, next as unknown as StateJson, STATUS_SCHEMA, 1);
    },
    hasTrail: Boolean(active?.get(TRAIL_KEY) && !active.get(TRAIL_KEY)?.deleted),
    setTrail: async (trail) => {
      if (!active) return;
      if (!trail) { if (active.get(TRAIL_KEY) && !active.get(TRAIL_KEY)?.deleted) await active.delete(TRAIL_KEY); return; }
      await registerSchema();
      await active.set(TRAIL_KEY, trail as unknown as StateJson, TRAIL_SCHEMA, 1);
    },
    add: async (input) => {
      if (!active) throw new Error('Knowledge flow is not available.');
      await registerSchema();
      const handoff = newHandoff(input);
      await active.create(handoff.id, handoff as unknown as StateJson, HANDOFF_SCHEMA, 1);
      return handoff;
    },
    update: async (id, patch) => {
      if (!active) throw new Error('Knowledge flow is not available.');
      const current = parseHandoff(active.get(id)?.value);
      if (!current) throw new Error('This handoff no longer exists.');
      const next: Handoff = { ...current, ...patch, updatedAt: new Date().toISOString() };
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
      await active.set(id, next as unknown as StateJson, HANDOFF_SCHEMA, 1);
    },
  };
}
