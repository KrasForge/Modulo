import { describe, expect, it } from 'vitest';
import { cashFlowForecast } from '../financeForecast';
import { emptyFinance, type FinanceData, type RecurringItem, type Transaction } from '../finance';

const tx = (date: string, amount: number, counterparty: string, extra: Partial<Transaction> = {}): Transaction => ({ id: `${date}${counterparty}${amount}`, accountId: 'giro', date, amount, counterparty, purpose: '', hash: '', business: false, receiptIds: [], ...extra });
const rent: RecurringItem = { id: 'rent', name: 'Rent', kind: 'Contract', amount: 500, interval: 'Monthly', match: 'Landlord', renewalMonths: 0, noticeUnit: 'months' };
const base = (transactions: Transaction[], extra: Partial<FinanceData> = {}): FinanceData => ({
  ...emptyFinance(), accounts: [{ id: 'giro', name: 'Giro', kind: 'Checking', currency: 'EUR', openingBalance: 1000, archived: false }], transactions, ...extra,
});
const income = { categoryId: 'cat-other-income' };

describe('cash flow forecast', () => {
  it('has nothing to say without transactions', () => { expect(cashFlowForecast(base([]), '2026-12-08')).toBeUndefined(); });

  it('counts payments due between the last import and today', () => {
    const result = cashFlowForecast(base([tx('2026-11-03', -500, 'Landlord'), tx('2026-11-30', 0, 'Marker')], { recurring: [rent] }), '2026-12-08')!;
    expect(result).toMatchObject({ ledgerEnd: '2026-11-30', staleDays: 8, startBalance: 500 });
    expect(result.events[0]).toEqual({ date: '2026-12-03', name: 'Rent', amount: -500, kind: 'recurring' });
    expect(result.periods.map((item) => [item.days, item.bills])).toEqual([[7, 500], [30, 1000], [90, 2000], [365, 6500]]);
  });

  it('projects regular income, and shows the shortfall if missing income stays away', () => {
    const data = base([tx('2026-09-25', 900, 'Office', income), tx('2026-10-27', 900, 'Office', income), tx('2026-11-03', -500, 'Landlord'), tx('2026-11-30', 0, 'Marker')], { recurring: [rent] });
    const result = cashFlowForecast(data, '2026-12-08')!;
    expect(result.income).toEqual([expect.objectContaining({ name: 'Office', amount: 900, last: '2026-10-27', expected: '2026-11-27', missing: true })]);
    expect(result.events.filter((item) => item.kind === 'income')[0].date).toBe('2026-12-27');
    expect(result.shortfall).toBeUndefined();
    expect(result.shortfallWithoutMissing?.date).toBe('2027-04-03');
  });

  it('averages other spending; a returned debit cancels out and a refund from someone else does not hide it', () => {
    const spending = [tx('2026-11-01', -60, 'Shop'), tx('2026-11-10', -30, 'PayPal'), tx('2026-11-10', 30, 'PayPal'), tx('2026-11-20', 400, 'Refund'), tx('2026-11-30', -30, 'Shop')];
    const result = cashFlowForecast(base(spending), '2026-11-30')!;
    expect(result.periods[1].everyday).toBe(90);
    expect(result.everydayPerMonth).toBeCloseTo(91.25, 2);
  });

  it('ignores transfers, other currencies and investment accounts', () => {
    const data = base([tx('2026-11-01', -10, 'Shop'), tx('2026-11-02', -300, 'Savings', { categoryId: 'cat-transfers-savings' }), tx('2026-11-03', -999, 'Broker', { accountId: 'depot' })]);
    data.accounts.push({ id: 'depot', name: 'Depot', kind: 'Brokerage', currency: 'EUR', openingBalance: 5000, archived: false }, { id: 'usd', name: 'USD', kind: 'Checking', currency: 'USD', openingBalance: 5000, archived: false });
    const result = cashFlowForecast(data, '2026-11-02')!;
    expect(result.startBalance).toBe(690);
    expect(result.periods[0].everyday).toBe(35);
  });
});
