import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { LedgerView } from '../LedgerView';
import { money } from '../ledger';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
const answer = (status: number, body: unknown = {}) => ({ ok: status === 200, status, json: async () => body });
beforeEach(() => { request.mockReset(); });

test('shows what Metron added up', async () => {
  request.mockResolvedValue(answer(200, {
    snapshotId: 's1', recordedAt: '2026-02-07T00:00:00Z', months: [{ month: '2026-01', currency: 'EUR', incoming: 250000, outgoing: -123456 }],
    counterparties: [{ name: 'Miete', currency: 'EUR', amount: -123456, bookings: 1 }],
    recent: [{ bookedOn: '2026-01-02', account: '0001', counterparty: '', purpose: 'Rent', currency: 'EUR', amount: -123456 }],
  }));
  render(<LedgerView />);
  expect(await screen.findByText(money(126544, 'EUR'))).toBeTruthy();
  expect(screen.getByText('Miete')).toBeTruthy();
  expect(screen.getByText('No name')).toBeTruthy();
  expect(money(-150, '???')).toBe('-1.50 ???');
});

test('an answer that is not a ledger counts as unavailable', async () => {
  request.mockResolvedValue(answer(200, []));
  render(<LedgerView />);
  expect(await screen.findByText('The ledger cannot be read')).toBeTruthy();
});

test('no ledger is not a failure, and a failure can be tried again', async () => {
  request.mockResolvedValueOnce(answer(404));
  const { unmount } = render(<LedgerView />);
  expect(await screen.findByText('No ledger for this account')).toBeTruthy();
  unmount();
  request.mockResolvedValueOnce(answer(503)).mockResolvedValueOnce(answer(404));
  render(<LedgerView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No ledger for this account')).toBeTruthy();
});
