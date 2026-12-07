import { addDays } from './planner';
import { accountBalance, accountGroup, balanceState, nextInterval, recurringStatus, round2, type FinanceData, type Transaction } from './finance';
import { daysBetween, incomeDates, incomeStatuses, openItems, partyKey, returnedIds, type IncomeStatus } from './financeOpen';

/**
 * Cash flow ahead, computed from the ledger: tracked recurring payments on
 * their due dates, open payments, regular income, and the average of everything
 * else. It runs from the last booked transaction, not from today, so payments
 * due since the last import are counted instead of silently assumed paid.
 */

export interface ForecastEvent { date: string; name: string; amount: number; kind: 'income' | 'recurring' | 'open'; /** Income from a source that is already late. */ uncertain?: boolean; }
export interface ForecastPeriod { days: number; until: string; income: number; /** Recurring and open payments. */ bills: number; everyday: number; net: number; balance: number; }
export interface Forecast {
  /** Date of the newest transaction; the forecast starts the day after. */
  ledgerEnd: string;
  /** Days without imported data. */
  staleDays: number;
  /** With an unknown balance every figure is a change from zero, and no shortfall is reported. */
  balance: 'known' | 'estimated' | 'unknown';
  startBalance: number;
  everydayPerMonth: number;
  income: IncomeStatus[];
  events: ForecastEvent[];
  periods: ForecastPeriod[];
  /** First day the balance drops below zero, if it does. */
  shortfall?: { date: string; balance: number };
  /** The same when income that is already late does not come back. */
  shortfallWithoutMissing?: { date: string; balance: number };
  series: Array<{ date: string; balance: number }>;
}

export const FORECAST_DAYS = [7, 30, 90, 365] as const;
const AVERAGE_DAYS = 90;

/** Average daily spending outside tracked recurring payments. Refunds only offset the same payee. */
function everydaySpending(data: FinanceData, ledgerEnd: string): number {
  const skipped = new Set(data.categories.filter((item) => item.kind !== 'Expense').map((item) => item.id));
  const matches = data.recurring.flatMap((item) => item.match ? [item.match.toLowerCase()] : []);
  const first = data.transactions.reduce((min, tx) => tx.date < min ? tx.date : min, ledgerEnd);
  const earliest = addDays(ledgerEnd, 1 - AVERAGE_DAYS);
  const from = first > earliest ? first : earliest;
  const returned = returnedIds(data);
  const groups = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    if (tx.date < from || tx.date > ledgerEnd || returned.has(tx.id) || (tx.categoryId && skipped.has(tx.categoryId))) continue;
    if (matches.some((match) => `${tx.counterparty} ${tx.purpose}`.toLowerCase().includes(match))) continue;
    groups.set(partyKey(tx), [...(groups.get(partyKey(tx)) ?? []), tx]);
  }
  const total = [...groups.values()].reduce((sum, entries) => sum + Math.max(0, -entries.reduce((net, tx) => net + tx.amount, 0)), 0);
  return total / (daysBetween(from, ledgerEnd) + 1);
}

