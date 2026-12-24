import { modulo } from './connect';
import type { StateChange } from '../broker';
import { viewOfEntry, type PluginStateClient, type StateEntry, type StateJson, type StateSnapshot, type StateSyncStatus, type StateView } from '../../../../../services/pluginStateClient';

type Expected = { value: StateJson | undefined };
interface Remote {
  partition: string;
  set: (key: string, value: StateJson, schemaId: string, version: number, expected?: Expected) => Promise<void>;
  create: (key: string, value: StateJson, schemaId: string, version: number) => Promise<void>;
  delete: (key: string, expected?: Expected) => Promise<void>;
  refresh: (key: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  resolve: (key: string, choice: 'remote' | 'local') => Promise<void>;
  synchronize: () => Promise<void>;
}

/** A copy of a client that lives in Modulo's page. Reads answer at once; writes go there and come back as a change. */
export class StateCopy implements Pick<PluginStateClient, keyof PluginStateClient> {
  partition = '';
  status: StateSyncStatus = 'idle';
  error: string | undefined;
  private sequence = 0;
  private remote!: Remote;
  private readonly entries = new Map<string, StateEntry>();
  private readonly listeners = new Set<() => void>();

  static async open(kind: 'plugin' | 'workspace' | 'backup', namespace: string): Promise<PluginStateClient> {
    const copy = new StateCopy();
    copy.remote = await modulo.call<Remote>('open', kind, namespace, (change: StateChange) => copy.take(change));
    copy.partition = copy.remote.partition;
    return copy as unknown as PluginStateClient;
  }

  private take(change: StateChange): void {
    for (const entry of change.entries) this.entries.set(entry.key, entry);
    for (const key of change.gone) this.entries.delete(key);
    this.sequence = change.sequence;
    this.status = change.status as StateSyncStatus;
    this.error = change.error;
    if (change.closed) this.entries.clear();
    for (const listener of [...this.listeners]) { try { listener(); } catch { /* observer isolation */ } }
  }
  get pendingCount(): number { return [...this.entries.values()].filter((entry) => entry.pending).length; }
  get(key: string): StateView | undefined { const entry = this.entries.get(key); return entry && viewOfEntry(entry); }
  list(): StateView[] { return [...this.entries.values()].map(viewOfEntry).filter((view) => !view.deleted); }
  conflicts(): StateView[] { return [...this.entries.values()].filter((entry) => entry.conflict).map(viewOfEntry); }
  recoverySnapshot(): StateSnapshot { return structuredClone({ format: 1, partition: this.partition, sequence: this.sequence, entries: [...this.entries.values()] }); }
  watch(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  set(key: string, value: StateJson, schemaId: string, version: number, expected?: Expected) { return this.remote.set(key, value, schemaId, version, expected); }
  create(key: string, value: StateJson, schemaId: string, version: number) { return this.remote.create(key, value, schemaId, version); }
  delete(key: string, expected?: Expected) { return this.remote.delete(key, expected); }
  refresh(key: string) { return this.remote.refresh(key); }
  refreshAll() { return this.remote.refreshAll(); }
  resolve(key: string, choice: 'remote' | 'local') { return this.remote.resolve(key, choice); }
  synchronize() { return this.remote.synchronize(); }
  /** The client belongs to Modulo; a plugin only stops listening. */
  close(): void { this.listeners.clear(); }
}
