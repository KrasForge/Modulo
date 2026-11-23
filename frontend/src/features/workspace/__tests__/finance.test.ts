import { describe, expect, it } from 'vitest';
import {
  accountBalance,
  addMonths,
  allowanceSummary,
  applyRules,
  budgetLines,
  detectCsvMapping,
  detectRecurring,
  emptyFinance,
  euerExpenseFor,
  goalProgress,
  importStatement,
  monthEnd,
  monthSummary,
  netWorthAt,
  parseAmount,
  parseCsv,
  parseFinance,
  parseStatementDate,
  portfolio,
  reapplyRules,
  recurringStatus,
  removeAccount,
  removeCategory,
  statementFromCamt,
  statementFromCsv,
  taxCsv,
  taxSummary,
  undoImport,
  type Account,
  type FinanceData,
  type RecurringItem,
  type Transaction,
} from '../finance';
import { deriveVaultKey, isVaulted, openFinance, parseFinanceStored, sealFinance } from '../financeVault';

const checking: Account = { id: 'giro', name: 'Giro', kind: 'Checking', currency: 'EUR', openingBalance: 0, archived: false };
const tx = (overrides: Partial<Transaction>): Transaction => ({
  id: `tx-${Math.random()}`, accountId: 'giro', date: '2026-11-01', amount: -10, counterparty: '', purpose: '', hash: String(Math.random()), business: false, receiptIds: [], ...overrides,
});
const withData = (patch: Partial<FinanceData>): FinanceData => ({ ...emptyFinance(), accounts: [checking], ...patch });

