import { addDays } from './planner';
import { accountGroup, balanceState, receiptCount, recurringStatus, type Account, type FinanceData, type Transaction } from './finance';
import { cashFlowForecast } from './financeForecast';
import { openItems, returnedIds, unknownMerchant } from './financeOpen';

/**
 * What needs attention, shared by the Review page and the server's daily check
 * (frontend/scripts/financeAlerts.ts). Ids are stable, so an alert is sent once
 * and stays dismissed. `push` never contains amounts: it leaves Modulo.
 */

export interface FinanceAlert { id: string; severity: 'high' | 'normal'; title: string; detail: string; push: string; }

const STALE_DAYS = 14;
const SHORTFALL_DAYS = 14;
const PRICE_DAYS = 45;

export function financeAlerts(data: FinanceData, today: string, money: (amount: number) => string): FinanceAlert[] {
  const alerts: FinanceAlert[] = [];
  const add = (id: string, severity: FinanceAlert['severity'], title: string, detail: string, push = title) => { if (!data.dismissedAlerts.includes(id)) alerts.push({ id, severity, title, detail, push }); };
  const forecast = cashFlowForecast(data, today);
  const asOf = forecast?.ledgerEnd ?? today;

  for (const item of forecast?.income ?? []) {
    if (item.missing) add(`income:${item.name}:${item.expected}`, 'high', `${item.name} has not paid`, `${money(item.amount)} was expected around ${item.expected} and is not in the ledger, which ends on ${asOf}.`, `Expected income from ${item.name} around ${item.expected} has not arrived.`);
  }
  for (const source of data.incomes) {
    if (source.approvedUntil && !source.endedOn && today >= addDays(source.approvedUntil, -source.remindDays) && today <= addDays(source.approvedUntil, 30)) {
      const over = source.approvedUntil < today;
      add(`approval:${source.id}:${source.approvedUntil}`, 'high', over ? `${source.name}: approval has ended` : `${source.name}: renew the approval`, `It ${over ? 'ended' : 'ends'} on ${source.approvedUntil}. Nothing is expected after that.`, `The approval for ${source.name} ${over ? 'ended' : 'ends'} on ${source.approvedUntil}.`);
    }
  }
  for (const item of openItems(data, asOf)) {
    if (item.kind === 'returned') add(`returned:${item.key}`, 'high', `${item.name}: debit was returned`, `${money(item.amount)} was returned on ${item.date} and no later payment was found.`, `A debit for ${item.name} was returned on ${item.date} and still looks unpaid.`);
    else if (item.date && item.date < today) add(`overdue:${item.key}:${item.date}`, 'high', `${item.name} is overdue`, `${money(item.amount)} was due on ${item.date}.`, `${item.name} was due on ${item.date}.`);
  }
  const low = forecast?.shortfallWithoutMissing ?? forecast?.shortfall;
  if (forecast && low && low.date <= addDays(today, SHORTFALL_DAYS)) {
    const covered = low.date <= today ? 'may already be below zero' : `may fall below zero on ${low.date}`;
    add(`shortfall:${today.slice(0, 7)}`, 'high', 'The balance will not cover what is due', `It ${covered}${forecast.balance === 'estimated' ? ', based on an estimated balance' : ''}.`, `Your account ${covered}.`);
  }
  for (const item of data.recurring) {
    const status = recurringStatus(data, item, today);
    const change = status.priceChange;
    // Utility bills vary; only a clear jump is news.
    if (change && status.state !== 'cancelled' && change.date >= addDays(asOf, -PRICE_DAYS) && change.to > change.from * (item.kind === 'Utility' ? 1.2 : 1.03)) add(`price:${item.id}:${change.date}`, 'normal', `${item.name} got more expensive`, `From ${money(change.from)} to ${money(change.to)} on ${change.date}.`);
    if (status.state === 'cancel-soon') add(`notice:${item.id}:${status.cancelBy}`, 'normal', `${item.name}: notice deadline`, `Cancel by ${status.cancelBy}, or it renews.`, `${item.name} can be cancelled until ${status.cancelBy}.`);
  }
  if (forecast && forecast.staleDays > STALE_DAYS) add(`stale:${forecast.ledgerEnd}`, 'normal', 'Bank data is out of date', `The newest transaction is from ${forecast.ledgerEnd}. Import a newer statement.`, `The newest bank transaction in Modulo is from ${forecast.ledgerEnd}.`);
  return alerts.sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high'));
}

export type ReviewReason = 'category' | 'merchant' | 'receipt';
export interface ReviewQueue { transactions: Array<{ tx: Transaction; reasons: ReviewReason[] }>; balances: Array<{ account: Account; state: 'estimated' | 'unknown' }>; }

/** Entries only you can complete. A returned debit and its reversal need no receipt. */
export function reviewQueue(data: FinanceData, today: string): ReviewQueue {
  const returned = returnedIds(data);
  const transactions = data.transactions.flatMap((tx) => {
    const reasons: ReviewReason[] = [];
    if (!tx.categoryId) reasons.push('category');
    if (unknownMerchant(tx) && !tx.note) reasons.push('merchant');
    if (tx.amount < 0 && (tx.business || tx.taxCategory) && !receiptCount(tx) && !returned.has(tx.id)) reasons.push('receipt');
    return reasons.length ? [{ tx, reasons }] : [];
  }).sort((a, b) => b.tx.date.localeCompare(a.tx.date));
  const balances = data.accounts.flatMap((account) => {
    const state = balanceState(data, account.id, today);
    return account.archived || accountGroup(account.kind) === 'Investments' || state === 'known' ? [] : [{ account, state }];
  });
  return { transactions, balances };
}
