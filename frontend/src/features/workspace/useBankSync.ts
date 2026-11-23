import { useCallback, useRef, useState } from 'react';
import type { FinanceData } from './finance';
import { bankingApi, syncAccount, type BankingApi, type SyncResult } from './financeBanking';
import type { FinanceUpdate } from './useFinance';

type Persist = (update: FinanceUpdate) => boolean;
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Sync every linked account, one after another; returns a summary line. */
export function useBankSync(data: FinanceData, persist: Persist, today: string, api: BankingApi = bankingApi) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState('');
  const latest = useRef(data);
  latest.current = data;
  const sync = useCallback(async (accountIds?: string[], source?: FinanceData) => {
    const accounts = (source ?? latest.current).accounts.filter((account) => account.bankLink && !account.archived && (!accountIds || accountIds.includes(account.id)));
    if (!accounts.length) return;
    setBusy(true);
    const results: SyncResult[] = [];
    for (const account of accounts) {
      try {
        const { update, result } = await syncAccount(api, account, today);
        persist(update);
        results.push(result);
      } catch (error) {
        results.push({ accountId: account.id, added: 0, skipped: 0, pending: 0, error: message(error) });
      }
    }
    const added = results.reduce((sum, result) => sum + result.added, 0);
    const pending = results.reduce((sum, result) => sum + result.pending, 0);
    const failed = results.filter((result) => result.error);
    setSummary([
      `Synced ${plural(results.length - failed.length, 'account')}: ${plural(added, 'new transaction')}${pending ? `, ${pending} pending (added once booked)` : ''}.`,
      ...failed.map((result) => `${latest.current.accounts.find((account) => account.id === result.accountId)?.name ?? 'Account'}: ${result.error}`),
    ].join(' '));
    setBusy(false);
  }, [api, persist, today]);
  return { sync, busy, summary };
}

