/** Amounts are in 1/100 of the currency (backend: LedgerService). */
export interface Ledger {
  snapshotId: string;
  recordedAt: string;
  months: { month: string; currency: string; incoming: number; outgoing: number }[];
  counterparties: { name: string; currency: string; amount: number; bookings: number }[];
  recent: { bookedOn: string; account: string; counterparty: string; purpose: string; currency: string; amount: number }[];
}

export function money(hundredths: number, currency: string): string {
  const amount = hundredths / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`; // not a currency code
  }
}
