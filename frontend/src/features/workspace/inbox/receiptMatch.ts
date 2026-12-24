import { receiptCount, type Transaction } from '../finance';

/** Every amount in the text of a receipt, such as `12,90` or `1.299,00`. */
export function amountsIn(text: string): Set<number> {
  const found = new Set<number>();
  for (const [whole] of text.matchAll(/\d{1,3}(?:[.,\s]\d{3})*[.,]\d{2}(?!\d)|\d+[.,]\d{2}(?!\d)/g)) {
    found.add(Number(whole.slice(0, -3).replace(/\D/g, '')) + Number(whole.slice(-2)) / 100);
  }
  return found;
}

/** Payments a receipt can belong to: without a receipt so far, those with an amount on it first, then the newest. */
export function paymentsFor(transactions: Transaction[], text: string, query: string, limit = 6): Transaction[] {
  const amounts = amountsIn(text);
  const needle = query.trim().toLowerCase();
  const fits = (tx: Transaction) => amounts.has(Math.round(-tx.amount * 100) / 100);
  return transactions
    .filter((tx) => tx.amount < 0 && !receiptCount(tx) && (!needle || `${tx.counterparty} ${tx.purpose} ${tx.date}`.toLowerCase().includes(needle)))
    .sort((a, b) => Number(fits(b)) - Number(fits(a)) || b.date.localeCompare(a.date))
    .slice(0, limit);
}
