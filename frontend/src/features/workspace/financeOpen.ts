import { addDays } from './planner';
import { addMonths, nextInterval, type FinanceData, type IncomeSource, type Interval, type Transaction } from './finance';

/**
 * Money that is still moving: debits the bank returned and nobody has paid
 * since, bills entered by hand, and regular income with its next due date.
 */

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const contains = (tx: Transaction, match: string): boolean => `${tx.counterparty} ${tx.purpose}`.toLowerCase().includes(match.toLowerCase());
const lettersOf = (value: string): string => value.toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();
const isPayPal = (tx: Transaction): boolean => /paypal/i.test(tx.counterparty);

/** Card terminal operators; the shop is the first part of the purpose ("Shop/Street/City/…"). */
const TERMINAL = /^(sumup|first data|adyen|sg-vr payment|payone|concardis|nexi|zettle|worldline)\b/i;

/** Who was really paid: the shop behind a card terminal or PayPal debit ('' when PayPal names none), else the counterparty. */
export function payeeOf(tx: Transaction): string {
  if (TERMINAL.test(tx.counterparty) && tx.purpose.includes('/')) return tx.purpose.split('/')[0].replace(/^SumUp\s*\./i, '').trim() || tx.counterparty;
  if (!isPayPal(tx)) return tx.counterparty || tx.purpose;
  const shop = /\/\.\s*(.*?),?\s*Ihr Einkauf/i.exec(tx.purpose);
  if (shop) return shop[1].replace(/[\s,.]+$/, '').trim();
  return tx.counterparty;
}
export const unknownMerchant = (tx: Transaction): boolean => isPayPal(tx) && payeeOf(tx) === '';
/** One key per payer or payee, so differently worded lines of the same party group together. */
export const partyKey = (tx: Transaction): string => lettersOf(payeeOf(tx) || tx.counterparty);

// ── Returned debits and bills ──────────────────────────────────────────────

const RETURN_TEXT = /nicht bezahlt|fehlender?\s*(konto)?deckung|r(ü|ue|u)cklastschrift|lastschriftr(ü|ue|u)ckgabe|returned (direct )?debit/i;

export interface OpenItem { key: string; kind: 'returned' | 'bill'; name: string; amount: number; /** Returned on, or due on. */ date?: string; billId?: string; }

/** The debit and the credit that reversed it. */
function returnedPairs(data: FinanceData): Array<{ debit: Transaction; credit: Transaction }> {
  const used = new Set<string>();
  return data.transactions.filter((tx) => tx.amount > 0 && RETURN_TEXT.test(`${tx.purpose} ${tx.counterparty}`)).sort((a, b) => a.date.localeCompare(b.date)).flatMap((credit) => {
    const debit = data.transactions
      .filter((tx) => !used.has(tx.id) && tx.accountId === credit.accountId && tx.amount === -credit.amount && lettersOf(tx.counterparty) === lettersOf(credit.counterparty) && tx.date <= credit.date && daysBetween(tx.date, credit.date) <= 60)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!debit) return [];
    used.add(debit.id);
    return [{ debit, credit }];
  });
}

/** Debits the bank took back, and the credits that reversed them: together they moved no money. */
export const returnedIds = (data: FinanceData): Set<string> => new Set(returnedPairs(data).flatMap((pair) => [pair.debit.id, pair.credit.id]));

/**
 * What is still owed. A returned debit stays open until the same amount goes to
 * the same payee. For a tracked recurring payment that is not enough, because
 * the next regular instalment looks the same; it needs one more payment than
 * instalments that came due since.
 */
