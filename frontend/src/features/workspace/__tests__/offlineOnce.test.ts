// What people record on a phone without a connection: a set, an expense, a drill. Each has to arrive exactly once.
import { describe, expect, it } from 'vitest';
import { PluginStateClient, StateRequestError, type StateJson, type StatePersistence, type StateRecord, type StateSnapshot, type StateTransport } from '../../../services/pluginStateClient';
import { emptyFinance, parseFinance, type Transaction } from '../finance';
import { scheduleFlashcard } from '../foundationActions';
import type { LifeRecord } from '../lifeStore';
import { parseWorkoutPlanner } from '../workoutPlanner';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const json = (value: unknown) => clone(value) as StateJson;

class Server implements StateTransport {
  record?: StateRecord;
  online = true;
  loseAnswer = false;
  private reach() { if (!this.online) throw new TypeError('Failed to fetch'); }
  get = async () => { this.reach(); return this.record && clone(this.record); };
  put = async (key: string, request: { expectedVersion: number; schemaId: string; schemaVersion: number; value: StateJson }) => {
    this.reach();
    if ((this.record?.version ?? 0) !== request.expectedVersion) throw new StateRequestError(409, 'STATE_VERSION_CONFLICT', this.record && clone(this.record));
    this.record = { key, schemaId: request.schemaId, schemaVersion: request.schemaVersion, version: request.expectedVersion + 1, value: clone(request.value),
      deleted: false, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' };
    if (this.loseAnswer) { this.loseAnswer = false; throw new TypeError('Failed to fetch'); }
    return clone(this.record);
  };
  delete = async () => { throw new Error('not used'); };
}
const storage = (): StatePersistence => {
  const kept = new Map<string, StateSnapshot>();
  return { load: async (key) => (kept.has(key) ? clone(kept.get(key)!) : null), save: async (key, value) => { kept.set(key, clone(value)); } };
};

const card: LifeRecord = { id: 'card', title: 'Ohm', status: 'New', date: '', category: 'Physics', values: { deck: 'Physics' }, log: [] } as unknown as LifeRecord;
const wallet = { ...emptyFinance(), accounts: [{ id: 'cash', name: 'Cash', kind: 'Cash' as const, currency: 'EUR', openingBalance: 0, archived: false }] };
const expense = (id: string, amount: number): Transaction => ({ id, accountId: 'cash', date: '2026-12-24', amount, counterparty: 'Shop', purpose: '', hash: id, business: false, receiptIds: [] });
const workout = (done: string[]) => parseWorkoutPlanner({ workouts: [{ id: 'w', date: '2026-12-24', title: 'Legs', type: 'Strength', durationMinutes: 60, done: false,
  exercises: ['set-1', 'set-2', 'set-3'].map((id) => ({ id, name: 'Squat 5 × 100 kg', done: done.includes(id) })) }] });
const cards = (...records: LifeRecord[]) => ({ version: 1, records });

const CASES = [
  { what: 'gym sets', schema: 'modulo.workspace.workout-planner', start: workout([]), here: workout(['set-1', 'set-2']), elsewhere: workout(['set-3']),
    both: (value: never) => expect((value as ReturnType<typeof workout>).workouts[0].exercises.map((set) => set.done)).toEqual([true, true, true]) },
  { what: 'expenses', schema: 'modulo.workspace.finance', start: parseFinance(wallet), here: parseFinance({ ...wallet, transactions: [expense('here', -5)] }),
    elsewhere: parseFinance({ ...wallet, transactions: [expense('elsewhere', -7)] }),
    both: (value: never) => expect((value as { transactions: Transaction[] }).transactions.map((one) => one.id).sort()).toEqual(['elsewhere', 'here']) },
  { what: 'drill reviews', schema: 'modulo.workspace.life', start: cards(card, { ...card, id: 'other' }), here: cards(scheduleFlashcard(card, 'Good'), { ...card, id: 'other' }),
    elsewhere: cards(card, scheduleFlashcard({ ...card, id: 'other' }, 'Easy')),
    both: (value: never) => expect((value as { records: LifeRecord[] }).records.map((one) => [one.id, one.values.reps, one.log.length])).toEqual([['card', '1', 1], ['other', '1', 1]]) },
];

describe.each(CASES)('$what recorded without a connection', ({ schema, start, here, elsewhere, both }) => {
  const scope = { origin: 'https://modulo.example', issuer: 'i', subject: 'alice', workspace: 'personal', namespace: 'n' };
  async function offline() {
    const server = new Server(), kept = storage();
    const open = (replica: string, persistence = storage()) => PluginStateClient.open({ ...scope, replica }, persistence, server, { autoRetry: false });
    let phone = await open('phone', kept);
    await phone.set('data', json(start), schema, 1);
    await phone.synchronize();
    server.online = false;
    await phone.set('data', json(here), schema, 1);
    await phone.synchronize().catch(() => undefined);
    phone.close();
    phone = await open('phone', kept);
    return { server, phone, open };
  }

  it('arrive once, also when the app was closed and the first answer is lost', async () => {
    const { server, phone } = await offline();
    server.online = true;
    server.loseAnswer = true;
    await phone.synchronize();
    await phone.synchronize();
    expect(server.record?.value).toEqual(json(here));
    expect(server.record?.version).toBe(2);
    expect(phone.get('data')?.pending).toBe(false);
  });

  it('are joined with what was recorded elsewhere, also when the first answer is lost', async () => {
    const { server, phone, open } = await offline();
    server.online = true;
    const desktop = await open('desktop');
    await desktop.refresh('data');
    await desktop.set('data', json(elsewhere), schema, 1);
    await desktop.synchronize();
    server.loseAnswer = true;
    await phone.synchronize();
    await phone.synchronize();
    expect(phone.conflicts()).toEqual([]);
    both(server.record!.value as never);
  });
});

it('a card reviewed on two devices is shown as a conflict and keeps both reviews', async () => {
  const server = new Server();
  const scope = { origin: 'https://modulo.example', issuer: 'i', subject: 'alice', workspace: 'personal', namespace: 'n' };
  const open = (replica: string) => PluginStateClient.open({ ...scope, replica }, storage(), server, { autoRetry: false });
  const [phone, desktop] = [await open('phone'), await open('desktop')];
  await phone.set('data', json(cards(card)), 'modulo.workspace.life', 1);
  await phone.synchronize();
  await desktop.refresh('data');
  await phone.set('data', json(cards(scheduleFlashcard(card, 'Again'))), 'modulo.workspace.life', 1);
  await desktop.set('data', json(cards(scheduleFlashcard(card, 'Easy'))), 'modulo.workspace.life', 1);
  await desktop.synchronize();
  await phone.synchronize();
  expect(phone.status).toBe('conflict');
  const [found] = phone.conflicts();
  const grade = (value: unknown) => (value as { records: LifeRecord[] }).records[0].values.lastGrade;
  expect([grade(found.value), grade(found.conflict!.remote!.value)]).toEqual(['Again', 'Easy']);
});
