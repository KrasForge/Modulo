import { addDays } from './planner';
import { accountBalance, accountGroup, addMonths, nextInterval, recurringStatus, round2, type FinanceData, type Transaction } from './finance';

/**
 * Cash flow ahead, computed from the ledger: tracked recurring payments on
 * their due dates, regular income, and the average of everything else. It runs
 * from the last booked transaction, not from today, so payments due since the
 * last import are counted instead of silently assumed paid.
 */

export interface RegularIncome { name: string; amount: number; last: string; expected: string; /** Expected before the ledger ends, but not booked. */ missing: boolean; }
export interface ForecastEvent { date: string; name: string; amount: number; kind: 'income' | 'recurring'; }
export interface ForecastPeriod { days: number; until: string; income: number; recurring: number; everyday: number; net: number; balance: number; }
export interface Forecast {
  /** Date of the newest transaction; the forecast starts the day after. */
  ledgerEnd: string;
  /** Days without imported data. */
  staleDays: number;
  startBalance: number;
  everydayPerMonth: number;
  income: RegularIncome[];
  events: ForecastEvent[];
  periods: ForecastPeriod[];
  /** First day the balance drops below zero, if it does. */
  shortfall?: { date: string; balance: number };
  /** The same when income that is already missing does not come back. */
  shortfallWithoutMissing?: { date: string; balance: number };
  series: Array<{ date: string; balance: number }>;
}

export const FORECAST_DAYS = [7, 30, 90, 365] as const;
const AVERAGE_DAYS = 90;
const days = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const partyKey = (tx: Transaction): string => (tx.counterparty || tx.purpose).toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();

function groupByParty(transactions: Transaction[]): Transaction[][] {
  const groups = new Map<string, Transaction[]>();
  for (const tx of transactions) groups.set(partyKey(tx), [...(groups.get(partyKey(tx)) ?? []), tx]);
  return [...groups.values()];
}

/** Payers in an income category who paid at least twice, about a month apart. */
export function regularIncome(data: FinanceData, ledgerEnd: string): RegularIncome[] {
  const incomeIds = new Set(data.categories.filter((item) => item.kind === 'Income').map((item) => item.id));
  return groupByParty(data.transactions.filter((tx) => tx.amount > 0 && tx.categoryId && incomeIds.has(tx.categoryId))).flatMap((entries) => {
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    const last = sorted.at(-1)!;
    const previous = sorted.at(-2);
    if (!previous) return [];
    const gap = days(previous.date, last.date);
    if (gap < 25 || gap > 36 || days(last.date, ledgerEnd) > 75) return [];
    const expected = addMonths(last.date, 1);
    return [{ name: last.counterparty || last.purpose, amount: last.amount, last: last.date, expected, missing: expected <= ledgerEnd }];
  }).sort((a, b) => b.amount - a.amount);
}

/** Average daily spending outside tracked recurring payments. Refunds only offset the same payee. */
function everydaySpending(data: FinanceData, ledgerEnd: string): number {
  const skipped = new Set(data.categories.filter((item) => item.kind !== 'Expense').map((item) => item.id));
  const matches = data.recurring.flatMap((item) => item.match ? [item.match.toLowerCase()] : []);
  const first = data.transactions.reduce((min, tx) => tx.date < min ? tx.date : min, ledgerEnd);
  const earliest = addDays(ledgerEnd, 1 - AVERAGE_DAYS);
  const from = first > earliest ? first : earliest;
  const open = data.transactions.filter((tx) => tx.date >= from && tx.date <= ledgerEnd && !(tx.categoryId && skipped.has(tx.categoryId))
    && !matches.some((match) => `${tx.counterparty} ${tx.purpose}`.toLowerCase().includes(match)));
  const total = groupByParty(open).reduce((sum, entries) => sum + Math.max(0, -entries.reduce((net, tx) => net + tx.amount, 0)), 0);
  return total / (days(from, ledgerEnd) + 1);
}

export function cashFlowForecast(source: FinanceData, today: string): Forecast | undefined {
  // Only cash accounts in the main currency can pay the bills.
  const accounts = source.accounts.filter((item) => !item.archived && item.currency === source.settings.currency && accountGroup(item.kind) === 'Cash');
  const ids = new Set(accounts.map((item) => item.id));
  const data = { ...source, transactions: source.transactions.filter((tx) => ids.has(tx.accountId) && tx.date <= today) };
  if (!data.transactions.length) return undefined;
  const ledgerEnd = data.transactions.reduce((max, tx) => tx.date > max ? tx.date : max, '');
  const start = addDays(ledgerEnd, 1);
  const horizon = addDays(today, FORECAST_DAYS[FORECAST_DAYS.length - 1]);
  const startBalance = round2(accounts.reduce((sum, item) => sum + accountBalance(data, item.id, ledgerEnd), 0));
  const daily = everydaySpending(data, ledgerEnd);
  const income = regularIncome(data, ledgerEnd);

  const events: Array<ForecastEvent & { missing?: boolean }> = [];
  for (const item of data.recurring) {
    const status = recurringStatus(data, item, start);
    const ends = item.renewalMonths === 0 ? item.termEnd : undefined;
    for (let date = status.nextPayment; date && date <= horizon && (!ends || date <= ends); date = nextInterval(date, item.interval)) events.push({ date, name: item.name, amount: -item.amount, kind: 'recurring' });
  }
  for (const item of income) {
    for (let step = 1, date = item.expected; date <= horizon; step += 1, date = addMonths(item.last, step)) {
      if (date >= start) events.push({ date, name: item.name, amount: item.amount, kind: 'income', missing: item.missing });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

  const byDate = new Map<string, typeof events>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  const totals = { income: 0, recurring: 0, everyday: 0 };
  let balance = startBalance;
  let cautious = startBalance;
  const periods: ForecastPeriod[] = [];
  const series = [{ date: ledgerEnd, balance: startBalance }];
  let shortfall: Forecast['shortfall'];
  let shortfallWithoutMissing: Forecast['shortfall'];
  for (let date = start; date <= horizon; date = addDays(date, 1)) {
    totals.everyday += daily;
    balance -= daily;
    cautious -= daily;
    for (const event of byDate.get(date) ?? []) {
      totals[event.kind] += Math.abs(event.amount);
      balance += event.amount;
      if (!event.missing) cautious += event.amount;
    }
    if (!shortfall && balance < -0.005) shortfall = { date, balance: round2(balance) };
    if (!shortfallWithoutMissing && cautious < -0.005) shortfallWithoutMissing = { date, balance: round2(cautious) };
    const ahead = days(today, date);
    if (ahead >= 0 && ahead <= 90 && ahead % 7 === 0) series.push({ date, balance: round2(balance) });
    if ((FORECAST_DAYS as readonly number[]).includes(ahead)) periods.push({ days: ahead, until: date, income: round2(totals.income), recurring: round2(totals.recurring), everyday: round2(totals.everyday), net: round2(balance - startBalance), balance: round2(balance) });
  }
  return {
    ledgerEnd, staleDays: days(ledgerEnd, today), startBalance, everydayPerMonth: round2(daily * (365 / 12)), income,
    events: events.map(({ date, name, amount, kind }) => ({ date, name, amount, kind })), periods, shortfall, shortfallWithoutMissing: income.some((item) => item.missing) ? shortfallWithoutMissing : undefined, series,
  };
}