export function openItems(data: FinanceData, asOf: string): OpenItem[] {
  const pairs = returnedPairs(data);
  const returned = new Set(pairs.map((pair) => pair.debit.id));
  const claimed = new Set<string>();
  const items: OpenItem[] = [];
  for (const { debit, credit } of pairs) {
    const key = `${credit.date}|${credit.amount.toFixed(2)}|${partyKey(debit)}`;
    const recurring = data.recurring.find((item) => item.match && contains(debit, item.match));
    const later = data.transactions.filter((tx) => tx.amount < 0 && !returned.has(tx.id) && !claimed.has(tx.id) && tx.date >= credit.date && tx.date <= asOf
      && (recurring ? contains(tx, recurring.match!) : partyKey(tx) === partyKey(debit) && tx.amount === debit.amount)).sort((a, b) => a.date.localeCompare(b.date));
    let due = 0;
    if (recurring) for (let date = nextInterval(debit.date, recurring.interval); date <= asOf; date = nextInterval(date, recurring.interval)) due += 1;
    const paid = later.length > due;
    if (paid) claimed.add(later[0].id);
    if (paid || data.settledReturns.includes(key)) continue;
    items.push({ key, kind: 'returned', name: recurring?.name ?? (payeeOf(debit) || 'Unknown PayPal shop'), amount: credit.amount, date: credit.date });
  }
  for (const bill of data.openPayments) if (!bill.paidOn) items.push({ key: bill.id, kind: 'bill', name: bill.name, amount: bill.amount, date: bill.dueDate, billId: bill.id });
  return items.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

// ── Regular income ─────────────────────────────────────────────────────────

const INCOME_GRACE_DAYS = 3;

export interface IncomeStatus {
  /** Set for income you entered; detected income has none. */
  source?: IncomeSource;
  name: string;
  amount: number;
  interval: Interval;
  match: string;
  last?: string;
  /** First payment not in the ledger yet. */
  expected?: string;
  /** Expected at least three days before the ledger ends, but not booked. */
  missing: boolean;
  approvedUntil?: string;
}

/** The nth payment after `from`; months are counted from the start so a 31st does not drift. */
const occurrence = (from: string, interval: Interval, count: number): string => {
  if (interval === 'Monthly') return addMonths(from, count);
  let date = from;
  for (let index = 0; index < count; index += 1) date = nextInterval(date, interval);
  return date;
};

export function incomeStatuses(data: FinanceData, ledgerEnd: string): IncomeStatus[] {
  const inflows = data.transactions.filter((tx) => tx.amount > 0 && !RETURN_TEXT.test(tx.purpose));
  const late = (expected?: string) => !!expected && addDays(expected, INCOME_GRACE_DAYS) <= ledgerEnd;
  const entered = data.incomes.map((source): IncomeStatus => {
    const last = source.match ? inflows.filter((tx) => contains(tx, source.match!)).map((tx) => tx.date).sort().at(-1) : undefined;
    const next = last ? occurrence(last, source.interval, 1) : source.startDate;
    const expected = next && !source.endedOn && !(source.approvedUntil && next > source.approvedUntil) ? next : undefined;
    return { source, name: source.name, amount: source.amount, interval: source.interval, match: source.match ?? source.name, last, expected, missing: late(expected), approvedUntil: source.approvedUntil };
  });

  const incomeIds = new Set(data.categories.filter((item) => item.kind === 'Income').map((item) => item.id));
  const groups = new Map<string, Transaction[]>();
  for (const tx of inflows) {
    if (!tx.categoryId || !incomeIds.has(tx.categoryId) || data.incomes.some((source) => source.match && contains(tx, source.match))) continue;
    groups.set(partyKey(tx), [...(groups.get(partyKey(tx)) ?? []), tx]);
  }
  const detected = [...groups.values()].flatMap((entries): IncomeStatus[] => {
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    const last = sorted.at(-1)!;
    const previous = sorted.at(-2);
    if (!previous) return [];
    const gap = daysBetween(previous.date, last.date);
    if (gap < 25 || gap > 36 || daysBetween(last.date, ledgerEnd) > 75) return [];
    const expected = addMonths(last.date, 1);
    return [{ name: last.counterparty || last.purpose, amount: last.amount, interval: 'Monthly', match: last.counterparty || last.purpose, last: last.date, expected, missing: late(expected) }];
  });
  return [...entered, ...detected].sort((a, b) => b.amount - a.amount);
}

/** Payment dates from `from` to `to`, ending with the approval. */
export function incomeDates(status: IncomeStatus, from: string, to: string): string[] {
  if (!status.expected) return [];
  const end = status.approvedUntil && status.approvedUntil < to ? status.approvedUntil : to;
  const dates: string[] = [];
  for (let step = 0; step < 800; step += 1) {
    const date = status.last ? occurrence(status.last, status.interval, step + 1) : occurrence(status.expected, status.interval, step);
    if (date > end) break;
    if (date >= from) dates.push(date);
  }
  return dates;
}
