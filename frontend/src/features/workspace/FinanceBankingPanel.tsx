import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBankSync } from './useBankSync';
import { Building2, Link2, RefreshCw } from 'lucide-react';
import { Badge, Button, Input } from '@/ui';
import { Choice, ConfirmDelete, EmptyPanel, Field, FieldGroup, ListRow, ListRows, Panel } from './viewkit';
import { newFinanceId, type Account, type FinanceData } from './finance';
import type { FinanceUpdate } from './useFinance';
import {
  BankingError,
  bankingApi,
  consentState,
  linkAccount,
  parseBankCallback,
  unlinkSession,
  type Aspsp,
  type BankSession,
  type BankingApi,
  type BankingStatus,
} from './financeBanking';

type Persist = (update: FinanceUpdate) => boolean;
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
const CONSENT_BADGE = {
  ok: { variant: 'success', label: 'Access active' },
  expiring: { variant: 'warning', label: 'Renew soon' },
  expired: { variant: 'destructive', label: 'Access expired' },
  unknown: { variant: 'outline', label: 'Access' },
} as const;

export function BankConnectionsPanel({ data, persist, today, api = bankingApi }: { data: FinanceData; persist: Persist; today: string; api?: BankingApi }) {
  const [status, setStatus] = useState<BankingStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [country, setCountry] = useState('DE');
  const [aspsps, setAspsps] = useState<Aspsp[]>([]);
  const [aspsp, setAspsp] = useState('');
  const [pasted, setPasted] = useState('');
  const [pending, setPending] = useState<BankSession | null>(null);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { sync, busy: syncing, summary } = useBankSync(data, persist, today, api);
  const handledCallback = useRef(false);

  useEffect(() => {
    let live = true;
    api.status().then((value) => { if (live) setStatus(value); }).catch((reason) => { if (live) setStatusError(message(reason)); });
    return () => { live = false; };
  }, [api]);

  const finish = useCallback(async (input: string) => {
    const callback = parseBankCallback(input);
    if (!callback) { setError('That address contains no approval code.'); return; }
    if (callback.error) { setError(`The bank did not approve access: ${callback.error}`); return; }
    setBusy(true);
    setError('');
    try {
      const session = await api.completeAuth(callback.code!, callback.state ?? '');
      setPending(session);
      setTargets(Object.fromEntries(session.accounts.map((remote) => {
        const existing = data.accounts.find((account) => account.bankLink?.accountUid === remote.uid)
          ?? data.accounts.find((account) => !account.bankLink && !account.archived && remote.iban && account.reference && remote.iban.replace(/\s/g, '').endsWith(account.reference.replace(/\D/g, '')));
        return [remote.uid, existing?.id ?? 'new'];
      })));
      setPasted('');
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }, [api, data.accounts]);

  // The bank redirects back to this view with ?code=…&state=…: redeem it once and clean the address bar.
  useEffect(() => {
    if (handledCallback.current || typeof window === 'undefined') return;
    const search = window.location.search;
    if (!parseBankCallback(search)) return;
    handledCallback.current = true;
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash);
    void finish(search);
  }, [finish]);

  const loadAspsps = async (code: string) => {
    setCountry(code);
    setAspsp('');
    setError('');
    if (!/^[A-Za-z]{2}$/.test(code)) return;
    try { setAspsps(await api.aspsps(code.toUpperCase())); } catch (reason) { setAspsps([]); setError(message(reason)); }
  };

  const start = async (name: string, countryCode: string) => {
    setBusy(true);
    setError('');
    try {
      const started = await api.startAuth(name, countryCode);
      window.location.assign(started.url);
    } catch (reason) {
      setError(message(reason));
      setBusy(false);
    }
  };

  const saveLinks = () => {
    if (!pending) return;
    const created: string[] = [];
    let saved: FinanceData | undefined;
    const ok = persist((current) => {
      let next = current;
      for (const remote of pending.accounts) {
        const target = targets[remote.uid] ?? 'skip';
        if (target === 'skip') continue;
        let accountId = target;
        if (target === 'new') {
          const account: Account = {
            id: newFinanceId('acct'), name: remote.name || `${pending.aspspName} ${remote.iban.slice(-4)}`, kind: 'Checking', institution: pending.aspspName,
            reference: remote.iban ? `…${remote.iban.replace(/\s/g, '').slice(-4)}` : undefined, currency: remote.currency || current.settings.currency, openingBalance: 0, archived: false,
          };
          next = { ...next, accounts: [...next.accounts, account] };
          accountId = account.id;
        }
        created.push(accountId);
        next = linkAccount(next, accountId, pending, remote);
      }
      saved = next;
      return next;
    });
    if (!ok) { setError('The links could not be saved.'); return; }
    setPending(null);
    setConnecting(false);
    setNotice(`${pending.aspspName} connected. Syncing…`);
    void sync(created, saved);
  };

  const sessions = useMemo(() => {
    const groups = new Map<string, Account[]>();
    for (const account of data.accounts) if (account.bankLink) groups.set(account.bankLink.sessionId, [...(groups.get(account.bankLink.sessionId) ?? []), account]);
    return [...groups.entries()];
  }, [data.accounts]);

  const disconnect = async (sessionId: string) => {
    setError('');
    try { await api.deleteSession(sessionId); } catch (reason) { if (!(reason instanceof BankingError && reason.status === 404)) { setError(message(reason)); return; } }
    persist((current) => unlinkSession(current, sessionId));
    setNotice('Bank disconnected. Its transactions stay in the ledger.');
  };

  const configured = status?.configured === true;
  return (
    <Panel
      title="Bank connections"
      icon={Building2}
      bodyClassName="p-0"
      actions={configured && (
        <div className="flex gap-1">
          {sessions.length > 0 && <Button type="button" size="sm" variant="ghost" disabled={syncing} onClick={() => void sync()}><RefreshCw className="size-4" aria-hidden="true" />{syncing ? 'Syncing…' : 'Sync all'}</Button>}
          <Button type="button" size="sm" variant="outline" aria-expanded={connecting} onClick={() => { setConnecting(!connecting); if (!aspsps.length) void loadAspsps(country); }}><Link2 className="size-4" aria-hidden="true" />Connect bank</Button>
        </div>
      )}
    >
      {statusError && <p className="px-3 py-2 text-sm text-muted-foreground">Bank connections are unavailable right now: {statusError}</p>}
      {status && !configured && (
        <EmptyPanel
          title="Bank connections are not set up yet"
          description={<>The server needs an Enable Banking application ({status.missing.join(', ')}). Until then, import statement files on the Transactions tab.</>}
        />
      )}
      {(notice || summary || error) && (
        <div className="flex flex-col gap-1 border-b border-border px-3 py-2 text-sm">
          {notice && <p role="status">{notice}</p>}
          {summary && <p role="status">{summary}</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
      )}

      {pending && (
        <div className="border-b border-border p-3">
          <FieldGroup legend={`Link ${pending.aspspName} accounts`} columns={2}>
            {pending.accounts.length === 0 && <p className="text-sm text-muted-foreground">The bank returned no accounts. In restricted mode, only accounts linked in the Enable Banking control panel are available.</p>}
            {pending.accounts.map((remote) => (
              <Choice
                key={remote.uid}
                label={`${remote.name || remote.product || 'Account'}${remote.iban ? ` · …${remote.iban.slice(-4)}` : ''} (${remote.currency})`}
                value={targets[remote.uid] ?? 'new'}
                options={[
                  { value: 'new', label: 'New account' },
                  { value: 'skip', label: 'Don’t link' },
                  ...data.accounts.filter((account) => !account.archived && (!remote.currency || account.currency === remote.currency)).map((account) => ({ value: account.id, label: `${account.name}${account.bankLink && account.bankLink.accountUid !== remote.uid ? ' (re-link)' : ''}` })),
                ]}
                onChange={(value) => setTargets({ ...targets, [remote.uid]: value })}
              />
            ))}
          </FieldGroup>
          <div className="mt-3 flex gap-2">
            <Button type="button" onClick={saveLinks} disabled={!pending.accounts.length}>Save and sync</Button>
            <Button type="button" variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {connecting && configured && !pending && (
        <div className="flex flex-col gap-3 border-b border-border p-3">
          <div className="grid gap-3 sm:grid-cols-[6rem_1fr]">
            <Field label="Country"><Input value={country} maxLength={2} onChange={(event) => void loadAspsps(event.target.value.toUpperCase())} /></Field>
            <Choice label="Bank" value={aspsp} placeholder={aspsps.length ? 'Choose your bank' : 'No banks loaded'} options={aspsps.map((item) => ({ value: item.name, label: `${item.name}${item.beta ? ' (beta)' : ''}` }))} onChange={setAspsp} />
          </div>
          <p className="text-xs text-muted-foreground">You approve read-only access in your bank’s app; Modulo never sees your login. Access lasts up to the bank’s maximum (usually 180 days) and can be renewed.</p>
          <div><Button type="button" disabled={!aspsp || busy} onClick={() => void start(aspsp, country.toUpperCase())}>{busy ? 'Opening bank…' : 'Continue to bank'}</Button></div>
          <Field label="Came back to a page that did not finish?" hint="Paste the full address the bank sent you to.">
            <div className="flex gap-2">
              <Input value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder="…?code=…&state=…" />
              <Button type="button" variant="outline" disabled={!pasted || busy} onClick={() => void finish(pasted)}>Finish</Button>
            </div>
          </Field>
        </div>
      )}

      {configured && sessions.length === 0 && !pending && !connecting && <EmptyPanel title="No bank connected" description="Connect ING, Revolut or another bank to sync balances and transactions." />}
      {sessions.length > 0 && (
        <ListRows>
          {sessions.map(([sessionId, accounts]) => {
            const link = accounts[0].bankLink!;
            const state = consentState(link, today);
            const lastSynced = accounts.map((account) => account.bankLink?.lastSyncedAt).filter(Boolean).sort().at(-1);
            return (
              <ListRow
                key={sessionId}
                title={link.aspspName}
                detail={`${accounts.map((account) => account.name).join(', ')} · ${lastSynced ? `synced ${lastSynced.slice(0, 16).replace('T', ' ')}` : 'not synced yet'}${link.validUntil ? ` · access until ${link.validUntil.slice(0, 10)}` : ''}`}
                meta={<Badge variant={CONSENT_BADGE[state].variant}>{CONSENT_BADGE[state].label}</Badge>}
                actions={
                  <div className="flex items-center gap-1">
                    {state !== 'expired' && <Button type="button" size="sm" variant="ghost" disabled={syncing || !configured} onClick={() => void sync(accounts.map((account) => account.id))}>Sync</Button>}
                    {(state === 'expiring' || state === 'expired') && configured && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void start(link.aspspName, link.aspspCountry)}>Renew access</Button>}
                    <ConfirmDelete itemName={`${link.aspspName} connection`} itemLabel="bank connection" consequence="Synced transactions and balances stay; the accounts just stop syncing." onDelete={() => void disconnect(sessionId)} />
                  </div>
                }
              />
            );
          })}
        </ListRows>
      )}
    </Panel>
  );
}