/** `without` leaves out recurring payments by id, to see what cancelling them would change. */
export function cashFlowForecast(source: FinanceData, today: string, without: ReadonlySet<string> = new Set()): Forecast | undefined {
  // Only cash accounts in the main currency can pay the bills.
  const accounts = source.accounts.filter((item) => !item.archived && item.currency === source.settings.currency && accountGroup(item.kind) === 'Cash');
  const ids = new Set(accounts.map((item) => item.id));
  const data = { ...source, transactions: source.transactions.filter((tx) => ids.has(tx.accountId) && tx.date <= today) };
  if (!data.transactions.length) return undefined;
  const ledgerEnd = data.transactions.reduce((max, tx) => tx.date > max ? tx.date : max, '');
  const start = addDays(ledgerEnd, 1);
  const horizon = addDays(today, FORECAST_DAYS[FORECAST_DAYS.length - 1]);
  const states = accounts.map((item) => balanceState(data, item.id, ledgerEnd));
  const state = states.includes('unknown') ? 'unknown' : states.includes('estimated') ? 'estimated' : 'known';
  const startBalance = state === 'unknown' ? 0 : round2(accounts.reduce((sum, item) => sum + accountBalance(data, item.id, ledgerEnd), 0));
  const daily = everydaySpending(data, ledgerEnd);
  const income = incomeStatuses(data, ledgerEnd);

  const events: ForecastEvent[] = [];
  for (const item of data.recurring) {
    if (without.has(item.id)) continue;
    const status = recurringStatus(data, item, start);
    const ends = item.renewalMonths === 0 ? item.termEnd : undefined;
    for (let date = status.nextPayment; date && date <= horizon && (!ends || date <= ends); date = nextInterval(date, item.interval)) events.push({ date, name: item.name, amount: -item.amount, kind: 'recurring' });
  }
  for (const item of openItems(data, ledgerEnd)) {
    const date = item.kind === 'bill' && item.date && item.date > today ? item.date : today;
    if (date <= horizon) events.push({ date: date < start ? start : date, name: item.name, amount: -item.amount, kind: 'open' });
  }
  for (const item of income) for (const date of incomeDates(item, start, horizon)) events.push({ date, name: item.name, amount: item.amount, kind: 'income', ...(item.missing ? { uncertain: true } : {}) });
  events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

  const byDate = new Map<string, ForecastEvent[]>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  const totals = { income: 0, bills: 0, everyday: 0 };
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
      totals[event.kind === 'income' ? 'income' : 'bills'] += Math.abs(event.amount);
      balance += event.amount;
      if (!event.uncertain) cautious += event.amount;
    }
    if (state !== 'unknown') {
      if (!shortfall && balance < -0.005) shortfall = { date, balance: round2(balance) };
      if (!shortfallWithoutMissing && cautious < -0.005) shortfallWithoutMissing = { date, balance: round2(cautious) };
    }
    const ahead = daysBetween(today, date);
    if (ahead >= 0 && ahead <= 90 && ahead % 7 === 0) series.push({ date, balance: round2(balance) });
    if ((FORECAST_DAYS as readonly number[]).includes(ahead)) periods.push({ days: ahead, until: date, income: round2(totals.income), bills: round2(totals.bills), everyday: round2(totals.everyday), net: round2(balance - startBalance), balance: round2(balance) });
  }
  return {
    ledgerEnd, staleDays: daysBetween(ledgerEnd, today), balance: state, startBalance, everydayPerMonth: round2(daily * (365 / 12)), income,
    events, periods, shortfall, shortfallWithoutMissing: income.some((item) => item.missing) ? shortfallWithoutMissing : undefined, series,
  };
}

export interface SafeToSpend {
  /** Left after every bill before the next certain income; negative when the bills are not covered. */
  amount: number;
  perDay: number;
  until: string;
  /** The income that ends the period; without one the period is 30 days. */
  income?: string;
  bills: number;
}

/**
 * What can be spent until money comes in again. Late income does not count, and
 * everyday spending since the last import is estimated from the average.
 */
export function safeToSpend(forecast: Forecast, today: string): SafeToSpend | undefined {
  if (forecast.balance === 'unknown') return undefined;
  const next = forecast.events.find((event) => event.kind === 'income' && !event.uncertain && event.date > today);
  const within = next && daysBetween(today, next.date) <= 45 ? next : undefined;
  const until = within?.date ?? addDays(today, 30);
  const before = forecast.events.filter((event) => event.date < until);
  const bills = round2(before.reduce((sum, event) => event.kind === 'income' ? sum : sum - event.amount, 0));
  const received = before.reduce((sum, event) => event.kind === 'income' && !event.uncertain && event.date <= today ? sum + event.amount : sum, 0);
  const spent = (forecast.everydayPerMonth * 12 / 365) * forecast.staleDays;
  const amount = round2(forecast.startBalance + received - spent - bills);
  return { amount, perDay: round2(Math.max(0, amount) / Math.max(1, daysBetween(today, until))), until, income: within?.name, bills };
}
