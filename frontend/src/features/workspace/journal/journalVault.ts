import type { PluginStateClient, StateJson } from '../../../services/pluginStateClient';
import { legacyBrowserStorage, readLegacyValue, type LegacyStorage } from '../../../services/legacy/browserLegacyStorage';
import { emptyLifeCollection, lifeStoreKey, parseLifeCollection, type LifeCollectionData, type LifeRecord } from '../lifeStore';
import { nameOf, openEntry, readVaultKey, sealEntry, type VaultKey } from './vaultCrypto';

/** Where the encrypted journal is: one record for the wrapped key, one for each entry. */
export const VAULT = 'journal-vault', KEY_RECORD = 'key', KEY_SCHEMA = 'modulo.journal-key', ENTRY_SCHEMA = 'modulo.journal-entry';
/** The value that Modulo's page shares with the journal and the planner while the journal is open. */
export const JOURNAL_KEY = 'journal-key';
/** Asks Modulo's page for its dialog. The passphrase never gets into the frame of a plugin. */
export const OPEN_JOURNAL = 'modulo:open-journal';
export const JOURNAL = 'journal-reflection';
/** What the journal ticked off on single days. Not an entry, and as secret as one. */
const DAYS = 'days';

/** Must not begin with `modulo.workspace.`: records of that kind are merged field by field, which would mix two boxes. */
const write = (client: PluginStateClient, key: Uint8Array, id: string, value: unknown) =>
  client.set(id, { box: sealEntry(key, id, value) } satisfies StateJson, ENTRY_SCHEMA, 1);
const box = (value: unknown) => String((value as { box?: unknown } | null)?.box ?? '');

export function storedKey(client: PluginStateClient): VaultKey | null {
  const record = client.get(KEY_RECORD);
  return record && !record.deleted ? readVaultKey(record.value) : null;
}

/** What was decrypted, by box, so that a change of one entry does not decrypt all. */
export type Opened = Map<string, unknown>;

export function readJournal(client: PluginStateClient, key: Uint8Array, known: Opened): { data: LifeCollectionData; damaged: number } {
  const records: unknown[] = [], used: Opened = new Map();
  let days: unknown = [], damaged = 0;
  for (const record of client.list()) {
    if (record.key === KEY_RECORD || record.deleted) continue;
    const sealed = box(record.value), name = `${record.key} ${sealed}`;
    try {
      const value = known.get(name) ?? openEntry(key, record.key, sealed);
      used.set(name, value);
      if (record.key === DAYS) days = value; else records.push(value);
    } catch { damaged++; }
  }
  known.clear();
  for (const [name, value] of used) known.set(name, value);
  const data = parseLifeCollection({ records, occurrenceCompletions: days });
  data.records.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.id.localeCompare(b.id));
  return { data, damaged };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Writes the entries that differ, and only these. */
export async function writeJournal(client: PluginStateClient, key: Uint8Array, before: LifeCollectionData, after: LifeCollectionData): Promise<void> {
  const old = new Map(before.records.map((one) => [one.id, one]));
  for (const record of after.records) {
    if (!same(old.get(record.id), record)) await write(client, key, record.id, record);
    old.delete(record.id);
  }
  for (const id of old.keys()) await client.delete(id);
  if (!same(before.occurrenceCompletions, after.occurrenceCompletions)) await write(client, key, DAYS, after.occurrenceCompletions);
}

/** Two devices wrote the same entry. A text cannot be merged unseen, so both are kept. */
export async function keepBoth(client: PluginStateClient, key: Uint8Array): Promise<void> {
  for (const { key: id, conflict } of client.conflicts()) {
    if (id === KEY_RECORD || !conflict) continue;
    const other = conflict.remote;
    const mine = client.get(id);
    let copy: LifeRecord | undefined;
    if (other && !other.deleted && id !== DAYS) {
      try {
        const theirs = openEntry(key, id, box(other.value));
        const [record] = parseLifeCollection({ records: [theirs] }).records;
        // Every open window does this, so all of them have to find the same name for the copy.
        if (record && (mine?.deleted || !same(openEntry(key, id, box(mine?.value)), theirs)))
          copy = mine?.deleted ? undefined : { ...record, id: `${id.slice(0, 100)}-${nameOf(box(other.value))}`, title: `${record.title} (from another device)` };
      } catch { continue; } // not ours to decide: it stays a conflict
    }
    if (copy && client.get(copy.id)?.deleted !== false) await write(client, key, copy.id, copy);
    await client.resolve(id, mine?.deleted && other && !other.deleted ? 'remote' : 'local');
  }
}

export class JournalNotSaved extends Error {}

/** Waits until the server has everything; without that nothing may be deleted. */
export async function settled(client: PluginStateClient): Promise<void> {
  await client.synchronize();
  if (client.pendingCount || client.conflicts().length) throw new JournalNotSaved('The server did not confirm everything. Check the connection and try again.');
}

/** What is still readable. The server's version of an entry goes before the browser's, which is older. */
function readable(collections: PluginStateClient, browser: LegacyStorage | null): LifeCollectionData {
  const old = collections.get(JOURNAL), local = readLegacyValue(lifeStoreKey(JOURNAL), browser);
  const server = old && !old.deleted ? parseLifeCollection(old.value) : emptyLifeCollection();
  const here = local === null ? emptyLifeCollection() : parseLifeCollection(JSON.parse(local));
  const known = new Set(server.records.map((one) => one.id));
  return { ...server, records: [...server.records, ...here.records.filter((one) => !known.has(one.id))],
    occurrenceCompletions: [...server.occurrenceCompletions, ...here.occurrenceCompletions.filter((day) => !server.occurrenceCompletions.some((one) => same(one, day)))] };
}

/**
 * Moves entries from before the encryption: those on the server, and those a browser still has from the time
 * before accounts kept them. The readable ones go only after the server has every encrypted entry and each of
 * them was opened again. It can be called again at any time, and does nothing twice.
 */
export async function encryptOldEntries(vault: PluginStateClient, collections: PluginStateClient, key: Uint8Array, browser = legacyBrowserStorage()): Promise<number> {
  const { records, occurrenceCompletions } = readable(collections, browser);
  const old = collections.get(JOURNAL), local = readLegacyValue(lifeStoreKey(JOURNAL), browser);
  if ((!old || old.deleted) && local === null) return 0;
  const there = readJournal(vault, key, new Map()).data;
  const known = new Set(there.records.map((one) => one.id));
  const missing = records.filter((one) => !known.has(one.id));
  await writeJournal(vault, key, there, { version: 1, records: [...there.records, ...missing],
    occurrenceCompletions: [...there.occurrenceCompletions, ...occurrenceCompletions.filter((day) => !there.occurrenceCompletions.some((one) => same(one, day)))] });
  await settled(vault);
  await vault.refreshAll();
  const now = new Set(readJournal(vault, key, new Map()).data.records.map((one) => one.id));
  if (records.some((one) => !now.has(one.id))) throw new JournalNotSaved('Not every entry could be read back. The old ones were left as they are.');
  if (old && !old.deleted) {
    await collections.delete(JOURNAL, { value: old.value });
    await settled(collections);
  }
  browser?.removeItem(lifeStoreKey(JOURNAL));
  return records.length;
}
export const oldEntries = (collections: PluginStateClient, browser = legacyBrowserStorage()): number => readable(collections, browser).records.length;
