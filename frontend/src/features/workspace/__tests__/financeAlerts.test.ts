import { describe, expect, it } from 'vitest';
import { financeAlerts, reviewQueue } from '../financeAlerts';
import { cashFlowForecast, safeToSpend } from '../financeForecast';
import { incomeDates, incomeStatuses, openItems, payeeOf } from '../financeOpen';
import { balanceState, detectRecurring, emptyFinance, importStatement, monthlyCost, netWorthAt, nextInterval, parseFinance, type FinanceData, type IncomeSource, type RecurringItem, type Transaction } from '../finance';

let count = 0;
const tx = (date: string, amount: number, counterparty: string, purpose = '', extra: Partial<Transaction> = {}): Transaction => ({ id: `t${count += 1}`, accountId: 'giro', date, amount, counterparty, purpose, hash: `h${count}`, business: false, receiptIds: [], ...extra });
const base = (transactions: Transaction[], extra: Partial<FinanceData> = {}): FinanceData => ({ ...emptyFinance(), accounts: [{ id: 'giro', name: 'Giro', kind: 'Checking', currency: 'EUR', openingBalance: 1000, archived: false }], transactions, ...extra });
const sub = (patch: Partial<RecurringItem>): RecurringItem => ({ id: 'r', name: 'Health', kind: 'Insurance', amount: 100, interval: 'Monthly', match: 'Health Fund', renewalMonths: 0, noticeUnit: 'months', ...patch });
const income = (patch: Partial<IncomeSource> = {}): IncomeSource => ({ id: 'i', name: 'Grant', amount: 900, interval: 'Monthly', match: 'Office', remindDays: 60, ...patch });
const money = (value: number) => `${value.toFixed(2)} EUR`;
const titles = (data: FinanceData, today: string) => financeAlerts(data, today, money).map((item) => item.title);
const returned = (date: string, amount: number, party: string, purpose = '') => [tx(date, -amount, party, purpose), tx(date, amount, party, `${purpose.slice(0, 12)} Nicht bezahlt Fehlende Deckung`)];

describe('open payments', () => {
  it('names the shop behind a PayPal debit', () => {
    expect(payeeOf(tx('2026-01-01', -5, 'PayPal Europe', '105/PP.41.PP/. Host GmbH, Ihr Einkauf bei Host GmbH'))).toBe('Host GmbH');
    expect(payeeOf(tx('2026-01-01', -5, 'PayPal Europe', '105/. , Ihr Einkauf bei'))).toBe('');
    expect(payeeOf(tx('2026-01-01', -5, 'Bakery', 'Bread'))).toBe('Bakery');
    expect(payeeOf(tx('2026-01-01', -5, 'First Data GmbH', 'SumUp .Falafel GmbH/Street 1/Berlin'))).toBe('Falafel GmbH');
  });

  it('keeps a returned debit open until the same payee gets the same amount', () => {
    const shop = '105/. Host GmbH, Ihr Einkauf bei Host GmbH';
    const data = base([...returned('2026-09-22', 27.77, 'PayPal Europe', shop), tx('2026-09-25', -27.77, 'PayPal Europe', '106/. Other Shop, Ihr Einkauf bei Other Shop')]);
    expect(openItems(data, '2026-10-31')).toEqual([expect.objectContaining({ kind: 'returned', name: 'Host GmbH', amount: 27.77, date: '2026-09-22' })]);
    expect(openItems({ ...data, transactions: [...data.transactions, tx('2026-10-01', -27.77, 'PayPal Europe', shop)] }, '2026-10-31')).toEqual([]);
    expect(openItems({ ...data, settledReturns: [openItems(data, '2026-10-31')[0].key] }, '2026-10-31')).toEqual([]);
  });

  it('does not take the next regular instalment for the missing one', () => {
    const data = base([...returned('2026-09-15', 100, 'Health Fund'), tx('2026-10-15', -100, 'Health Fund')], { recurring: [sub({})] });
    expect(openItems(data, '2026-10-31')).toHaveLength(1);
    expect(openItems({ ...data, transactions: [...data.transactions, tx('2026-10-20', -100, 'Health Fund')] }, '2026-10-31')).toEqual([]);
  });

  it('counts two returned debits separately', () => {
    const data = base([...returned('2026-09-01', 10, 'Gym'), ...returned('2026-09-08', 10, 'Gym'), tx('2026-09-12', -10, 'Gym')]);
    expect(openItems(data, '2026-09-30')).toHaveLength(1);
  });

  it('adds open payments to the forecast', () => {
    const data = base([tx('2026-11-30', -1, 'Shop')], { openPayments: [{ id: 'b1', name: 'Dentist', amount: 50, dueDate: '2026-12-20' }, { id: 'b2', name: 'Done', amount: 70, paidOn: '2026-11-01' }] });
    const events = cashFlowForecast(data, '2026-12-01')!.events;
    expect(events).toEqual([{ date: '2026-12-20', name: 'Dentist', amount: -50, kind: 'open' }]);
  });
});

