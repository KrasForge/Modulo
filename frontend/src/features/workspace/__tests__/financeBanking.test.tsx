import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyFinance, parseFinance, type Account, type FinanceData } from '../finance';
import { consentState, linkAccount, parseBankCallback, syncAccount, syncStartDate, unlinkSession, type BankingApi, type BankSession } from '../financeBanking';
import { BankConnectionsPanel } from '../FinanceBankingPanel';
import type { FinanceUpdate } from '../useFinance';

const session: BankSession = {
  sessionId: 's-1', aspspName: 'ING', aspspCountry: 'DE', validUntil: '2027-05-20T10:00:00Z',
  accounts: [{ uid: 'acc-1', iban: 'DE02500105170137075030', name: 'Girokonto', currency: 'EUR', product: '' }],
};
const giro: Account = { id: 'giro', name: 'Giro', kind: 'Checking', currency: 'EUR', openingBalance: 0, archived: false, reference: '…5030' };

function fakeApi(overrides: Partial<BankingApi> = {}): BankingApi {
  return {
    status: vi.fn(async () => ({ provider: 'Enable Banking', configured: true, missing: [], redirectUrl: 'http://modulo.localhost:8080/app/wealth-balance-sheet' })),
    aspsps: vi.fn(async () => [{ name: 'ING', country: 'DE', logo: '', beta: false, maximumConsentValidity: 15552000 }]),
    startAuth: vi.fn(async () => ({ url: 'https://bank.example/approve', state: 'st', validUntil: '2027-05-20T10:00:00Z' })),
    completeAuth: vi.fn(async () => session),
    sessions: vi.fn(async () => []),
    deleteSession: vi.fn(async () => ({ deleted: true })),
    transactions: vi.fn(async () => ({
      pending: 1,
      transactions: [
        { entryReference: 'e1', date: '2026-11-02', amount: -45.67, currency: 'EUR', counterparty: 'REWE', purpose: 'Einkauf' },
        { entryReference: 'e2', date: '2026-11-01', amount: 3200, currency: 'EUR', counterparty: 'Arbeitgeber AG', purpose: 'Gehalt' },
        { entryReference: 'e3', date: '2026-11-01', amount: -10, currency: 'USD', counterparty: 'Other currency', purpose: '' },
      ],
    })),
    balance: vi.fn(async () => ({ amount: 954.33, currency: 'EUR', type: 'CLBD', date: '2026-11-02' })),
    ...overrides,
  };
}

describe('bank sync helpers', () => {
  it('parses the bank redirect, including a pasted address and errors', () => {
    expect(parseBankCallback('?code=abc&state=xyz')).toEqual({ code: 'abc', state: 'xyz', error: undefined });
    expect(parseBankCallback('http://modulo.localhost:8080/app/wealth-balance-sheet?state=xyz&code=abc#top')).toMatchObject({ code: 'abc', state: 'xyz' });
    expect(parseBankCallback('?error=access_denied&error_description=Cancelled%20by%20user&state=x')).toMatchObject({ error: 'Cancelled by user' });
    expect(parseBankCallback('?view=1')).toBeUndefined();
  });

  it('links, tracks consent and syncs without duplicates', async () => {
    let data: FinanceData = { ...emptyFinance(), accounts: [giro] };
    data = linkAccount(data, 'giro', session, session.accounts[0], new Date('2026-11-20T00:00:00Z'));
    const link = data.accounts[0].bankLink!;
    expect(link).toMatchObject({ sessionId: 's-1', accountUid: 'acc-1', aspspName: 'ING', validUntil: '2027-05-20T10:00:00Z' });
    expect(consentState(link, '2026-11-23')).toBe('ok');
    expect(consentState(link, '2027-05-10')).toBe('expiring');
    expect(consentState(link, '2027-06-01')).toBe('expired');
    expect(syncStartDate(link, '2026-11-23')).toBe('2025-11-23');

    const api = fakeApi();
    const first = await syncAccount(api, data.accounts[0], '2026-11-23', new Date('2026-11-23T08:00:00Z'));
    data = first.update(data);
    expect(first.result).toMatchObject({ added: 2, skipped: 0, pending: 1, balance: 954.33 });
    expect(data.transactions.map((tx) => [tx.amount, tx.counterparty])).toEqual([[-45.67, 'REWE'], [3200, 'Arbeitgeber AG']]);
    expect(data.balances).toEqual([expect.objectContaining({ amount: 954.33, date: '2026-11-02', source: 'import' })]);
    expect(data.imports.at(-1)).toMatchObject({ format: 'Bank sync', added: 2 });
    expect(data.accounts[0].bankLink?.lastSyncedAt).toBe('2026-11-23T08:00:00.000Z');
    expect(syncStartDate(data.accounts[0].bankLink!, '2026-11-24')).toBe('2026-11-16');

    const again = await syncAccount(api, data.accounts[0], '2026-11-24');
    const before = data.imports.length;
    data = again.update(data);
    expect(again.result).toMatchObject({ added: 0, skipped: 2 });
    expect(data.transactions).toHaveLength(2);
    expect(data.imports).toHaveLength(before);
    expect(parseFinance(JSON.parse(JSON.stringify(data))).accounts[0].bankLink).toEqual(data.accounts[0].bankLink);

    expect(unlinkSession(data, 's-1').accounts[0].bankLink).toBeUndefined();
  });
});

