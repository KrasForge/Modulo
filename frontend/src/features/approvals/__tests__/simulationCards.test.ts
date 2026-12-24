import { expect, test } from 'vitest';
import { frameOf, isPendingCard, still, type StoredCard } from '../simulationCards';
import failure from '../../../../tests/fixtures/simulation-card.json';

const record = (value: object): StoredCard => ({ key: 'k', version: 1, schemaId: 's', schemaVersion: 1, value: value as StoredCard['value'] });

test('only complete pending cards are shown', () => {
  expect(isPendingCard(record(failure))).toBe(true);
  expect(isPendingCard(record({ ...failure, card: { ...failure.card, run: null } }))).toBe(true);
  const broken = [{ ...failure, status: 'accepted' }, { status: 'pending' }, { ...failure, card: { ...failure.card, summary: [1] } }, { ...failure, card: { ...failure.card, run: { model: null } } }];
  expect(broken.map(value => isPendingCard(record(value)))).toEqual([false, false, false, false]);
});

test('pictures and fields come from the record and from nowhere else', () => {
  const value = record({ ...failure, frame: 'AQID' }).value;
  expect(still(value)).toMatch(/^data:image/);
  expect(still({ ...value, picture: 'data:image/svg+xml;base64,AAAA' })).toBeUndefined();
  expect(new Uint8Array(frameOf(value)!)).toEqual(new Uint8Array([1, 2, 3]));
  expect(frameOf({ ...value, frame: '%' })).toBeUndefined();
});
