import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginStateClient, StateRequestError, type StateRecord, type StateSnapshot, type StateTransport } from '../../../../services/pluginStateClient';
import { setSharedValue, sharedValue } from '../../../../services/sharedSession';
import { emptyLifeCollection, type LifeCollectionData, type LifeRecord } from '../../lifeStore';
import { newJournalEntry } from '../../plannerJournalModel';
import type * as PluginsContext from '../../plugins/pluginsContext';
import { MemoryStorage } from '../../../../services/legacy/browserLegacyStorage';
import { useLifeCollection } from '../../useLifeCollection';
import { JournalGate } from '../JournalGate';
import { openJournal } from '../useJournal';
import { JournalVaultDialog } from '../JournalVaultDialog';
import { encryptOldEntries, JOURNAL, JOURNAL_KEY, keepBoth, readJournal, settled, storedKey, writeJournal } from '../journalVault';
import { newVault, openEntry, openWithPassphrase, openWithRecovery, readVaultKey, sealEntry, withNewRecovery, withPassphrase, type VaultKey } from '../vaultCrypto';

const PASSPHRASE = 'correct horse battery', SECRET = 'Quarrelled with Kim';
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A server with one namespace each, which remembers everything it was ever sent. */
function server() {
  const stores = new Map<string, Map<string, StateRecord>>(), sent: string[] = [], state = { online: true };
  const transport = (namespace: string): StateTransport => {
    const records = stores.get(namespace) ?? new Map<string, StateRecord>();
    stores.set(namespace, records);
    const reach = () => { if (!state.online) throw new TypeError('Failed to fetch'); };
    const put = (key: string, expected: number, record: Omit<StateRecord, 'key' | 'version' | 'createdAt' | 'updatedAt'>) => {
      reach();
      const current = records.get(key);
      if ((current?.version ?? 0) !== expected) throw new StateRequestError(409, 'STATE_VERSION_CONFLICT', current && copy(current));
      const next = { ...record, key, version: expected + 1, createdAt: '', updatedAt: '' };
      records.set(key, copy(next));
      return copy(next);
    };
    return {
      list: async () => { reach(); return { records: [...records.values()].filter((one) => !one.deleted).map(copy) }; },
      get: async (key) => { reach(); return records.has(key) ? copy(records.get(key)!) : undefined; },
      put: async (key, { expectedVersion, ...record }) => { sent.push(`${namespace} ${key} ${JSON.stringify(record.value)}`); return put(key, expectedVersion, { ...record, deleted: false }); },
      delete: async (key, expected) => put(key, expected, { schemaId: records.get(key)!.schemaId, schemaVersion: 1, value: null, deleted: true }),
    };
  };
  return { stores, sent, state, client: (namespace: string, replica = 'a') => {
    const kept = new Map<string, StateSnapshot>();
    return PluginStateClient.open({ origin: 'https://modulo.example', issuer: 'i', subject: 's', workspace: 'personal', namespace, replica },
      { load: async (key) => kept.get(key) ?? null, save: async (key, value) => { kept.set(key, copy(value)); } }, transport(namespace), { autoRetry: false });
  } };
}
const entry = (id: string, notes: string, date = '2026-01-02'): LifeRecord => ({ ...newJournalEntry(date, 'Daily'), id, notes });
const journal = (...records: LifeRecord[]): LifeCollectionData => ({ ...emptyLifeCollection(), records });

let made: { key: Uint8Array; stored: VaultKey; recovery: string };
beforeEach(async () => { setSharedValue(JOURNAL_KEY, undefined); made ??= await newVault(PASSPHRASE); }, 30_000);