describe('Bank connections panel', () => {
  let data: FinanceData;
  const persist = (update: FinanceUpdate) => { data = update(data); return true; };

  beforeEach(() => {
    data = { ...emptyFinance(), accounts: [giro] };
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    // jsdom lacks the pointer-capture and scrolling APIs Radix Select calls.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

  it('explains what is missing when the server is not set up', async () => {
    const api = fakeApi({ status: vi.fn(async () => ({ provider: 'Enable Banking', configured: false, missing: ['MODULO_ENABLEBANKING_APP_ID'], redirectUrl: '' })) });
    render(<BankConnectionsPanel data={data} persist={persist} today="2026-11-23" api={api} />);
    expect(await screen.findByText('Bank connections are not set up yet')).toBeInTheDocument();
    expect(screen.getByText(/MODULO_ENABLEBANKING_APP_ID/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect bank' })).not.toBeInTheDocument();
  });

  it('finishes the bank redirect, links the matching account and syncs it', async () => {
    window.history.replaceState(null, '', '/app/wealth-balance-sheet?code=abc&state=st');
    const api = fakeApi();
    const user = userEvent.setup();
    const { rerender } = render(<BankConnectionsPanel data={data} persist={persist} today="2026-11-23" api={api} />);
    expect(await screen.findByText('Link ING accounts')).toBeInTheDocument();
    expect(api.completeAuth).toHaveBeenCalledWith('abc', 'st');
    expect(window.location.search).toBe('');
    // The IBAN ends in the account's reference, so the existing account is proposed.
    expect(screen.getByRole('combobox', { name: /Girokonto/ })).toHaveTextContent('Giro');
    await user.click(screen.getByRole('button', { name: 'Save and sync' }));
    rerender(<BankConnectionsPanel data={data} persist={persist} today="2026-11-23" api={api} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    rerender(<BankConnectionsPanel data={data} persist={persist} today="2026-11-23" api={api} />);
    expect(data.accounts).toHaveLength(1);
    expect(data.accounts[0].bankLink?.accountUid).toBe('acc-1');
    expect(api.transactions).toHaveBeenCalledWith('acc-1', '2025-11-23');
    expect(data.transactions).toHaveLength(2);
    expect(await screen.findByText(/Synced 1 account: 2 new transactions, 1 pending/)).toBeInTheDocument();
  });

  it('starts an approval by sending the browser to the bank', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign, search: '', pathname: '/', hash: '' });
    const api = fakeApi();
    const user = userEvent.setup();
    render(<BankConnectionsPanel data={data} persist={persist} today="2026-11-23" api={api} />);
    await user.click(await screen.findByRole('button', { name: 'Connect bank' }));
    await act(async () => { await Promise.resolve(); });
    await user.click(screen.getByRole('combobox', { name: 'Bank' }));
    await user.click(await screen.findByRole('option', { name: 'ING' }));
    await user.click(screen.getByRole('button', { name: 'Continue to bank' }));
    expect(api.startAuth).toHaveBeenCalledWith('ING', 'DE');
    expect(assign).toHaveBeenCalledWith('https://bank.example/approve');
  });
});
