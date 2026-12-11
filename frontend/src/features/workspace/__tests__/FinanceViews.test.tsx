import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetView, NetWorthView, SubscriptionsView, TransactionsView } from '../FinanceViews';
import { FinanceReviewView } from '../FinanceReview';
import { FINANCE_NAMESPACE, FINANCE_SCHEMA, emptyFinance, parseFinance, type FinanceData } from '../finance';
import { isVaulted, parseFinanceStored } from '../financeVault';
import { resetFinanceSession } from '../useFinance';
import { addDays, isoDate } from '../planner';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = () => parseFinanceStored(memory.current.value(FINANCE_NAMESPACE, 'data') ?? emptyFinance());
const plain = (): FinanceData => { const value = stored(); if (isVaulted(value)) throw new Error('vaulted'); return value; };
const today = isoDate(new Date());
const giro = { id: 'giro', name: 'Girokonto', kind: 'Checking' as const, currency: 'EUR', openingBalance: 0, archived: false };

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  resetFinanceSession();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Money views', () => {
  it('adds an account, then imports a CSV statement into it', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<NetWorthView />);
    await settle();
    await user.click(screen.getAllByRole('button', { name: 'Add account' })[0]);
    await user.type(screen.getByLabelText('Name'), 'Girokonto');
    const buttons = screen.getAllByRole('button', { name: 'Add account' });
    await user.click(buttons[buttons.length - 1]);
    await settle();
    expect(plain().accounts).toEqual([expect.objectContaining({ name: 'Girokonto', kind: 'Checking' })]);
    unmount();

    render(<TransactionsView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Import statement' }));
    const csv = 'Buchungstag;Empfänger;Verwendungszweck;Betrag;Saldo\n02.11.2026;REWE;Einkauf;-45,67;954,33\n01.11.2026;Arbeitgeber GmbH;Gehalt;1.000,00;1.000,00\n';
    await user.upload(screen.getByLabelText('Statement file'), new File([csv], 'nov.csv', { type: 'text/csv' }));
    await settle();
    expect(await screen.findByText(/2 transactions found/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 2 lines' }));
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 transactions.');
    const data = plain();
    expect(data.transactions.map((tx) => [tx.date, tx.amount, tx.counterparty])).toEqual([['2026-11-02', -45.67, 'REWE'], ['2026-11-01', 1000, 'Arbeitgeber GmbH']]);
    expect(data.balances).toEqual([expect.objectContaining({ date: '2026-11-02', amount: 954.33, source: 'import' })]);
    expect(screen.getByText('REWE')).toBeInTheDocument();
  });

  it('tracks a subscription detected in the ledger', async () => {
    const dates = [-90, -60, -30].map((offset) => addDays(today, offset));
    const seed: FinanceData = {
      ...emptyFinance(), accounts: [giro],
      transactions: dates.map((date, index) => ({ id: `t${index}`, accountId: 'giro', date, amount: -12.99, counterparty: 'Spotify AB', purpose: 'Premium', hash: `h${index}`, business: false, receiptIds: [] })),
    };
    memory.current.seed(FINANCE_NAMESPACE, 'data', seed, FINANCE_SCHEMA);
    const user = userEvent.setup();
    render(<SubscriptionsView />);
    await settle();
    const panel = () => screen.getByRole('heading', { name: /Found in your transactions/ }).closest('section')!;
    const found = panel();
    expect(within(found).getByText('Spotify AB')).toBeInTheDocument();
    await user.click(within(found).getByRole('button', { name: 'Track' }));
    await settle();
    expect(plain().recurring).toEqual([expect.objectContaining({ name: 'Spotify AB', interval: 'Monthly', amount: 12.99 })]);
    expect(within(panel()).getByText('Nothing new found')).toBeInTheDocument();
  });

  it('reviews a returned debit, a missing category and an estimated balance', async () => {
    const line = (id: string, amount: number, counterparty: string, purpose = '') => ({ id, accountId: 'giro', date: addDays(today, -2), amount, counterparty, purpose, hash: id, business: false, receiptIds: [], categoryId: id === 'kiosk' ? undefined : 'cat-health' });
    memory.current.seed(FINANCE_NAMESPACE, 'data', { ...emptyFinance(), accounts: [{ ...giro, openingBalance: 500, balanceStatus: 'estimated' }], transactions: [line('out', -20, 'Gym'), line('back', 20, 'Gym', 'Nicht bezahlt'), line('kiosk', -3, 'Kiosk')] } satisfies FinanceData, FINANCE_SCHEMA);
    const user = userEvent.setup();
    const { unmount } = render(<FinanceReviewView />);
    await settle();
    expect(screen.getByText('Gym: debit was returned')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Kiosk/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark Gym as paid' }));
    await settle();
    expect(plain().settledReturns).toHaveLength(1);
    expect(screen.queryByText('Gym: debit was returned')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Balance of Girokonto'), '123,45');
    await user.click(screen.getByRole('button', { name: 'Save balance' }));
    await settle();
    expect(plain().balances).toEqual([expect.objectContaining({ amount: 123.45, date: today, source: 'manual' })]);
    expect(screen.queryByText('Balances to confirm')).not.toBeInTheDocument();
    unmount();
    render(<BudgetView />);
    await settle();
    expect(screen.getByText('Safe to spend')).toBeInTheDocument();
    expect(screen.getByText('Regular income')).toBeInTheDocument();
  });

  it('encrypts the finance record, locks, and unlocks with the passphrase', async () => {
    memory.current.seed(FINANCE_NAMESPACE, 'data', { ...emptyFinance(), accounts: [giro] }, FINANCE_SCHEMA);
    const user = userEvent.setup();
    render(<NetWorthView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Privacy' }));
    await user.type(screen.getByLabelText('New passphrase'), 'long enough passphrase');
    await user.type(screen.getByLabelText('Repeat passphrase'), 'long enough passphrase');
    await user.click(screen.getByRole('button', { name: 'Encrypt' }));
    await screen.findByText(/Encrypted\./, undefined, { timeout: 5000 });
    await settle();
    const sealed = stored();
    expect(isVaulted(sealed)).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain('Girokonto');

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    expect(screen.getByText('Finance data is encrypted')).toBeInTheDocument();
    expect(screen.queryByText('Girokonto')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Passphrase'), 'wrong passphrase!');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alert', undefined, { timeout: 5000 })).toHaveTextContent('Wrong passphrase');
    await user.clear(screen.getByLabelText('Passphrase'));
    await user.type(screen.getByLabelText('Passphrase'), 'long enough passphrase');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('Girokonto', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(parseFinance(emptyFinance()).accounts).toEqual([]);
  }, 20000);
});
