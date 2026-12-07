/* eslint-disable react-refresh/only-export-components -- shared helpers of the Money pages */
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@/ui';
import { Choice, Field, FieldGroup, Panel, ViewShell } from './viewkit';
import { isoDate } from './planner';
import { useFinance, type FinanceState, type FinanceUpdate } from './useFinance';
import { monthOf, shiftMonth, type Category, type FinanceData } from './finance';

export type Persist = (update: FinanceUpdate) => boolean;
export interface TabProps { data: FinanceData; persist: Persist; today: string; }

// ── Shared ─────────────────────────────────────────────────────────────────

export const MoneyContext = createContext<{ currency: string; hide: boolean }>({ currency: 'EUR', hide: false });

export const formatMoney = (value: number, currency: string): string => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value); } catch { return `${value.toFixed(2)} ${currency}`; }
};

/** An amount, hidden as dots when "Hide amounts" is on. Signed amounts tint by direction. */
export function Money({ value, currency, signed = false, className }: { value: number; currency?: string; signed?: boolean; className?: string }) {
  const context = useContext(MoneyContext);
  if (context.hide) return <span className={cn('tabular-nums text-muted-foreground', className)} aria-label="Amount hidden">••••</span>;
  return <span className={cn('tabular-nums', signed && value > 0 && 'text-success', className)}>{signed && value > 0 ? '+' : ''}{formatMoney(value, currency ?? context.currency)}</span>;
}
export const moneyText = (value: number, currency: string, hide: boolean): string => hide ? '••••' : formatMoney(value, currency);

export const num = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
export const numText = (value: number | undefined): string => value === undefined ? '' : String(value);
export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
export const monthLabel = (month: string): string => new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Every Money tab: privacy controls in the header, an unlock screen while the vault is locked. */
export function FinancePage({ title, icon, subtitle, render }: { title: string; icon: LucideIcon; subtitle: string; render: (props: TabProps) => ReactNode }) {
  const finance = useFinance();
  const today = isoDate(new Date());
  return (
    <MoneyContext.Provider value={{ currency: finance.data.settings.currency, hide: finance.data.settings.hideAmounts }}>
      <ViewShell title={title} icon={icon} subtitle={subtitle} actions={<PrivacyControls finance={finance} />}>
        {finance.status === 'locked' ? <UnlockPanel finance={finance} /> : render({ data: finance.data, persist: finance.persist, today })}
      </ViewShell>
    </MoneyContext.Provider>
  );
}

function UnlockPanel({ finance }: { finance: FinanceState }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const unlock = async () => {
    setBusy(true);
    setError('');
    try { await finance.unlock(passphrase); setPassphrase(''); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  };
  return (
    <Panel title="Finance data is encrypted" icon={Lock} description="Enter your passphrase to decrypt it on this device. It stays unlocked for every Money tab until you lock it or reload.">
      <form className="flex max-w-md flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void unlock(); }}>
        <Field label="Passphrase"><Input type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div><Button type="submit" disabled={!passphrase || busy}>{busy ? 'Unlocking…' : 'Unlock'}</Button></div>
      </form>
    </Panel>
  );
}

function PrivacyControls({ finance }: { finance: FinanceState }) {
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const settings = finance.data.settings;
  const unlocked = finance.status === 'open';
  const setSetting = (patch: Partial<FinanceData['settings']>) => finance.persist((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  const encrypt = async () => {
    setBusy(true);
    setMessage('');
    try { await finance.enableVault(passphrase); setPassphrase(''); setConfirm(''); setMessage('Encrypted. Keep the passphrase safe — it cannot be recovered.'); } catch (reason) { setMessage(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center gap-1">
      {unlocked && (
        <Button type="button" size="icon-sm" variant="ghost" aria-pressed={settings.hideAmounts} aria-label={settings.hideAmounts ? 'Show amounts' : 'Hide amounts'} onClick={() => setSetting({ hideAmounts: !settings.hideAmounts })}>
          {settings.hideAmounts ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </Button>
      )}
      {finance.vaulted && unlocked && <Button type="button" size="sm" variant="ghost" onClick={finance.lock}><Lock className="size-4" aria-hidden="true" />Lock</Button>}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><Button type="button" size="sm" variant="outline"><ShieldCheck className="size-4" aria-hidden="true" />Privacy</Button></PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-xs text-muted-foreground">Finance data is not indexed by search, briefings or digests. Bank logins are never stored; data arrives as statement files.</p>
            {unlocked && (
              <>
                <Field label="Main currency" hint="Totals only add accounts in this currency."><Input value={settings.currency} maxLength={3} onChange={(event) => setSetting({ currency: event.target.value.toUpperCase() })} /></Field>
                <Choice label="Sparerpauschbetrag" value={String(settings.allowanceLimit)} options={[{ value: '1000', label: '1,000 (single)' }, { value: '2000', label: '2,000 (joint)' }]} onChange={(value) => setSetting({ allowanceLimit: Number(value) })} />
              </>
            )}
            {!finance.vaulted && unlocked && (
              <FieldGroup legend="Encrypt finance data">
                <p className="text-xs text-muted-foreground">The server and backups then hold only ciphertext. A forgotten passphrase cannot be recovered, and the data with it.</p>
                <Field label="New passphrase"><Input type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></Field>
                <Field label="Repeat passphrase"><Input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>
                <Button type="button" disabled={busy || passphrase.length < 10 || passphrase !== confirm} onClick={() => void encrypt()}>{busy ? 'Encrypting…' : 'Encrypt'}</Button>
                {passphrase && passphrase.length < 10 && <p className="text-xs text-muted-foreground">Use at least 10 characters.</p>}
              </FieldGroup>
            )}
            {finance.vaulted && unlocked && (
              <FieldGroup legend="Encryption is on">
                <p className="text-xs text-muted-foreground">Turning it off stores the data in plain form on the server again.</p>
                <Button type="button" variant="outline" onClick={() => { if (finance.disableVault()) setMessage('Encryption turned off.'); }}>Turn off encryption</Button>
              </FieldGroup>
            )}
            {message && <p role="status" className="text-xs">{message}</p>}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function MonthNav({ month, setMonth, today }: { month: string; setMonth: (month: string) => void; today: string }) {
  return (
    <div className="flex items-center gap-1">
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="size-4" /></Button>
      <span className="min-w-32 text-center text-sm font-medium">{monthLabel(month)}</span>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="size-4" /></Button>
      {month !== monthOf(today) && <Button type="button" size="sm" variant="ghost" onClick={() => setMonth(monthOf(today))}>This month</Button>}
    </div>
  );
}

export const categoryOptions = (data: FinanceData, kinds?: Category['kind'][]) => data.categories
  .filter((category) => !kinds || kinds.includes(category.kind))
  .map((category) => ({ value: category.id, label: `${category.name}${kinds?.length === 1 ? '' : ` · ${category.kind}`}` }));

export const dayLabel = (day: string): string => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