describe('statement parsing', () => {
  it('reads German and English amounts', () => {
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('-12,30')).toBe(-12.3);
    expect(parseAmount('12,30-')).toBe(-12.3);
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('€ 5')).toBe(5);
    expect(parseAmount('1.000')).toBe(1000);
    expect(parseAmount('12.5')).toBe(12.5);
    expect(parseAmount('-1.234,50 EUR')).toBe(-1234.5);
    expect(parseAmount('abc')).toBeUndefined();
  });

  it('reads statement dates', () => {
    expect(parseStatementDate('31.12.2026')).toBe('2026-12-31');
    expect(parseStatementDate('1.2.26')).toBe('2026-02-01');
    expect(parseStatementDate('2026-03-04T00:00')).toBe('2026-03-04');
    expect(parseStatementDate('13.13.2026')).toBeUndefined();
  });

  it('parses quoted CSV with the detected delimiter', () => {
    expect(parseCsv('a;"b;c";"say ""hi"""\r\n1;2;3\n')).toEqual([['a', 'b;c', 'say "hi"'], ['1', '2', '3']]);
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('finds the header below a bank preamble and maps German columns', () => {
    const csv = [
      '"Kontonummer:";"DE12 3456";',
      '"Zeitraum:";"01.11.2026 - 30.11.2026";',
      '',
      '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"Betrag (€)"',
      '"03.11.26";"03.11.26";"Gebucht";"Me";"REWE Markt GmbH";"Einkauf 123";"Ausgang";"-45,67"',
      '"01.11.26";"01.11.26";"Gebucht";"Employer AG";"Me";"Gehalt November";"Eingang";"3.200,00"',
    ].join('\n');
    const parsed = statementFromCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual([
      { date: '2026-11-03', amount: -45.67, counterparty: 'REWE Markt GmbH', purpose: 'Einkauf 123', balance: undefined },
      { date: '2026-11-01', amount: 3200, counterparty: 'Employer AG', purpose: 'Gehalt November', balance: undefined },
    ]);
  });

  it('supports debit/credit columns and a running balance', () => {
    const mapping = detectCsvMapping(['Buchungstag', 'Empfänger', 'Verwendungszweck', 'Soll', 'Haben', 'Saldo']);
    expect(mapping).toMatchObject({ date: 0, debit: 3, credit: 4, payee: 1, purpose: 2, balance: 5 });
    expect(detectCsvMapping(['Buchungstag', 'Valutadatum', 'Auftraggeber / Begünstigter', 'Buchungstext', 'Verwendungszweck', 'Saldo', 'Betrag', 'Umsatzart'])).toMatchObject({ date: 0, counterparty: 2, purpose: 4, balance: 5, amount: 6 });
    const parsed = statementFromCsv('Buchungstag;Empfänger;Verwendungszweck;Soll;Haben;Saldo\n01.11.2026;Shop;x;12,00;;988,00\n02.11.2026;Boss;Lohn;;100,00;1.088,00');
    expect(parsed.rows.map((row) => [row.amount, row.balance])).toEqual([[-12, 988], [100, 1088]]);
  });

  it('reads CAMT.053 entries and the closing balance', () => {
    const xml = `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">100.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-10-31</Dt></Dt></Bal>
  <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">85.01</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-02</Dt></Dt></Bal>
  <Ntry><Amt Ccy="EUR">14.99</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-11-02</Dt></BookgDt>
    <NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Netflix International</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Abo November</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
    const parsed = statementFromCamt(xml);
    expect(parsed.rows).toEqual([{ date: '2026-11-02', amount: -14.99, counterparty: 'Netflix International', purpose: 'Abo November' }]);
    expect(parsed.closingBalance).toEqual({ date: '2026-11-02', amount: 85.01 });
    expect(statementFromCamt('<nope').errors).toHaveLength(1);
  });
});

describe('import', () => {
  const rows = [
    { date: '2026-11-01', amount: -3.5, counterparty: 'Café', purpose: 'Coffee' },
    { date: '2026-11-01', amount: -3.5, counterparty: 'Café', purpose: 'Coffee' },
    { date: '2026-11-02', amount: -45.67, counterparty: 'REWE', purpose: 'Einkauf' },
  ];

  it('skips overlapping lines but keeps genuine repeats, applies rules, and can be undone', () => {
    let data = withData({ rules: [{ id: 'r', pattern: 'rewe', field: 'counterparty', categoryId: 'cat-groceries' }] });
    const first = importStatement(data, 'giro', { rows, errors: [] }, { fileName: 'a.csv', format: 'CSV' });
    expect([first.added, first.skipped]).toEqual([3, 0]);
    expect(first.data.transactions.find((item) => item.counterparty === 'REWE')).toMatchObject({ categoryId: 'cat-groceries', categorySource: 'rule' });
    const overlap = importStatement(first.data, 'giro', { rows: [...rows, { date: '2026-11-03', amount: -1, counterparty: 'Kiosk', purpose: '' }], errors: [] }, { fileName: 'b.csv', format: 'CSV' });
    expect([overlap.added, overlap.skipped]).toEqual([1, 3]);
    data = undoImport(overlap.data, overlap.batch.id);
    expect(data.transactions).toHaveLength(3);
    expect(data.imports).toHaveLength(1);
  });

  it('records the closing balance from a statement', () => {
    const result = importStatement(withData({}), 'giro', { rows, closingBalance: { date: '2026-11-02', amount: 500 }, errors: [] }, { fileName: 'x.xml', format: 'CAMT.053' });
    expect(result.data.balances).toEqual([expect.objectContaining({ accountId: 'giro', date: '2026-11-02', amount: 500, source: 'import' })]);
    expect(accountBalance(result.data, 'giro', '2026-11-02')).toBe(500);
  });

  it('never overwrites a manual category when rules run again', () => {
    const data = withData({
      rules: [{ id: 'r', pattern: 'amazon', field: 'any', categoryId: 'cat-shopping', business: true }],
      transactions: [tx({ counterparty: 'AMAZON EU', categoryId: 'cat-education', categorySource: 'manual' }), tx({ counterparty: 'Amazon Payments' })],
    });
    const { data: next, changed } = reapplyRules(data);
    expect(changed).toBe(2);
    expect(next.transactions.map((item) => [item.categoryId, item.business])).toEqual([['cat-education', true], ['cat-shopping', true]]);
    expect(applyRules({ rules: [] }, data.transactions[0])).toEqual(data.transactions[0]);
  });
});

describe('balances and net worth', () => {
  it('rolls transactions forward from the latest snapshot', () => {
    const data = withData({
      accounts: [checking, { ...checking, id: 'card', name: 'Card', kind: 'Credit card' }, { ...checking, id: 'usd', name: 'US', currency: 'USD' }, { ...checking, id: 'depot', name: 'Depot', kind: 'Brokerage' }],
      balances: [{ id: 'b', accountId: 'giro', date: '2026-10-31', amount: 1000, source: 'manual' }, { id: 'c', accountId: 'card', date: '2026-10-31', amount: -300, source: 'manual' }, { id: 'u', accountId: 'usd', date: '2026-10-31', amount: 50, source: 'manual' }],
      transactions: [tx({ date: '2026-10-30', amount: -999 }), tx({ date: '2026-11-05', amount: -100 }), tx({ date: '2026-11-20', amount: 2000 })],
      holdings: [{ id: 'h', name: 'MSCI World', assetClass: 'Equity', accountId: 'depot', quantity: 10, costBasis: 800, prices: [{ date: '2026-11-01', price: 100 }] }],
    });
    expect(accountBalance(data, 'giro', '2026-11-10')).toBe(900);
    const worth = netWorthAt(data, '2026-11-30');
    expect(worth.groups).toEqual({ Cash: 2900, Investments: 1000, 'Other assets': 0, Debts: -300 });
    expect(worth.net).toBe(3600);
    expect(worth.excluded.map((item) => item.id)).toEqual(['usd']);
    expect(removeAccount(data, 'depot').holdings[0].accountId).toBeUndefined();
  });

  it('handles month arithmetic at month ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', -12)).toBe('2025-11-15');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
  });
});

describe('budget', () => {
  it('tracks spent vs available with rollover and pace', () => {
    const data = withData({
      categories: emptyFinance().categories.map((category) => category.id === 'cat-groceries' ? { ...category, monthlyBudget: 400, rollover: true } : category.id === 'cat-eating-out' ? { ...category, monthlyBudget: 100 } : category),
      transactions: [
        tx({ date: '2026-10-10', amount: -300, categoryId: 'cat-groceries' }),
        tx({ date: '2026-11-03', amount: -250, categoryId: 'cat-groceries' }),
        tx({ date: '2026-11-04', amount: 20, categoryId: 'cat-groceries' }),
        tx({ date: '2026-11-05', amount: -120, categoryId: 'cat-eating-out' }),
        tx({ date: '2026-11-01', amount: 3000, categoryId: 'cat-salary' }),
        tx({ date: '2026-11-02', amount: -500, categoryId: 'cat-transfers-savings' }),
        tx({ date: '2026-11-06', amount: -15 }),
      ],
    });
    const lines = budgetLines(data, '2026-11', '2026-11-10');
    expect(lines.find((line) => line.category.id === 'cat-groceries')).toMatchObject({ carried: 100, available: 500, spent: 230, remaining: 270, status: 'ahead' });
    expect(lines.find((line) => line.category.id === 'cat-eating-out')).toMatchObject({ carried: 0, spent: 120, status: 'over' });
    expect(monthSummary(data, '2026-11')).toEqual({ month: '2026-11', income: 3000, expenses: 365, net: 2635, savingsRate: 88, uncategorized: 1 });
    // 3 groceries lines plus the one that was never categorized.
    expect(removeCategory(data, 'cat-groceries').transactions.filter((item) => !item.categoryId)).toHaveLength(4);
  });
});

describe('subscriptions and contracts', () => {
  it('detects steady monthly payments and ignores one-offs and tracked items', () => {
    const monthly = ['2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'].map((date, index) => tx({ date, amount: index === 3 ? -17.99 : -13.99, counterparty: 'Netflix International B.V.' }));
    const gym = ['2026-09-01', '2026-10-01', '2026-11-01'].map((date) => tx({ date, amount: -29.9, counterparty: 'FitX' }));
    const random = [tx({ date: '2026-10-20', amount: -80, counterparty: 'Mediamarkt' }), tx({ date: '2026-11-02', amount: -12, counterparty: 'Mediamarkt' })];
    const data = withData({ transactions: [...monthly, ...gym, ...random], recurring: [{ id: 'g', name: 'Gym', kind: 'Membership', amount: 29.9, interval: 'Monthly', match: 'fitx', renewalMonths: 0, noticeUnit: 'months' }] });
    const found = detectRecurring(data, '2026-11-23');
    expect(found).toEqual([expect.objectContaining({ name: 'Netflix International B.V.', interval: 'Monthly', amount: 17.99, count: 4, nextExpected: '2026-12-03' })]);
    expect(detectRecurring({ ...data, dismissedRecurring: [found[0].key] }, '2026-11-23')).toEqual([]);
  });

  it('works out renewals, the notice deadline and price increases', () => {
    const item: RecurringItem = { id: 'r', name: 'Mobile', kind: 'Contract', amount: 20, interval: 'Monthly', match: 'telekom', startDate: '2024-12-15', termEnd: '2026-12-15', renewalMonths: 12, noticeValue: 1, noticeUnit: 'months' };
    const data = withData({ transactions: [tx({ date: '2026-10-15', amount: -20, counterparty: 'Telekom' }), tx({ date: '2026-11-15', amount: -25, counterparty: 'Telekom' })] });
    expect(recurringStatus(data, item, '2026-11-01')).toMatchObject({ termEnd: '2026-12-15', cancelBy: '2026-11-15', state: 'cancel-soon', nextPayment: '2026-12-15', priceChange: { from: 20, to: 25, date: '2026-11-15' }, monthly: 20, yearly: 240 });
    expect(recurringStatus(data, item, '2026-11-20').state).toBe('notice-missed');
    expect(recurringStatus(data, item, '2027-01-10')).toMatchObject({ termEnd: '2027-12-15', cancelBy: '2027-11-15', state: 'active' });
    expect(recurringStatus(data, { ...item, renewalMonths: 0 }, '2027-01-10').state).toBe('ended');
    expect(recurringStatus(data, { ...item, cancelledOn: '2026-11-10' }, '2026-11-20')).toMatchObject({ state: 'cancelled', nextPayment: undefined });
    expect(recurringStatus(data, { ...item, interval: 'Yearly', amount: 120 }, '2026-11-01').monthly).toBe(10);
  });
});

describe('investments, goals and tax', () => {
  it('values holdings, drift and rebalancing, and the allowance split', () => {
    const data = withData({
      holdings: [
        { id: 'a', name: 'World', assetClass: 'Equity', quantity: 10, costBasis: 900, prices: [{ date: '2026-10-01', price: 90 }, { date: '2026-11-01', price: 120 }], targetPercent: 80 },
        { id: 'b', name: 'Bonds', assetClass: 'Bonds', quantity: 1, costBasis: 300, prices: [], targetPercent: 20 },
      ],
      allowances: [{ id: 'x', year: 2026, institution: 'Bank A', amount: 801 }, { id: 'y', year: 2026, institution: 'Broker', amount: 300 }],
    });
    const result = portfolio(data, '2026-11-23');
    expect(result).toMatchObject({ total: 1500, cost: 1200, gain: 300, targetTotal: 100 });
    expect(result.rows.map((row) => [row.holding.id, row.value, row.priced, row.weight, row.drift, row.rebalance])).toEqual([['a', 1200, true, 80, 0, 0], ['b', 300, false, 20, 0, 0]]);
    expect(allowanceSummary(data, 2026)).toMatchObject({ limit: 1000, assigned: 1101, remaining: -101, over: true });
  });

  it('forecasts goals from contributions or a linked account', () => {
    const data = withData({ balances: [{ id: 'b', accountId: 'giro', date: '2026-11-01', amount: 1500, source: 'manual' }] });
    const goal = { id: 'g', name: 'Laptop', target: 3000, saved: 1000, monthlyContribution: 250, deadline: '2027-03-31', done: false };
    expect(goalProgress(data, goal, '2026-11-23')).toEqual({ saved: 1000, remaining: 2000, percent: 33, monthsNeeded: 8, eta: '2027-07-23', requiredMonthly: 500, onTrack: false });
    expect(goalProgress(data, { ...goal, accountId: 'giro' }, '2026-11-23')).toMatchObject({ saved: 1500, monthsNeeded: 6, eta: '2027-05-23' });
    expect(goalProgress(data, { ...goal, saved: 3000 }, '2026-11-23')).toMatchObject({ remaining: 0, percent: 100, onTrack: true });
  });

  it('sums tax-relevant items, flags missing receipts and exports CSV', () => {
    const data = withData({ transactions: [
      tx({ date: '2026-03-01', amount: -250, counterparty: 'Malerbetrieb', purpose: 'Rechnung 12', taxCategory: 'Handwerkerleistungen (§35a)', receiptIds: [42] }),
      tx({ date: '2026-05-01', amount: -50, counterparty: 'UNICEF', taxCategory: 'Spenden' }),
      tx({ date: '2025-05-01', amount: -50, counterparty: 'Old', taxCategory: 'Spenden' }),
    ] });
    expect(taxSummary(data, 2026).map((line) => [line.category, line.total, line.missingReceipts])).toEqual([['Handwerkerleistungen (§35a)', 250, 0], ['Spenden', 50, 1]]);
    expect(taxCsv(data, 2026).split('\n').slice(0, 3)).toEqual([
      'Kategorie;Datum;Empfänger;Verwendungszweck;Betrag;Belege',
      'Handwerkerleistungen (§35a);2026-03-01;Malerbetrieb;Rechnung 12;250,00;#42',
      'Handwerkerleistungen (§35a);;Summe;;250,00;',
    ]);
    expect(euerExpenseFor(tx({ amount: -119, counterparty: 'Hetzner', purpose: 'Server' }), 19, 'IT & Software')).toMatchObject({ vendor: 'Hetzner', netEur: 100, vatRate: 19, category: 'IT & Software' });
  });
});

describe('storage', () => {
  it('parses safely, keeps defaults and drops orphans', () => {
    expect(parseFinance('junk')).toEqual(emptyFinance());
    const parsed = parseFinance({ accounts: [checking], transactions: [tx({ categoryId: 'missing', receiptIds: [3, 3, -1] as number[] }), tx({ accountId: 'gone' })], categories: [] });
    expect(parsed.categories).toEqual([]);
    expect(parsed.transactions).toHaveLength(1);
    expect(parsed.transactions[0]).toMatchObject({ categoryId: undefined, receiptIds: [3] });
  });

  it('round-trips through the vault and rejects a wrong passphrase', async () => {
    const data = withData({ transactions: [tx({ counterparty: 'Secret Bank' })] });
    const key = await deriveVaultKey('correct horse', undefined, 1000);
    const sealed = await sealFinance(data, key);
    expect(JSON.stringify(sealed)).not.toContain('Secret Bank');
    const stored = parseFinanceStored(JSON.parse(JSON.stringify(sealed)));
    expect(isVaulted(stored)).toBe(true);
    if (!isVaulted(stored)) return;
    expect((await openFinance(stored, 'correct horse')).data).toEqual(parseFinance(data));
    await expect(openFinance(stored, 'wrong')).rejects.toThrow('Wrong passphrase');
    expect(isVaulted(parseFinanceStored(data))).toBe(false);
  });
});