describe('regular income', () => {
  const paid = [tx('2026-09-25', 900, 'Office'), tx('2026-10-27', 900, 'Office'), tx('2026-11-30', -1, 'Shop')];
  it('marks income late only after three days without it', () => {
    expect(incomeStatuses(base(paid, { incomes: [income()] }), '2026-11-29')[0]).toMatchObject({ expected: '2026-11-27', missing: false });
    expect(incomeStatuses(base(paid, { incomes: [income()] }), '2026-11-30')[0]).toMatchObject({ missing: true });
  });
  it('stops at the end of the approval and does not double a tracked source', () => {
    const statuses = incomeStatuses(base(paid.map((item) => ({ ...item, categoryId: 'cat-other-income' })), { incomes: [income({ approvedUntil: '2027-01-31' })] }), '2026-11-30');
    expect(statuses).toHaveLength(1);
    expect(incomeDates(statuses[0], '2026-12-01', '2027-12-01')).toEqual(['2026-12-27', '2027-01-27']);
  });
  it('expects a first payment from the start date and keeps month ends', () => {
    const [status] = incomeStatuses(base([], { incomes: [income({ match: undefined, startDate: '2027-01-31' })] }), '2026-12-31');
    expect(incomeDates(status, '2027-01-01', '2027-04-01')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
  });
});

describe('safe to spend', () => {
  it('subtracts every bill before the next income', () => {
    const data = base([tx('2026-11-20', 900, 'Office'), tx('2026-11-30', 0, 'Marker')], { incomes: [income()], recurring: [sub({ match: undefined, startDate: '2026-12-05' }), sub({ id: 'later', match: undefined, startDate: '2026-12-25' })] });
    expect(safeToSpend(cashFlowForecast(data, '2026-11-30')!, '2026-11-30')).toEqual({ amount: 1800, perDay: 90, until: '2026-12-20', income: 'Grant', bills: 100 });
  });
  it('does not rely on late income, and gives no figure without a balance', () => {
    const data = base([tx('2026-10-27', 900, 'Office'), tx('2026-11-30', 0, 'Marker')], { incomes: [income()], recurring: [sub({ amount: 2000, match: undefined, startDate: '2026-12-05' })] });
    expect(safeToSpend(cashFlowForecast(data, '2026-11-30')!, '2026-11-30')).toMatchObject({ amount: -100, perDay: 0, until: '2026-12-30', income: undefined });
    data.accounts[0].balanceStatus = 'unknown';
    expect(safeToSpend(cashFlowForecast(data, '2026-11-30')!, '2026-11-30')).toBeUndefined();
  });
});

describe('alerts', () => {
  it('reports what went wrong, without amounts in the pushed text', () => {
    const data = base([tx('2026-10-27', 900, 'Office'), ...returned('2026-11-10', 20, 'Gym'), tx('2026-10-29', -7, 'Music'), tx('2026-11-29', -13, 'Music'), tx('2026-11-30', -1, 'Shop')], {
      incomes: [income({ approvedUntil: '2027-01-31' })], openPayments: [{ id: 'b', name: 'Dentist', amount: 50, dueDate: '2026-11-01' }],
      recurring: [sub({ id: 'm', name: 'Music', kind: 'Subscription', amount: 13, match: 'Music' }), sub({ id: 'rent', name: 'Rent', amount: 5000, match: undefined, startDate: '2026-12-05' })],
    });
    const alerts = financeAlerts(data, '2026-12-03', money);
    expect(alerts.map((item) => item.title)).toEqual(['Grant has not paid', 'Grant: renew the approval', 'Dentist is overdue', 'Gym: debit was returned', 'The balance will not cover what is due', 'Music got more expensive']);
    expect(alerts.map((item) => item.push).join(' ')).not.toMatch(/EUR|\d+\.\d{2}\b/);
    expect(financeAlerts({ ...data, dismissedAlerts: [alerts[0].id] }, '2026-12-03', money).map((item) => item.title)).not.toContain('Grant has not paid');
    expect(financeAlerts(data, '2026-12-04', money).map((item) => item.id)).toEqual(alerts.map((item) => item.id));
  });
  it('stays quiet for ordinary variation', () => {
    const data = base([tx('2026-10-12', -53, 'Phone'), tx('2026-11-12', -59, 'Phone'), tx('2026-11-13', -1, 'Shop')], { recurring: [sub({ name: 'Phone', kind: 'Utility', amount: 59, match: 'Phone' })] });
    expect(titles(data, '2026-11-14')).toEqual([]);
    expect(titles(data, '2026-12-01')).toEqual(['Bank data is out of date']);
  });
  it('says nothing about a shortfall when the balance is unknown', () => {
    const data = base([tx('2026-11-30', -10, 'Shop')], { recurring: [sub({ amount: 9000, match: undefined, startDate: '2026-12-02' })] });
    expect(titles(data, '2026-12-01')).toEqual(['The balance will not cover what is due']);
    data.accounts[0].balanceStatus = 'unknown';
    expect(titles(data, '2026-12-01')).toEqual([]);
  });
});

describe('review queue', () => {
  it('lists missing categories, shops, receipts and balances', () => {
    const data = base([tx('2026-11-01', -5, 'PayPal Europe', '1/. , Ihr Einkauf bei', { categoryId: 'cat-shopping' }), tx('2026-11-02', -5, 'Kiosk'), tx('2026-11-03', -5, 'Host', '', { categoryId: 'cat-shopping', business: true }), tx('2026-11-04', -5, 'Shop', '', { categoryId: 'cat-shopping' })]);
    data.accounts[0].balanceStatus = 'estimated';
    const queue = reviewQueue(data, '2026-12-01');
    expect(queue.transactions.map((item) => item.reasons)).toEqual([['receipt'], ['category'], ['merchant']]);
    expect(queue.balances).toEqual([expect.objectContaining({ state: 'estimated' })]);
    expect(reviewQueue({ ...data, balances: [{ id: 'b', accountId: 'giro', date: '2026-11-30', amount: 5, source: 'manual' }] }, '2026-12-01').balances).toEqual([]);
  });
});

describe('model details', () => {
  it('leaves an account without a known balance out of net worth', () => {
    const data = base([tx('2026-11-01', -500, 'Shop')]);
    data.accounts[0].balanceStatus = 'unknown';
    expect(netWorthAt(data, '2026-12-01')).toMatchObject({ net: 0, unknown: [expect.objectContaining({ id: 'giro' })] });
    expect(balanceState(data, 'giro', '2026-12-01')).toBe('unknown');
  });
  it('supports payments every four weeks', () => {
    expect(nextInterval('2026-11-26', 'Every 4 weeks')).toBe('2026-12-24');
    expect(monthlyCost({ amount: 12, interval: 'Every 4 weeks' })).toBe(13);
    const dates = ['2026-09-04', '2026-10-02', '2026-10-30'];
    expect(detectRecurring(base(dates.map((date) => tx(date, -20, 'Gym'))), '2026-11-10')[0]).toMatchObject({ interval: 'Every 4 weeks', nextExpected: '2026-11-27' });
  });
  it('skips the same payment from another format, once per ledger entry', () => {
    const meta = { fileName: 'x', format: 'CSV' as const };
    const pdf = { date: '2026-11-02', amount: -5, counterparty: 'EDEKA MUSTER, BERLIN', purpose: 'EDEKA MUSTER, BERLIN//BERLIN/DE 2026-11-01T15:04:31 Folgenr.004' };
    const csv = { ...pdf, counterparty: 'Edeka Muster', purpose: 'Berlin DE 2026-11-01T15:04' };
    const first = importStatement(base([]), 'giro', { rows: [pdf], errors: [] }, meta).data;
    expect(importStatement(first, 'giro', { rows: [csv], errors: [] }, meta)).toMatchObject({ added: 0, skipped: 1, likely: 1 });
    expect(importStatement(first, 'giro', { rows: [csv, { ...csv, purpose: 'Berlin DE 2026-11-01T19:00' }], errors: [] }, meta)).toMatchObject({ added: 1, likely: 1 });
    expect(importStatement(first, 'giro', { rows: [pdf, csv], errors: [] }, meta)).toMatchObject({ added: 1, skipped: 1, likely: 0 });
    expect(importStatement(first, 'giro', { rows: [{ ...csv, counterparty: 'Bakery', purpose: 'Bread' }], errors: [] }, meta)).toMatchObject({ added: 1 });
    expect(importStatement(first, 'giro', { rows: [csv], errors: [] }, { ...meta, keepSimilar: true })).toMatchObject({ added: 1 });
  });
  it('reads records saved before these fields existed', () => {
    const old: Partial<FinanceData> = base([tx('2026-11-01', -5, 'Shop')]);
    for (const key of ['incomes', 'openPayments', 'settledReturns', 'dismissedAlerts'] as const) delete old[key];
    expect(parseFinance(old)).toMatchObject({ incomes: [], openPayments: [], settledReturns: [], dismissedAlerts: [] });
    const full = base([], { incomes: [income({ approvedUntil: '2027-01-31' })], openPayments: [{ id: 'b', name: 'Bill', amount: 5 }], settledReturns: ['k'], dismissedAlerts: ['a'] });
    expect(parseFinance(JSON.parse(JSON.stringify(full)))).toEqual(parseFinance(full));
  });
});