describe('the key of the journal', () => {
  it('opens with the passphrase or the recovery key, and with nothing else', async () => {
    expect(await openWithPassphrase(made.stored, PASSPHRASE)).toEqual(made.key);
    await expect(openWithPassphrase(made.stored, `${PASSPHRASE} `)).rejects.toThrow('does not open');
    expect(openWithRecovery(made.stored, made.recovery.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l'))).toEqual(made.key);
    const wrong = (made.recovery[0] === '7' ? '8' : '7') + made.recovery.slice(1);
    expect(() => openWithRecovery(made.stored, wrong)).toThrow('typing mistake');
    expect(() => openWithRecovery(made.stored, made.recovery.slice(5))).toThrow('no complete recovery key');
    await expect(newVault('too short')).rejects.toThrow('at least 12');
    // What the server gets has none of the three in it.
    const text = JSON.stringify(made.stored);
    for (const secret of [PASSPHRASE, made.recovery, btoa(String.fromCharCode(...made.key))]) expect(text).not.toContain(secret);
  }, 30_000);

  it('stays the same under a new passphrase and a new recovery key', async () => {
    const box = sealEntry(made.key, 'one', { notes: SECRET });
    const changed = await withPassphrase(made.stored, made.key, 'another passphrase');
    const key = await openWithPassphrase(changed, 'another passphrase');
    expect(openEntry(key, 'one', box)).toEqual({ notes: SECRET });
    await expect(openWithPassphrase(changed, PASSPHRASE)).rejects.toThrow();
    expect(openWithRecovery(changed, made.recovery)).toEqual(made.key);
    const next = withNewRecovery(changed, made.key);
    expect(openWithRecovery(next.stored, next.recovery)).toEqual(made.key);
    expect(() => openWithRecovery(next.stored, made.recovery)).toThrow('belongs to another journal');
  }, 30_000);

  it('is refused if its record is damaged or asks for too much memory', () => {
    expect(readVaultKey(copy(made.stored))).toEqual(made.stored);
    for (const wrong of [null, {}, { ...made.stored, format: 'v2' }, { ...made.stored, passphrase: { ...made.stored.passphrase, m: 2 ** 31 } }]) expect(() => readVaultKey(wrong)).toThrow();
  });

  it('gives each entry a box of its own that cannot be moved or changed', () => {
    const box = sealEntry(made.key, 'one', { notes: SECRET });
    expect(sealEntry(made.key, 'one', { notes: SECRET })).not.toBe(box);
    expect(sealEntry(made.key, 'one', { notes: `${SECRET}!` })).toHaveLength(box.length); // the length says little
    expect(() => openEntry(made.key, 'two', box)).toThrow();
    expect(() => openEntry(made.key, 'one', `${box.slice(0, 60)}${box[60] === 'A' ? 'B' : 'A'}${box.slice(61)}`)).toThrow();
  });
});

describe('the entries', () => {
  it('reach the server only encrypted, and only those that changed', async () => {
    const remote = server(), vault = await remote.client('journal-vault');
    const first = journal(entry('one', SECRET), entry('two', 'Rain', '2026-01-03'));
    await writeJournal(vault, made.key, emptyLifeCollection(), first);
    await settled(vault);
    expect(readJournal(vault, made.key, new Map())).toEqual({ damaged: 0, data: journal(first.records[1], first.records[0]) });
    const before = remote.sent.length;
    await writeJournal(vault, made.key, first, journal(first.records[0]));
    await writeJournal(vault, made.key, journal(first.records[0]), journal({ ...first.records[0], rating: 4 }));
    await settled(vault);
    expect(remote.sent.slice(before).map((one) => one.split(' ')[1])).toEqual(['one']);
    expect(readJournal(vault, made.key, new Map()).data.records.map((one) => [one.id, one.rating])).toEqual([['one', 4]]);
    expect(remote.sent.join()).not.toMatch(/Quarrelled|Rain|2026-01|Journal|Daily/);
    expect(readJournal(vault, (await newVault('some other passphrase')).key, new Map())).toMatchObject({ damaged: 1, data: { records: [] } });
  }, 30_000);

  it('from before are moved once, and are kept if anything goes wrong', async () => {
    const remote = server(), vault = await remote.client('journal-vault'), collections = await remote.client('life-collections');
    const old = journal(entry('one', SECRET), entry('two', 'Rain'));
    old.occurrenceCompletions = [{ recordId: 'one', date: '2026-01-02', done: true }];
    await collections.set(JOURNAL, copy(old) as never, 'modulo.workspace.life-collection', 1);
    await collections.set('travel-planner', copy(emptyLifeCollection()) as never, 'modulo.workspace.life-collection', 1);
    await settled(collections);
    remote.state.online = false;
    await expect(encryptOldEntries(vault, collections, made.key)).rejects.toThrow();
    expect(collections.get(JOURNAL)!.deleted).toBe(false);
    remote.state.online = true;
    expect(await encryptOldEntries(vault, collections, made.key)).toBe(2);
    expect(await encryptOldEntries(vault, collections, made.key)).toBe(0);
    const { data } = readJournal(vault, made.key, new Map());
    expect(data.records.map((one) => one.notes).sort()).toEqual([SECRET, 'Rain'].sort());
    expect(data.occurrenceCompletions).toEqual(old.occurrenceCompletions);
    expect(JSON.stringify([...remote.stores].map(([, records]) => [...records.values()]))).not.toContain('Quarrelled');
    expect(remote.stores.get('life-collections')!.get('travel-planner')!.deleted).toBe(false);
  });

  it('that only this browser still has are encrypted too, and leave the browser', async () => {
    const remote = server(), vault = await remote.client('journal-vault'), collections = await remote.client('life-collections');
    const browser = new MemoryStorage({ 'modulo-life-journal-reflection-v1': JSON.stringify(journal(entry('one', SECRET))) });
    remote.state.online = false;
    await expect(encryptOldEntries(vault, collections, made.key, browser)).rejects.toThrow();
    expect(browser.length).toBe(1);
    remote.state.online = true;
    expect(await encryptOldEntries(vault, collections, made.key, browser)).toBe(1);
    expect(browser.length).toBe(0);
    expect(readJournal(vault, made.key, new Map()).data.records.map((one) => one.notes)).toEqual([SECRET]);
    expect(remote.sent.join()).not.toContain('Quarrelled');
  });

  it('that two devices changed are both kept', async () => {
    const remote = server(), here = await remote.client('journal-vault', 'a'), there = await remote.client('journal-vault', 'b');
    const start = journal(entry('one', 'Morning'));
    await writeJournal(here, made.key, emptyLifeCollection(), start);
    await settled(here);
    await there.refreshAll();
    await writeJournal(there, made.key, start, journal(entry('one', 'Morning. There.')));
    await settled(there);
    await writeJournal(here, made.key, start, journal(entry('one', 'Morning. Here.')));
    await here.synchronize();
    expect(here.conflicts()).toHaveLength(1);
    await keepBoth(here, made.key);
    await settled(here);
    await there.refreshAll();
    for (const device of [here, there]) expect(readJournal(device, made.key, new Map()).data.records.map((one) => one.notes).sort()).toEqual(['Morning. Here.', 'Morning. There.']);
  });
});

const host = { clients: new Map<string, PluginStateClient>() };
vi.mock('../../plugins/pluginsContext', async (original) => ({ ...await original<typeof PluginsContext>(),
  usePlugins: () => ({ stateSessionKey: 's', isEnabled: () => true, workspaceState: async (name: string) => host.clients.get(name)! }) }));

function Entries() {
  const [data, persist, ready] = useLifeCollection(JOURNAL);
  return <><p>{ready ? `${data.records.length} entries: ${data.records.map((one) => one.notes).join()}` : 'not ready'}</p>
    <button onClick={() => persist((now) => ({ ...now, records: [entry('new', 'Sun', '2026-02-01'), ...now.records] }))}>Write</button></>;
}

it('is set up, closed and opened again in the dialog', async () => {
  const remote = server(), user = userEvent.setup();
  const vault = await remote.client('journal-vault'), collections = await remote.client('life-collections');
  host.clients = new Map([['journal-vault', vault], ['life-collections', collections]]);
  await collections.set(JOURNAL, copy(journal(entry('one', SECRET))) as never, 'modulo.workspace.life-collection', 1);
  await settled(collections);
  render(<MemoryRouter><JournalVaultDialog /><JournalGate><Entries /></JournalGate></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: 'Open the journal' }));
  expect(await screen.findByText(/1 existing entry will be encrypted/)).toBeVisible();
  const field = screen.getByLabelText('New passphrase');
  expect(field).toHaveAttribute('autocomplete', 'new-password');
  await user.type(field, PASSPHRASE);
  await user.type(screen.getByLabelText('The same once more'), PASSPHRASE);
  await user.click(screen.getByRole('button', { name: 'Encrypt the journal' }));
  const recovery = (await screen.findByLabelText('Recovery key', {}, { timeout: 20_000 })).textContent!;
  expect(collections.get(JOURNAL)!.deleted).toBe(false); // nothing is moved before the recovery key is stored
  expect(screen.getByRole('button', { name: 'Go on' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: 'I have stored the recovery key.' }));
  await user.click(screen.getByRole('button', { name: 'Go on' }));
  expect(await screen.findByText(`1 entries: ${SECRET}`)).toBeVisible();
  expect(collections.get(JOURNAL)!.deleted).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Write' }));
  expect(await screen.findByText(`2 entries: Sun,${SECRET}`)).toBeVisible();
  await waitFor(() => expect(vault.get('new')).toBeDefined());
  await act(() => settled(vault));

  act(() => { setSharedValue(JOURNAL_KEY, undefined); });
  expect(screen.queryByText(/entries:/)).toBeNull();
  act(openJournal);
  await user.type(await screen.findByLabelText('Passphrase'), 'not the passphrase');
  await user.click(within('Open the journal'));
  expect(await screen.findByRole('alert', {}, { timeout: 20_000 })).toHaveTextContent('does not open');
  expect(sharedValue(JOURNAL_KEY)).toBeUndefined();
  await user.click(screen.getByRole('button', { name: 'I have lost the passphrase' }));
  await user.type(screen.getByLabelText('Recovery key'), recovery);
  await user.click(within('Open the journal'));
  expect(await screen.findByText('Change the passphrase')).toBeVisible();
  expect(sharedValue(JOURNAL_KEY)).toEqual(openWithRecovery(storedKey(vault)!, recovery));
  expect(remote.sent.filter((one) => one.startsWith('journal-vault')).join()).not.toMatch(/Quarrelled|Sun|correct horse/);
}, 60_000);
/** The button in the dialog; the one behind it is hidden while the dialog is open. */
const within = (name: string) => screen.getAllByRole('button', { name }).at(-1)!;
