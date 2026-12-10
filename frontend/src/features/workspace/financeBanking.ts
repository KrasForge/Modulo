import { authenticatedRequest } from '../../services/authenticatedRequest';
import { addDays } from './planner';
import { importStatement, round2, type Account, type BankLink, type FinanceData, type StatementRow } from './finance';

/**
 * Bank connections through the Modulo backend (Enable Banking, PSD2). The
 * server signs requests and checks ownership; bank data comes back here and
 * goes through the same duplicate-safe import as statement files, so it also
 * works when the finance store is encrypted.
 */

export interface BankingStatus { provider: string; configured: boolean; missing: string[]; redirectUrl: string; }
export interface Aspsp { name: string; country: string; logo: string; beta: boolean; maximumConsentValidity: number; }
export interface RemoteAccount { uid: string; iban: string; name: string; currency: string; product: string; }
export interface BankSession { sessionId: string; aspspName: string; aspspCountry: string; validUntil: string | null; accounts: RemoteAccount[]; }
export interface BankTransaction { entryReference: string; date: string; amount: number; currency: string; counterparty: string; purpose: string; }
export interface BankBalance { amount: number; currency: string; type: string; date: string; }

const MESSAGES: Record<string, string> = {
  BANKING_NOT_CONFIGURED: 'Bank connections are not set up on the server yet.',
  BANK_AUTH_STATE_UNKNOWN_OR_EXPIRED: 'This bank approval was already used or is older than an hour. Start the connection again.',
  BANK_ACCOUNT_NOT_FOUND: 'This bank account is not connected to your user any more. Reconnect the bank.',
  BANK_SESSION_NOT_FOUND: 'This bank connection no longer exists. Reconnect the bank.',
  BANK_UNREACHABLE: 'The bank connection service could not be reached. Try again later.',
  BANK_EXPIRED_SESSION: 'Bank access has expired. Reconnect the bank to approve it again.',
  BANK_REVOKED_SESSION: 'Bank access was revoked. Reconnect the bank.',
  ASPSP_NOT_FOUND: 'That bank is not available.',
};

export class BankingError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(MESSAGES[code] ?? (code.startsWith('BANK_') ? `The bank returned an error (${code.slice(5)}).` : `Bank request failed (${code}).`));
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(`/api/banking${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new BankingError(typeof body.code === 'string' ? body.code : `HTTP_${response.status}`, response.status);
  return body as T;
}

export const bankingApi = {
  // An older server or a proxy page may omit fields; never let that take the finance views down.
  status: async (): Promise<BankingStatus> => {
    const body = await call<Partial<BankingStatus>>('/status');
    return { ...body, configured: body.configured === true, missing: Array.isArray(body.missing) ? body.missing.map(String) : [] } as BankingStatus;
  },
  aspsps: (country: string) => call<Aspsp[]>(`/aspsps?country=${encodeURIComponent(country)}`),
  startAuth: (aspspName: string, aspspCountry: string, days?: number) => call<{ url: string; state: string; validUntil: string }>('/auth', { method: 'POST', body: JSON.stringify({ aspspName, aspspCountry, days }) }),
  completeAuth: (code: string, state: string) => call<BankSession>('/sessions', { method: 'POST', body: JSON.stringify({ code, state }) }),
  sessions: () => call<Array<{ sessionId: string; aspspName: string; aspspCountry: string; validUntil: string | null; accountUids: string[] }>>('/sessions'),
  deleteSession: (sessionId: string) => call<{ deleted: boolean }>(`/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  transactions: (accountUid: string, dateFrom: string) => call<{ transactions: BankTransaction[]; pending: number }>(`/accounts/${encodeURIComponent(accountUid)}/transactions?dateFrom=${encodeURIComponent(dateFrom)}`),
  balance: (accountUid: string) => call<BankBalance>(`/accounts/${encodeURIComponent(accountUid)}/balance`),
};

export type BankingApi = typeof bankingApi;

/** The bank sends the browser back with `?code=…&state=…` (or `error=…`); also accepts a pasted URL. */
export function parseBankCallback(input: string): { code?: string; state?: string; error?: string } | undefined {
  const query = input.includes('?') ? input.slice(input.indexOf('?') + 1) : input;
  const params = new URLSearchParams(query.split('#')[0]);
  const code = params.get('code') ?? undefined;
  const state = params.get('state') ?? undefined;
  const error = params.get('error_description') ?? params.get('error') ?? undefined;
  if (!code && !error) return undefined;
  return { code, state, error };
}

/** First sync reaches back a year; later syncs overlap a week so late bookings are not missed. */
export function syncStartDate(link: BankLink, today: string): string {
  return link.lastSyncedAt ? addDays(link.lastSyncedAt.slice(0, 10), -7) : addDays(today, -365);
}

export type ConsentState = 'ok' | 'expiring' | 'expired' | 'unknown';
export function consentState(link: BankLink, today: string): ConsentState {
  if (!link.validUntil) return 'unknown';
  const until = link.validUntil.slice(0, 10);
  if (until < today) return 'expired';
  if (until <= addDays(today, 14)) return 'expiring';
  return 'ok';
}

export function linkAccount(data: FinanceData, accountId: string, session: Pick<BankSession, 'sessionId' | 'aspspName' | 'aspspCountry' | 'validUntil'>, remote: RemoteAccount, now = new Date()): FinanceData {
  const link: BankLink = {
    sessionId: session.sessionId, accountUid: remote.uid, aspspName: session.aspspName, aspspCountry: session.aspspCountry,
    iban: remote.iban || undefined, validUntil: session.validUntil ?? undefined, linkedAt: now.toISOString(),
  };
  return { ...data, accounts: data.accounts.map((account) => account.id === accountId ? { ...account, bankLink: { ...link, lastSyncedAt: account.bankLink?.accountUid === remote.uid ? account.bankLink.lastSyncedAt : undefined } } : account) };
}

export function unlinkSession(data: FinanceData, sessionId: string): FinanceData {
  return { ...data, accounts: data.accounts.map((account) => account.bankLink?.sessionId === sessionId ? { ...account, bankLink: undefined } : account) };
}

export interface SyncResult { accountId: string; added: number; skipped: number; pending: number; balance?: number; error?: string; }

/**
 * Fetch one linked account and fold it into the data with the statement
 * importer (so overlapping syncs never duplicate). The update function is
 * applied through `persist`, after the network calls.
 */
export async function syncAccount(api: Pick<BankingApi, 'transactions' | 'balance'>, account: Account, today: string, now = new Date()): Promise<{ update: (data: FinanceData) => FinanceData; result: SyncResult }> {
  const link = account.bankLink;
  if (!link) throw new Error('Account is not linked to a bank.');
  const fetched = await api.transactions(link.accountUid, syncStartDate(link, today));
  let balance: BankBalance | undefined;
  try { balance = await api.balance(link.accountUid); } catch { balance = undefined; }
  const rows: StatementRow[] = fetched.transactions
    .filter((item) => !item.currency || item.currency === account.currency)
    .map((item) => ({ date: item.date, amount: round2(Number(item.amount)), counterparty: item.counterparty, purpose: item.purpose }));
  const closingBalance = balance && (!balance.currency || balance.currency === account.currency) ? { date: balance.date || today, amount: round2(Number(balance.amount)) } : undefined;
  const result: SyncResult = { accountId: account.id, added: 0, skipped: 0, pending: fetched.pending, balance: closingBalance?.amount };
  const update = (data: FinanceData): FinanceData => {
    const current = data.accounts.find((item) => item.id === account.id);
    if (!current?.bankLink) return data;
    const imported = importStatement(data, account.id, { rows, closingBalance, errors: [] }, { fileName: `${link.aspspName} sync`, format: 'Bank sync' }, now);
    result.added = imported.added;
    result.skipped = imported.skipped;
    const withoutEmptyBatch = imported.added === 0 ? { ...imported.data, imports: data.imports } : imported.data;
    return { ...withoutEmptyBatch, accounts: withoutEmptyBatch.accounts.map((item) => item.id === account.id && item.bankLink ? { ...item, bankLink: { ...item.bankLink, lastSyncedAt: now.toISOString() } } : item) };
  };
  return { update, result };
}
