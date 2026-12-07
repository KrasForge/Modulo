import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Goal,
  Landmark,
  Lock,
  PiggyBank,
  Plus,
  Receipt,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wand2,
} from 'lucide-react';
import { Badge, Button, Checkbox, Input, Popover, PopoverContent, PopoverTrigger, Progress, Textarea, cn } from '@/ui';
import {
  CardGrid,
  Choice,
  ConfirmDelete,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  RecordCard,
  RecordSheet,
  SearchInput,
  Toolbar,
  ViewShell,
} from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { addDays, isoDate } from './planner';
import { useLifeCollections } from './useLifeCollection';
import { useOperationalCollection } from './useOperationalCollection';
import { EXPENSE_COLLECTION } from './operationalSchemas';
import { useExpenseCategories } from './useBusinessSettings';
import { ReceiptPicker } from './PaperlessPicker';
import { useFinance, type FinanceState, type FinanceUpdate } from './useFinance';
import { BankConnectionsPanel } from './FinanceBankingPanel';
import { useBankSync } from './useBankSync';
import { consentState } from './financeBanking';
import {
  ACCOUNT_GROUPS,
  ACCOUNT_KINDS,
  ASSET_CLASSES,
  CATEGORY_KINDS,
  INTERVALS,
  NOTICE_UNITS,
  RECURRING_KINDS,
  RULE_FIELDS,
  TAX_CATEGORIES,
  accountBalance,
  accountGroup,
  allowanceSummary,
  budgetLines,
  detectRecurring,
  euerExpenseFor,
  goalProgress,
  holdingPrice,
  importStatement,
  monthOf,
  monthSummary,
  netWorthAt,
  netWorthSeries,
  newFinanceId,
  portfolio,
  previewCsv,
  reapplyRules,
  recurringFromCandidate,
  recurringStatus,
  removeAccount,
  removeCategory,
  round2,
  shiftMonth,
  spendingByCategory,
  statementFromCamt,
  statementFromCsv,
  suggestRulePattern,
  taxCsv,
  taxSummary,
  undoImport,
  type Account,
  type Category,
  type CategoryRule,
  type CsvMapping,
  type FinanceData,
  type Holding,
  type RecurringItem,
  type RecurringStatus,
  type SavingsGoal,
  type StatementParse,
  type TaxAllowance,
  type TaxCategory,
  type Transaction,
} from './finance';
import { cashFlowForecast, type Forecast } from './financeForecast';

type Persist = (update: FinanceUpdate) => boolean;
interface TabProps { data: FinanceData; persist: Persist; today: string; }

// ── Shared ─────────────────────────────────────────────────────────────────

const MoneyContext = createContext<{ currency: string; hide: boolean }>({ currency: 'EUR', hide: false });

const formatMoney = (value: number, currency: string): string => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value); } catch { return `${value.toFixed(2)} ${currency}`; }
};

/** An amount, hidden as dots when "Hide amounts" is on. Signed amounts tint by direction. */
function Money({ value, currency, signed = false, className }: { value: number; currency?: string; signed?: boolean; className?: string }) {
  const context = useContext(MoneyContext);
  if (context.hide) return <span className={cn('tabular-nums text-muted-foreground', className)} aria-label="Amount hidden">••••</span>;
  return <span className={cn('tabular-nums', signed && value > 0 && 'text-success', className)}>{signed && value > 0 ? '+' : ''}{formatMoney(value, currency ?? context.currency)}</span>;
}
const moneyText = (value: number, currency: string, hide: boolean): string => hide ? '••••' : formatMoney(value, currency);

const num = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
const numText = (value: number | undefined): string => value === undefined ? '' : String(value);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const monthLabel = (month: string): string => new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Every Money tab: privacy controls in the header, an unlock screen while the vault is locked. */
function FinancePage({ title, icon, subtitle, render }: { title: string; icon: LucideIcon; subtitle: string; render: (props: TabProps) => ReactNode }) {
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

function MonthNav({ month, setMonth, today }: { month: string; setMonth: (month: string) => void; today: string }) {
  return (
    <div className="flex items-center gap-1">
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="size-4" /></Button>
      <span className="min-w-32 text-center text-sm font-medium">{monthLabel(month)}</span>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="size-4" /></Button>
      {month !== monthOf(today) && <Button type="button" size="sm" variant="ghost" onClick={() => setMonth(monthOf(today))}>This month</Button>}
    </div>
  );
}

const categoryOptions = (data: FinanceData, kinds?: Category['kind'][]) => data.categories
  .filter((category) => !kinds || kinds.includes(category.kind))
  .map((category) => ({ value: category.id, label: `${category.name}${kinds?.length === 1 ? '' : ` · ${category.kind}`}` }));

// ── Charts ─────────────────────────────────────────────────────────────────

/**
 * One-series line chart (net worth). Points carry hover titles; the account
 * table beside it is the table view.
 */
function LineTrend({ points, label }: { points: Array<{ label: string; value: number }>; label: string }) {
  const { hide, currency } = useContext(MoneyContext);
  if (points.length < 2) return null;
  const width = 480;
  const height = 160;
  const pad = { top: 12, right: 12, bottom: 22, left: 12 };
  const values = points.map((point) => point.value);
  let min = Math.min(...values, 0);
  let max = Math.max(...values, 0);
  if (min === max) { min -= 1; max += 1; }
  const x = (index: number) => pad.left + (index / (points.length - 1)) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min)) * (height - pad.top - pad.bottom);
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={hide ? label : `${label}: ${points.map((point) => `${point.label} ${formatMoney(point.value, currency)}`).join(', ')}`} className="h-auto w-full overflow-visible">
      <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth={1} />
      <path d={path} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point, index) => (
        <g key={point.label}>
          <circle cx={x(index)} cy={y(point.value)} r={3} className="fill-primary stroke-background" strokeWidth={2} />
          <rect x={x(index) - 10} y={pad.top} width={20} height={height - pad.top - pad.bottom} fill="transparent"><title>{`${point.label}: ${moneyText(point.value, currency, hide)}`}</title></rect>
        </g>
      ))}
      <g className="fill-muted-foreground text-xxs">
        <text x={pad.left} y={height - 6}>{points[0].label}</text>
        <text x={width - pad.right} y={height - 6} textAnchor="end">{points.at(-1)!.label}</text>
      </g>
    </svg>
  );
}

/** Income vs. expenses per month as paired bars, with a legend (two series, never color alone). */
function IncomeExpenseBars({ months }: { months: Array<{ month: string; income: number; expenses: number }> }) {
  const { hide, currency } = useContext(MoneyContext);
  const width = 480;
  const height = 150;
  const pad = { top: 8, bottom: 20 };
  const peak = Math.max(1, ...months.flatMap((item) => [item.income, item.expenses]));
  const slot = width / months.length;
  const bar = Math.min(18, slot / 3);
  const h = (value: number) => (Math.max(0, value) / peak) * (height - pad.top - pad.bottom);
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Income and expenses for ${months.length} months`} className="h-auto w-full">
        {months.map((item, index) => {
          const center = slot * index + slot / 2;
          const base = height - pad.bottom;
          return (
            <g key={item.month}>
              <rect x={center - bar - 1} y={base - h(item.income)} width={bar} height={Math.max(1.5, h(item.income))} rx={2} className="fill-primary"><title>{`${item.month} income ${moneyText(item.income, currency, hide)}`}</title></rect>
              <rect x={center + 1} y={base - h(item.expenses)} width={bar} height={Math.max(1.5, h(item.expenses))} rx={2} className="fill-muted-foreground/60"><title>{`${item.month} expenses ${moneyText(item.expenses, currency, hide)}`}</title></rect>
              <text x={center} y={height - 6} textAnchor="middle" className="fill-muted-foreground text-xxs">{item.month.slice(5)}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-primary" aria-hidden="true" />Income</span>
        <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-muted-foreground/60" aria-hidden="true" />Expenses</span>
      </figcaption>
    </figure>
  );
}

// ── Net worth (wealth-balance-sheet) ───────────────────────────────────────

const blankAccount = (): Account => ({ id: newFinanceId('acct'), name: '', kind: 'Checking', currency: 'EUR', openingBalance: 0, archived: false });

function AccountFields({ draft, setDraft }: { draft: Account; setDraft: (next: Account) => void }) {
  return (
    <FieldGroup legend="Account" columns={2}>
      <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Girokonto" /></Field>
      <Choice label="Type" value={draft.kind} options={ACCOUNT_KINDS} onChange={(kind) => setDraft({ ...draft, kind: kind as Account['kind'] })} />
      <Field label="Institution"><Input value={draft.institution ?? ''} onChange={(event) => setDraft({ ...draft, institution: event.target.value || undefined })} placeholder="DKB, ING…" /></Field>
      <Field label="Reference" hint="IBAN tail or another non-secret hint."><Input value={draft.reference ?? ''} onChange={(event) => setDraft({ ...draft, reference: event.target.value || undefined })} placeholder="…4821" /></Field>
      <Field label="Currency"><Input value={draft.currency} maxLength={3} onChange={(event) => setDraft({ ...draft, currency: event.target.value.toUpperCase() })} /></Field>
      <Field label="Opening balance" hint="Used until a balance is recorded. Debts are negative."><Input inputMode="decimal" value={numText(draft.openingBalance)} onChange={(event) => setDraft({ ...draft, openingBalance: num(event.target.value) ?? 0 })} /></Field>
    </FieldGroup>
  );
}

export const NetWorthView = () => <FinancePage title="Net worth" icon={Landmark} subtitle="Accounts, assets and debts, with balance history and net worth over time." render={(props) => <NetWorthTab {...props} />} />;

function NetWorthTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankAccount);
  const [openId, setOpenId] = useState<string | null>(null);
  const [balanceDraft, setBalanceDraft] = useState({ date: today, amount: '' });
  const [showArchived, setShowArchived] = useState(false);
  const now = netWorthAt(data, today);
  const series = useMemo(() => netWorthSeries(data, monthOf(today), 12), [data, today]);
  const previous = series.at(-2);
  const accounts = data.accounts.filter((account) => showArchived || !account.archived);
  const open = data.accounts.find((account) => account.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, accounts: [...current.accounts, { ...draft, name: draft.name.trim() }] }))) setDraft(blankAccount());
  };
  const firstData = series.findIndex((point) => point.net !== 0 || point.assets !== 0);

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Net worth" value={<Money value={now.net} />} detail={previous ? <>vs last month: <Money value={round2(now.net - previous.net)} signed /></> : undefined} icon={Landmark} />
        <Metric label="Assets" value={<Money value={now.assets} />} detail={<>cash <Money value={now.groups.Cash} /> · investments <Money value={now.groups.Investments} /></>} />
        <Metric label="Debts" value={<Money value={-now.debts} />} tone={now.debts < 0 ? 'warning' : 'default'} />
        <Metric label="Accounts" value={data.accounts.filter((account) => !account.archived).length} detail={now.excluded.length ? `${now.excluded.length} in other currencies, not totalled` : undefined} />
      </MetricRow>

      {firstData >= 0 && firstData < series.length - 1 && (
        <Panel title="Net worth, last 12 months" icon={TrendingUp}>
          <LineTrend label="Net worth by month end" points={series.slice(firstData).map((point) => ({ label: point.date.slice(0, 7), value: point.net }))} />
        </Panel>
      )}

      <Panel
        title="Accounts"
        icon={Landmark}
        bodyClassName="p-0"
        actions={
          <div className="flex gap-1">
            {data.accounts.some((account) => account.archived) && <Button type="button" size="sm" variant="ghost" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>{showArchived ? 'Hide closed' : 'Show closed'}</Button>}
            <PopoverEditor title="Add account">
              <AccountFields draft={draft} setDraft={setDraft} />
              <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add account</Button>
            </PopoverEditor>
          </div>
        }
      >
        {accounts.length === 0 ? (
          <EmptyPanel title="No accounts yet" description="Add your current account, savings, cards, depot and loans. Import statements on the Transactions tab." />
        ) : ACCOUNT_GROUPS.map((group) => {
          const inGroup = accounts.filter((account) => accountGroup(account.kind) === group);
          if (!inGroup.length) return null;
          return (
            <section key={group} aria-label={group}>
              <h4 className="border-b border-border bg-muted/30 px-3 py-1 text-xs font-medium text-muted-foreground">{group}</h4>
              <ListRows>
                {inGroup.map((account) => (
                  <ListRow
                    key={account.id}
                    title={account.name}
                    muted={account.archived}
                    onOpen={() => { setOpenId(account.id); setBalanceDraft({ date: today, amount: '' }); }}
                    detail={[account.kind, account.institution, account.reference, account.currency !== data.settings.currency ? `${account.currency}, not totalled` : ''].filter(Boolean).join(' · ')}
                    meta={<>{account.bankLink && <Badge variant={consentState(account.bankLink, today) === 'ok' ? 'secondary' : 'warning'}>{consentState(account.bankLink, today) === 'ok' ? 'Synced' : 'Renew access'}</Badge>}<Money value={accountBalance(data, account.id, today)} currency={account.currency} className="font-medium" /></>}
                  />
                ))}
              </ListRows>
            </section>
          );
        })}
      </Panel>

      <BankConnectionsPanel data={data} persist={persist} today={today} />

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.kind, open.institution].filter(Boolean).join(' · ') : undefined}
        renderEdit={(current, setCurrent) => <AccountFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, accounts: current.accounts.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, accounts: current.accounts.map((item) => item.id === open.id ? { ...item, archived: !item.archived } : item) }))}>{open.archived ? 'Reopen' : 'Mark closed'}</Button>
            <ConfirmDelete itemName={open.name} itemLabel="account" consequence="Its balances, transactions and import history are deleted with it. Mark it closed instead to keep the history." onDelete={() => { persist((current) => removeAccount(current, open.id)); setOpenId(null); }} />
          </>
        )}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Balance today" value={<Money value={accountBalance(data, open.id, today)} currency={open.currency} />} emphasis />
              <Fact label="Reference" value={open.reference} />
              <Fact label="Transactions" value={String(data.transactions.filter((tx) => tx.accountId === open.id).length)} />
              <Fact label="Opening balance" value={<Money value={open.openingBalance} currency={open.currency} />} />
              <Fact label="Bank connection" value={open.bankLink ? `${open.bankLink.aspspName}${open.bankLink.iban ? ` · …${open.bankLink.iban.slice(-4)}` : ''}${open.bankLink.lastSyncedAt ? ` · synced ${open.bankLink.lastSyncedAt.slice(0, 10)}` : ''}` : undefined} placeholder="Not connected" />
              <Fact label="Bank access until" value={open.bankLink?.validUntil?.slice(0, 10)} emphasis={!!open.bankLink && consentState(open.bankLink, today) !== 'ok'} />
            </FactGrid>
            <FieldGroup legend="Record a balance" columns={2}>
              <Field label="Date"><Input type="date" value={balanceDraft.date} onChange={(event) => setBalanceDraft({ ...balanceDraft, date: event.target.value })} /></Field>
              <Field label="Balance"><Input inputMode="decimal" value={balanceDraft.amount} onChange={(event) => setBalanceDraft({ ...balanceDraft, amount: event.target.value })} /></Field>
              <div className="flex items-end">
                <Button type="button" variant="outline" disabled={num(balanceDraft.amount) === undefined || !balanceDraft.date} onClick={() => {
                  const amount = num(balanceDraft.amount);
                  if (amount === undefined) return;
                  if (persist((current) => ({ ...current, balances: [...current.balances, { id: newFinanceId('bal'), accountId: open.id, date: balanceDraft.date, amount, source: 'manual' }] }))) setBalanceDraft({ date: today, amount: '' });
                }}>Save balance</Button>
              </div>
            </FieldGroup>
            <div>
              <h4 className="mb-1 text-xs font-medium text-muted-foreground">Balance history</h4>
              {data.balances.filter((item) => item.accountId === open.id).length === 0 ? <p className="text-sm text-muted-foreground">No recorded balances.</p> : (
                <ul className="divide-y divide-border text-sm">
                  {data.balances.filter((item) => item.accountId === open.id).sort((a, b) => b.date.localeCompare(a.date)).map((item) => (
                    <li key={item.id} className="flex items-center gap-3 py-1.5">
                      <span className="font-mono text-xs">{item.date}</span>
                      <Money value={item.amount} currency={open.currency} className="flex-1" />
                      <Badge variant="outline">{item.source === 'import' ? 'From statement' : 'Manual'}</Badge>
                      <ConfirmDelete itemName={`balance on ${item.date}`} itemLabel="balance" onDelete={() => persist((current) => ({ ...current, balances: current.balances.filter((entry) => entry.id !== item.id) }))} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </RecordSheet>
    </div>
  );
}

// ── Transactions (wealth-cashflow) ─────────────────────────────────────────

export const TransactionsView = () => <FinancePage title="Transactions" icon={ArrowLeftRight} subtitle="Import bank statements (CSV or CAMT.053), categorize with rules, flag business and tax-relevant payments." render={(props) => <TransactionsTab {...props} />} />;

type TxFilter = 'all' | 'uncategorized' | 'business' | 'tax';
const PAGE = 150;

function TransactionsTab({ data, persist, today }: TabProps) {
  const bankSync = useBankSync(data, persist, today);
  const linked = data.accounts.some((account) => account.bankLink && !account.archived);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState('');
  const [accountId, setAccountId] = useState('');
  const [month, setMonth] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [filter, setFilter] = useState<TxFilter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const accountName = (id: string) => data.accounts.find((account) => account.id === id)?.name ?? 'Unknown account';
  const accountCurrency = (id: string) => data.accounts.find((account) => account.id === id)?.currency ?? data.settings.currency;
  const categoryName = (id?: string) => data.categories.find((category) => category.id === id)?.name;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.transactions.filter((tx) => {
      if (accountId && tx.accountId !== accountId) return false;
      if (month && monthOf(tx.date) !== month) return false;
      if (categoryId && tx.categoryId !== categoryId) return false;
      if (filter === 'uncategorized' && tx.categoryId) return false;
      if (filter === 'business' && !tx.business) return false;
      if (filter === 'tax' && !tx.taxCategory) return false;
      return !needle || `${tx.counterparty} ${tx.purpose} ${tx.note ?? ''} ${tx.amount}`.toLowerCase().includes(needle);
    }).sort((a, b) => b.date.localeCompare(a.date) || a.counterparty.localeCompare(b.counterparty));
  }, [data.transactions, query, accountId, month, categoryId, filter]);
  const open = data.transactions.find((tx) => tx.id === openId) ?? null;
  const counts: Record<TxFilter, number> = {
    all: data.transactions.length,
    uncategorized: data.transactions.filter((tx) => !tx.categoryId).length,
    business: data.transactions.filter((tx) => tx.business).length,
    tax: data.transactions.filter((tx) => tx.taxCategory).length,
  };

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        {linked && <Button type="button" variant="outline" disabled={bankSync.busy} onClick={() => void bankSync.sync()}><RefreshCw className="size-4" aria-hidden="true" />{bankSync.busy ? 'Syncing banks…' : 'Sync banks'}</Button>}
        <Button type="button" onClick={() => setImporting(!importing)} aria-expanded={importing}><FileUp className="size-4" aria-hidden="true" />Import statement</Button>
        <SearchInput value={query} onChange={setQuery} placeholder="Search payee, purpose, amount…" label="Search transactions" />
        <FilterChips label="Filter transactions" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All', count: counts.all }, { value: 'uncategorized', label: 'Uncategorized', count: counts.uncategorized }, { value: 'business', label: 'Business', count: counts.business }, { value: 'tax', label: 'Tax-relevant', count: counts.tax }]} />
      </Toolbar>
      <div className="flex flex-wrap gap-2">
        {data.accounts.length > 1 && <div className="w-48"><Choice label="Account" layout="inspector" value={accountId} clearable clearLabel="All accounts" placeholder="All accounts" options={data.accounts.map((account) => ({ value: account.id, label: account.name }))} onChange={setAccountId} /></div>}
        <div className="w-48"><Choice label="Category" layout="inspector" value={categoryId} clearable clearLabel="All categories" placeholder="All categories" options={categoryOptions(data)} onChange={setCategoryId} /></div>
        <Field label="Month" layout="inspector" className="w-48"><Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></Field>
      </div>

      {importing && <ImportPanel data={data} persist={persist} onDone={(text) => { setNotice(text); setImporting(false); }} />}
      {notice && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{notice}</p>}
      {bankSync.summary && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{bankSync.summary}</p>}

      <Panel title="Ledger" icon={ArrowLeftRight} description={filtered.length !== data.transactions.length ? `${filtered.length} of ${data.transactions.length}` : undefined} bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyPanel title={data.transactions.length ? 'No transactions match' : 'No transactions yet'} description={data.transactions.length ? 'Try another search or filter.' : data.accounts.length ? 'Import a CSV or CAMT.053 statement from your bank.' : 'Add an account on the Net worth tab, then import a statement here.'} />
        ) : (
          <>
            <ListRows>
              {filtered.slice(0, limit).map((tx) => (
                <ListRow
                  key={tx.id}
                  title={tx.counterparty || tx.purpose || 'No description'}
                  onOpen={() => setOpenId(tx.id)}
                  detail={[tx.date, tx.counterparty ? tx.purpose : '', data.accounts.length > 1 ? accountName(tx.accountId) : ''].filter(Boolean).join(' · ')}
                  meta={
                    <>
                      {tx.business && <Badge variant="info">Business</Badge>}
                      {tx.taxCategory && <Badge variant="warning">Tax</Badge>}
                      {categoryName(tx.categoryId) ? <Badge variant="secondary">{categoryName(tx.categoryId)}</Badge> : <Badge variant="outline">Uncategorized</Badge>}
                      <Money value={tx.amount} currency={accountCurrency(tx.accountId)} signed className="w-28 text-right font-medium" />
                    </>
                  }
                />
              ))}
            </ListRows>
            {filtered.length > limit && <div className="p-3"><Button type="button" variant="outline" size="sm" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, filtered.length - limit)} more</Button></div>}
          </>
        )}
      </Panel>

      <RulesPanel data={data} persist={persist} />
      <ImportHistory data={data} persist={persist} />

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? open.counterparty || open.purpose || 'Transaction' : ''}
        subtitle={open ? `${open.date} · ${accountName(open.accountId)}` : undefined}
        badges={open && <Money value={open.amount} currency={accountCurrency(open.accountId)} signed className="font-semibold" />}
        renderEdit={(current, setCurrent) => <TransactionFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, transactions: current.transactions.map((item) => item.id === next.id ? { ...next, categorySource: next.categoryId ? (next.categoryId !== item.categoryId ? 'manual' : item.categorySource) : undefined } : item) }))}
        actions={open && <ConfirmDelete itemName={`${open.counterparty || 'transaction'} on ${open.date}`} itemLabel="transaction" consequence="A later import of the same statement adds it again." onDelete={() => { persist((current) => ({ ...current, transactions: current.transactions.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Purpose" value={open.purpose} wide />
              <Fact label="Category" value={categoryName(open.categoryId)} placeholder="Uncategorized" />
              <Fact label="Category set by" value={open.categoryId ? (open.categorySource === 'manual' ? 'You' : 'Rule') : undefined} />
              <Fact label="Business" value={open.business ? (open.euerExpenseId ? 'Yes, booked in EÜR' : 'Yes') : 'No'} />
              <Fact label="Tax category" value={open.taxCategory} />
              <Fact label="Note" value={open.note} wide />
            </FactGrid>
            <ReceiptPicker ids={open.receiptIds} onChange={(receiptIds) => persist((current) => ({ ...current, transactions: current.transactions.map((item) => item.id === open.id ? { ...item, receiptIds } : item) }))} />
            <QuickRule data={data} persist={persist} tx={open} />
          </div>
        )}
      </RecordSheet>
    </div>
  );
}

function TransactionFields({ data, draft, setDraft }: { data: FinanceData; draft: Transaction; setDraft: (next: Transaction) => void }) {
  return (
    <FieldGroup legend="Transaction" columns={2}>
      <Choice label="Category" value={draft.categoryId} clearable clearLabel="Uncategorized" placeholder="Uncategorized" options={categoryOptions(data)} onChange={(categoryId) => setDraft({ ...draft, categoryId: categoryId || undefined })} />
      <Choice label="Tax category" value={draft.taxCategory} clearable clearLabel="Not tax-relevant" placeholder="Not tax-relevant" options={TAX_CATEGORIES} onChange={(taxCategory) => setDraft({ ...draft, taxCategory: (taxCategory || undefined) as TaxCategory | undefined })} />
      <Field label="Business expense or income" hint="Shows up on Tax & business for booking into the EÜR."><Checkbox checked={draft.business} onCheckedChange={(checked) => setDraft({ ...draft, business: checked === true })} /></Field>
      <Field label="Note" className="sm:col-span-2"><Textarea rows={2} value={draft.note ?? ''} onChange={(event) => setDraft({ ...draft, note: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

function QuickRule({ data, persist, tx }: { data: FinanceData; persist: Persist; tx: Transaction }) {
  const [pattern, setPattern] = useState(() => suggestRulePattern(tx));
  const [done, setDone] = useState('');
  useEffect(() => { setPattern(suggestRulePattern(tx)); setDone(''); }, [tx.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = () => {
    if (!pattern.trim() || (!tx.categoryId && !tx.business && !tx.taxCategory)) return;
    const rule: CategoryRule = { id: newFinanceId('rule'), pattern: pattern.trim(), field: 'any', categoryId: tx.categoryId, business: tx.business || undefined, taxCategory: tx.taxCategory };
    let changed = 0;
    if (persist((current) => { const result = reapplyRules({ ...current, rules: [...current.rules, rule] }); changed = result.changed; return result.data; })) setDone(`Rule added; ${plural(changed, 'other transaction')} updated.`);
  };
  return (
    <FieldGroup legend="Rule from this transaction">
      <p className="text-xs text-muted-foreground">Applies this transaction’s category{tx.business ? ', business flag' : ''}{tx.taxCategory ? ' and tax category' : ''} to every payment containing the text. Set the category first.</p>
      <div className="flex gap-2">
        <Input value={pattern} onChange={(event) => setPattern(event.target.value)} aria-label="Text to match" className="flex-1" />
        <Button type="button" variant="outline" disabled={!pattern.trim() || (!tx.categoryId && !tx.business && !tx.taxCategory)} onClick={create}><Wand2 className="size-4" aria-hidden="true" />Create rule</Button>
      </div>
      {done && <p role="status" className="text-xs">{done}</p>}
      {!data.categories.length && <p className="text-xs text-muted-foreground">Add categories on the Budget tab first.</p>}
    </FieldGroup>
  );
}

function ImportPanel({ data, persist, onDone }: { data: FinanceData; persist: Persist; onDone: (message: string) => void }) {
  const [accountId, setAccountId] = useState(data.accounts.find((account) => !account.archived)?.id ?? '');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<CsvMapping | undefined>();
  const [error, setError] = useState('');
  const isXml = !!file && (/\.xml$/i.test(file.name) || file.text.trimStart().startsWith('<'));
  const preview = useMemo(() => (file && !isXml ? previewCsv(file.text) : undefined), [file, isXml]);
  useEffect(() => { setMapping(preview?.mapping); }, [preview]);
  const parsed: StatementParse | undefined = useMemo(() => {
    if (!file) return undefined;
    return isXml ? statementFromCamt(file.text) : statementFromCsv(file.text, mapping);
  }, [file, isXml, mapping]);
  const read = async (selected: File | undefined) => {
    setError('');
    if (!selected) return;
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
      reader.readAsArrayBuffer(selected);
    });
    let text = new TextDecoder('utf-8').decode(buffer);
    // Many German bank exports are Windows-1252 / ISO-8859-1.
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer);
    setFile({ name: selected.name, text });
  };
  const columns = (preview?.header ?? []).map((name, index) => ({ value: String(index), label: name || `Column ${index + 1}` }));
  const setColumn = (key: keyof CsvMapping, value: string) => setMapping({ ...(mapping ?? { date: 0 }), [key]: value === '' ? undefined : Number(value) } as CsvMapping);
  const run = () => {
    if (!parsed || !accountId || !file) return;
    let message = '';
    if (persist((current) => { const result = importStatement(current, accountId, parsed, { fileName: file.name, format: isXml ? 'CAMT.053' : 'CSV' }); message = `Imported ${plural(result.added, 'transaction')}${result.skipped ? `; ${result.skipped} already in the ledger were skipped` : ''}.`; return result.data; })) onDone(message);
    else setError('The import could not be saved. Try again when the workspace is online.');
  };

  if (!data.accounts.length) return <Panel title="Import statement" icon={FileUp}><p className="text-sm text-muted-foreground">Add an account on the Net worth tab first, so the transactions have somewhere to go.</p></Panel>;
  return (
    <Panel title="Import statement" icon={FileUp}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">CSV export or CAMT.053 XML from your online banking. Lines already in the ledger are skipped, so overlapping exports are safe.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice label="Into account" value={accountId} options={data.accounts.filter((account) => !account.archived).map((account) => ({ value: account.id, label: account.name }))} onChange={setAccountId} />
          <Field label="Statement file"><Input type="file" accept=".csv,.txt,.xml,text/csv,application/xml,text/xml" onChange={(event) => void read(event.target.files?.[0])} /></Field>
        </div>
        {preview && (
          <FieldGroup legend={preview.mapping ? 'Columns (detected — adjust if wrong)' : 'Columns (not detected — map them)'} columns={2}>
            <Choice label="Date" value={mapping ? String(mapping.date) : ''} options={columns} onChange={(value) => setColumn('date', value)} />
            <Choice label="Amount" value={mapping?.amount !== undefined ? String(mapping.amount) : ''} clearable clearLabel="Debit/credit columns" options={columns} onChange={(value) => setColumn('amount', value)} />
            {mapping?.amount === undefined && (
              <>
                <Choice label="Debit (out)" value={mapping?.debit !== undefined ? String(mapping.debit) : ''} clearable options={columns} onChange={(value) => setColumn('debit', value)} />
                <Choice label="Credit (in)" value={mapping?.credit !== undefined ? String(mapping.credit) : ''} clearable options={columns} onChange={(value) => setColumn('credit', value)} />
              </>
            )}
            {mapping?.payer !== undefined || mapping?.payee !== undefined ? (
              <>
                <Choice label="Payee (money out)" value={mapping?.payee !== undefined ? String(mapping.payee) : ''} clearable options={columns} onChange={(value) => setColumn('payee', value)} />
                <Choice label="Payer (money in)" value={mapping?.payer !== undefined ? String(mapping.payer) : ''} clearable options={columns} onChange={(value) => setColumn('payer', value)} />
              </>
            ) : (
              <Choice label="Counterparty" value={mapping?.counterparty !== undefined ? String(mapping.counterparty) : ''} clearable options={columns} onChange={(value) => setColumn('counterparty', value)} />
            )}
            <Choice label="Purpose" value={mapping?.purpose !== undefined ? String(mapping.purpose) : ''} clearable options={columns} onChange={(value) => setColumn('purpose', value)} />
            <Choice label="Running balance" value={mapping?.balance !== undefined ? String(mapping.balance) : ''} clearable clearLabel="None" options={columns} onChange={(value) => setColumn('balance', value)} />
          </FieldGroup>
        )}
        {parsed && (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              {plural(parsed.rows.length, 'transaction')} found{parsed.closingBalance ? <>, closing balance <Money value={parsed.closingBalance.amount} /> on {parsed.closingBalance.date}</> : ''}.
            </p>
            {parsed.errors.slice(0, 5).map((message) => <p key={message} className="text-xs text-warning">{message}</p>)}
            {parsed.rows.length > 0 && (
              <div className="max-h-56 overflow-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <caption className="sr-only">First lines of the statement</caption>
                  <thead className="bg-muted/40 text-left text-muted-foreground"><tr><th scope="col" className="px-2 py-1 font-medium">Date</th><th scope="col" className="px-2 py-1 font-medium">Counterparty</th><th scope="col" className="px-2 py-1 font-medium">Purpose</th><th scope="col" className="px-2 py-1 text-right font-medium">Amount</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {parsed.rows.slice(0, 8).map((row, index) => (
                      <tr key={index}><td className="px-2 py-1 font-mono">{row.date}</td><td className="px-2 py-1">{row.counterparty}</td><td className="max-w-64 truncate px-2 py-1">{row.purpose}</td><td className="px-2 py-1 text-right"><Money value={row.amount} signed /></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div><Button type="button" disabled={!parsed?.rows.length || !accountId} onClick={run}>Import {parsed?.rows.length ? plural(parsed.rows.length, 'line') : ''}</Button></div>
      </div>
    </Panel>
  );
}

function RulesPanel({ data, persist }: { data: FinanceData; persist: Persist }) {
  const blank = (): CategoryRule => ({ id: newFinanceId('rule'), pattern: '', field: 'any' });
  const [draft, setDraft] = useState(blank);
  const [notice, setNotice] = useState('');
  const valid = !!draft.pattern.trim() && (!!draft.categoryId || draft.business !== undefined || !!draft.taxCategory);
  const categoryName = (id?: string) => data.categories.find((category) => category.id === id)?.name;
  const add = () => {
    if (!valid) return;
    let changed = 0;
    if (persist((current) => { const result = reapplyRules({ ...current, rules: [...current.rules, { ...draft, pattern: draft.pattern.trim() }] }); changed = result.changed; return result.data; })) { setDraft(blank()); setNotice(`Rule added; ${plural(changed, 'transaction')} updated.`); }
  };
  return (
    <Panel
      title="Rules"
      icon={Wand2}
      description="The first matching rule wins. Categories you set by hand are never overwritten."
      bodyClassName="p-0"
      actions={
        <div className="flex gap-1">
          {data.rules.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => { let changed = 0; if (persist((current) => { const result = reapplyRules(current); changed = result.changed; return result.data; })) setNotice(`${plural(changed, 'transaction')} updated.`); }}>Apply to all</Button>}
          <PopoverEditor title="Add rule">
            <Field label="When the text contains"><Input value={draft.pattern} onChange={(event) => setDraft({ ...draft, pattern: event.target.value })} placeholder="REWE" /></Field>
            <Choice label="Look in" value={draft.field} options={RULE_FIELDS.map((field) => ({ value: field, label: field === 'any' ? 'Counterparty or purpose' : field === 'counterparty' ? 'Counterparty' : 'Purpose' }))} onChange={(field) => setDraft({ ...draft, field: field as CategoryRule['field'] })} />
            <Choice label="Set category" value={draft.categoryId} clearable clearLabel="Leave unchanged" placeholder="Leave unchanged" options={categoryOptions(data)} onChange={(categoryId) => setDraft({ ...draft, categoryId: categoryId || undefined })} />
            <Choice label="Business" value={draft.business === undefined ? '' : draft.business ? 'yes' : 'no'} clearable clearLabel="Leave unchanged" placeholder="Leave unchanged" options={[{ value: 'yes', label: 'Mark as business' }, { value: 'no', label: 'Mark as private' }]} onChange={(value) => setDraft({ ...draft, business: value === '' ? undefined : value === 'yes' })} />
            <Choice label="Tax category" value={draft.taxCategory} clearable clearLabel="Leave unchanged" placeholder="Leave unchanged" options={TAX_CATEGORIES} onChange={(taxCategory) => setDraft({ ...draft, taxCategory: (taxCategory || undefined) as TaxCategory | undefined })} />
            <Button onClick={add} disabled={!valid}><Plus className="size-4" aria-hidden="true" />Add rule</Button>
          </PopoverEditor>
        </div>
      }
    >
      {notice && <p role="status" className="border-b border-border px-3 py-2 text-xs">{notice}</p>}
      {data.rules.length === 0 ? <EmptyPanel title="No rules yet" description="Rules categorize imports automatically. Create one here or from any transaction." /> : (
        <ListRows>
          {data.rules.map((rule, index) => (
            <ListRow
              key={rule.id}
              title={`“${rule.pattern}”`}
              detail={[rule.field === 'any' ? 'counterparty or purpose' : rule.field, categoryName(rule.categoryId) && `→ ${categoryName(rule.categoryId)}`, rule.business !== undefined && (rule.business ? 'business' : 'private'), rule.taxCategory].filter(Boolean).join(' · ')}
              actions={
                <div className="flex items-center gap-1">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move rule “${rule.pattern}” up`} disabled={index === 0} onClick={() => persist((current) => { const rules = [...current.rules]; [rules[index - 1], rules[index]] = [rules[index], rules[index - 1]]; return { ...current, rules }; })}><ChevronLeft className="size-4 rotate-90" /></Button>
                  <ConfirmDelete itemName={`rule “${rule.pattern}”`} itemLabel="rule" consequence="Transactions it already categorized keep their category." onDelete={() => persist((current) => ({ ...current, rules: current.rules.filter((item) => item.id !== rule.id) }))} />
                </div>
              }
            />
          ))}
        </ListRows>
      )}
    </Panel>
  );
}

function ImportHistory({ data, persist }: { data: FinanceData; persist: Persist }) {
  if (!data.imports.length) return null;
  const accountName = (id: string) => data.accounts.find((account) => account.id === id)?.name ?? 'Unknown account';
  return (
    <Panel title="Imports" icon={FileUp} bodyClassName="p-0">
      <ListRows>
        {[...data.imports].reverse().slice(0, 20).map((batch) => (
          <ListRow
            key={batch.id}
            title={batch.fileName || 'Statement'}
            detail={`${batch.importedAt.slice(0, 16).replace('T', ' ')} · ${accountName(batch.accountId)} · ${batch.format} · ${batch.added} added, ${batch.skipped} skipped`}
            actions={<ConfirmDelete itemName={`import ${batch.fileName}`} itemLabel="import" consequence={`Its ${plural(data.transactions.filter((tx) => tx.batchId === batch.id).length, 'transaction')} are removed, including edits made to them.`} onDelete={() => persist((current) => undoImport(current, batch.id))} />}
          />
        ))}
      </ListRows>
    </Panel>
  );
}

// ── Budget (finance-budget) ────────────────────────────────────────────────

export const BudgetView = () => <FinancePage title="Budget" icon={PiggyBank} subtitle="Monthly limits per category against what you actually spent, with optional rollover." render={(props) => <BudgetTab {...props} />} />;

const BUDGET_TONE = { ok: 'success', ahead: 'warning', over: 'destructive' } as const;
const BUDGET_LABEL = { ok: 'On track', ahead: 'Spending fast', over: 'Over budget' } as const;

const PERIOD_LABEL: Record<number, string> = { 7: '7 days', 30: '30 days', 90: '90 days', 365: '12 months' };
const dayLabel = (day: string): string => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** What the next weeks look like if nothing changes: balance curve, totals per period and what is due. */
function ForecastPanel({ forecast, today }: { forecast: Forecast; today: string }) {
  const due = forecast.events.filter((event) => event.date <= addDays(today, 30));
  const missing = forecast.income.filter((item) => item.missing);
  return (
    <Panel title="Cash flow ahead" icon={TrendingUp}>
      <div className="flex flex-col gap-4">
        {(forecast.shortfall || missing.length > 0 || forecast.staleDays > 14) && (
          <ul className="flex flex-col gap-1 text-sm">
            {forecast.shortfall && <li className="text-destructive">The balance would fall below zero on {dayLabel(forecast.shortfall.date)} (<Money value={forecast.shortfall.balance} />).</li>}
            {missing.map((item) => <li key={item.name}>{item.name}: <Money value={item.amount} /> was expected around {dayLabel(item.expected)} but is not in the ledger. That payment is not counted; later ones are.</li>)}
            {forecast.shortfallWithoutMissing && forecast.shortfallWithoutMissing.date !== forecast.shortfall?.date && <li>If it does not come back, the balance falls below zero on {dayLabel(forecast.shortfallWithoutMissing.date)}.</li>}
            {forecast.staleDays > 14 && <li>The ledger is {forecast.staleDays} days old. Import a newer statement for a reliable forecast.</li>}
          </ul>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <LineTrend label="Projected balance" points={forecast.series.map((point) => ({ label: dayLabel(point.date), value: point.balance }))} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-3 font-medium">Next</th><th className="py-1 pr-3 text-right font-medium">Balance</th><th className="py-1 pr-3 text-right font-medium">Income</th><th className="py-1 pr-3 text-right font-medium">Recurring</th><th className="py-1 text-right font-medium">Everyday</th></tr></thead>
              <tbody>{forecast.periods.map((period) => (
                <tr key={period.days} className="border-t border-border">
                  <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-normal">{PERIOD_LABEL[period.days]}</th>
                  <td className={cn('whitespace-nowrap py-1.5 pr-3 text-right font-medium', period.balance < 0 && 'text-destructive')}><Money value={period.balance} /></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right"><Money value={period.income} /></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right"><Money value={-period.recurring} /></td>
                  <td className="whitespace-nowrap py-1.5 text-right"><Money value={-period.everyday} /></td>
                </tr>
              ))}</tbody>
            </table>
            <p className="pt-2 text-xs text-muted-foreground">Starts from <Money value={forecast.startBalance} /> on {dayLabel(forecast.ledgerEnd)}, the last booked day, and includes what was due since. Everyday spending is the average of the last 90 days: <Money value={forecast.everydayPerMonth} /> a month.</p>
          </div>
        </div>
        {due.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">{plural(due.length, 'payment')} expected by {dayLabel(addDays(today, 30))}</summary>
            <ul className="mt-2 divide-y divide-border text-sm">
              {due.map((event) => <li key={`${event.date}-${event.name}`} className="flex items-baseline gap-3 py-1"><span className="w-16 shrink-0 text-muted-foreground">{dayLabel(event.date)}</span><span className="min-w-0 flex-1 truncate">{event.name}</span><Money value={event.amount} signed /></li>)}
            </ul>
          </details>
        )}
      </div>
    </Panel>
  );
}

function BudgetTab({ data, persist, today }: TabProps) {
  const [month, setMonth] = useState(monthOf(today));
  const forecast = useMemo(() => cashFlowForecast(data, today), [data, today]);
  const [draft, setDraft] = useState<Category>(() => ({ id: newFinanceId('cat'), name: '', kind: 'Expense', rollover: false }));
  const [openId, setOpenId] = useState<string | null>(null);
  const summary = monthSummary(data, month);
  const lines = budgetLines(data, month, today);
  const spending = spendingByCategory(data, month);
  const unbudgeted = [...spending.entries()].filter(([id, amount]) => amount > 0 && !lines.some((line) => line.category.id === id)).sort((a, b) => b[1] - a[1]);
  const history = Array.from({ length: 6 }, (_, index) => monthSummary(data, shiftMonth(month, index - 5)));
  const open = data.categories.find((category) => category.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, categories: [...current.categories, { ...draft, name: draft.name.trim() }] }))) setDraft({ id: newFinanceId('cat'), name: '', kind: 'Expense', rollover: false });
  };
  const totalBudget = lines.reduce((sum, line) => sum + line.available, 0);
  const totalSpent = lines.reduce((sum, line) => sum + line.spent, 0);

  return (
    <div className="flex flex-col gap-4">
      <Toolbar><MonthNav month={month} setMonth={setMonth} today={today} /></Toolbar>
      <MetricRow>
        <Metric label="Income" value={<Money value={summary.income} />} />
        <Metric label="Expenses" value={<Money value={summary.expenses} />} detail={lines.length ? <>budgeted <Money value={round2(totalSpent)} /> of <Money value={round2(totalBudget)} /></> : undefined} />
        <Metric label="Net" value={<Money value={summary.net} signed />} tone={summary.net < 0 ? 'danger' : 'default'} />
        <Metric label="Savings rate" value={summary.savingsRate === null ? '—' : `${summary.savingsRate}%`} detail={summary.uncategorized ? `${summary.uncategorized} uncategorized` : undefined} tone={summary.uncategorized ? 'warning' : 'default'} />
      </MetricRow>

      {month === monthOf(today) && forecast && <ForecastPanel forecast={forecast} today={today} />}

      <Panel title="Budgets" icon={PiggyBank} bodyClassName="p-0" description="Set a monthly budget on any expense category below.">
        {lines.length === 0 ? <EmptyPanel title="No budgets set" description="Open an expense category and give it a monthly budget." /> : (
          <ListRows>
            {lines.map((line) => (
              <ListRow
                key={line.category.id}
                title={line.category.name}
                onOpen={() => setOpenId(line.category.id)}
                detail={
                  <span className="flex flex-col gap-1">
                    <Progress value={Math.min(100, (line.used ?? 1) * 100)} aria-label={`${line.category.name}: ${Math.round((line.used ?? 0) * 100)}% used`} className={cn('h-1.5', line.status === 'over' && '[&>div]:bg-destructive', line.status === 'ahead' && '[&>div]:bg-warning')} />
                    <span><Money value={line.spent} /> of <Money value={line.available} />{line.carried ? <> (incl. <Money value={line.carried} signed /> carried)</> : ''} · <Money value={line.remaining} /> left</span>
                  </span>
                }
                meta={<Badge variant={BUDGET_TONE[line.status]}>{BUDGET_LABEL[line.status]}</Badge>}
              />
            ))}
          </ListRows>
        )}
      </Panel>

      {unbudgeted.length > 0 && (
        <Panel title="Spending without a budget" icon={Receipt} bodyClassName="p-0">
          <ListRows>
            {unbudgeted.map(([id, amount]) => {
              const category = data.categories.find((item) => item.id === id);
              return <ListRow key={id || 'none'} title={category?.name ?? 'Uncategorized'} onOpen={category ? () => setOpenId(category.id) : undefined} meta={<Money value={amount} className="font-medium" />} />;
            })}
          </ListRows>
        </Panel>
      )}

      <Panel title="Last 6 months" icon={TrendingUp}><IncomeExpenseBars months={history} /></Panel>

      <Panel
        title="Categories"
        icon={Repeat}
        bodyClassName="p-0"
        actions={
          <PopoverEditor title="Add category">
            <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Choice label="Kind" value={draft.kind} options={CATEGORY_KINDS} onChange={(kind) => setDraft({ ...draft, kind: kind as Category['kind'] })} />
            <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add category</Button>
          </PopoverEditor>
        }
      >
        <ListRows>
          {CATEGORY_KINDS.flatMap((kind) => data.categories.filter((category) => category.kind === kind)).map((category) => (
            <ListRow key={category.id} title={category.name} onOpen={() => setOpenId(category.id)} detail={[category.kind, category.monthlyBudget !== undefined ? `budget ${moneyText(category.monthlyBudget, data.settings.currency, data.settings.hideAmounts)}${category.rollover ? ', rollover' : ''}` : ''].filter(Boolean).join(' · ')} />
          ))}
        </ListRows>
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open?.kind}
        renderEdit={(current, setCurrent) => (
          <FieldGroup legend="Category" columns={2}>
            <Field label="Name"><Input value={current.name} onChange={(event) => setCurrent({ ...current, name: event.target.value })} /></Field>
            <Choice label="Kind" value={current.kind} options={CATEGORY_KINDS} onChange={(kind) => setCurrent({ ...current, kind: kind as Category['kind'] })} />
            {current.kind === 'Expense' && (
              <>
                <Field label="Monthly budget" hint="Leave empty for no budget."><Input inputMode="decimal" value={numText(current.monthlyBudget)} onChange={(event) => setCurrent({ ...current, monthlyBudget: num(event.target.value) })} /></Field>
                <Field label="Roll over" hint="Carry unspent or overspent amounts into the next month."><Checkbox checked={current.rollover} onCheckedChange={(checked) => setCurrent({ ...current, rollover: checked === true })} /></Field>
              </>
            )}
          </FieldGroup>
        )}
        onSave={(next) => persist((current) => ({ ...current, categories: current.categories.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name, monthlyBudget: next.kind === 'Expense' ? next.monthlyBudget : undefined } : item) }))}
        actions={open && <ConfirmDelete itemName={open.name} itemLabel="category" consequence="Its transactions become uncategorized and rules lose this category." onDelete={() => { persist((current) => removeCategory(current, open.id)); setOpenId(null); }} />}
      >
        {open && (
          <FactGrid>
            <Fact label="Kind" value={open.kind} />
            <Fact label="Monthly budget" value={open.monthlyBudget !== undefined ? <Money value={open.monthlyBudget} /> : undefined} placeholder="No budget" />
            <Fact label="Rollover" value={open.rollover ? 'On' : 'Off'} />
            <Fact label="Transactions" value={String(data.transactions.filter((tx) => tx.categoryId === open.id).length)} />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}

// ── Subscriptions & contracts (finance-subscriptions) ──────────────────────

export const SubscriptionsView = () => <FinancePage title="Subscriptions & contracts" icon={Repeat} subtitle="Subscriptions, contracts and insurance: cost, next payment, notice deadlines and price increases." render={(props) => <SubscriptionsTab {...props} />} />;

const STATE_LABEL: Record<RecurringStatus['state'], { label: string; variant: 'success' | 'warning' | 'destructive' | 'outline' | 'info' }> = {
  active: { label: 'Active', variant: 'success' },
  'cancel-soon': { label: 'Notice deadline soon', variant: 'warning' },
  'notice-missed': { label: 'Renews this term', variant: 'outline' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
  ended: { label: 'Ended', variant: 'outline' },
};

const blankRecurring = (): RecurringItem => ({ id: newFinanceId('rec'), name: '', kind: 'Subscription', amount: 0, interval: 'Monthly', renewalMonths: 0, noticeUnit: 'months' });

function RecurringFields({ data, draft, setDraft }: { data: FinanceData; draft: RecurringItem; setDraft: (next: RecurringItem) => void }) {
  return (
    <>
      <FieldGroup legend="Payment" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Netflix, Handyvertrag, Haftpflicht…" /></Field>
        <Choice label="Type" value={draft.kind} options={RECURRING_KINDS} onChange={(kind) => setDraft({ ...draft, kind: kind as RecurringItem['kind'] })} />
        <Field label="Amount per payment"><Input inputMode="decimal" value={numText(draft.amount || undefined)} onChange={(event) => setDraft({ ...draft, amount: Math.abs(num(event.target.value) ?? 0) })} /></Field>
        <Choice label="Every" value={draft.interval} options={INTERVALS} onChange={(interval) => setDraft({ ...draft, interval: interval as RecurringItem['interval'] })} />
        <Field label="Provider"><Input value={draft.provider ?? ''} onChange={(event) => setDraft({ ...draft, provider: event.target.value || undefined })} /></Field>
        <Field label="Matches payments containing" hint="Links its transactions for last/next payment and price changes."><Input value={draft.match ?? ''} onChange={(event) => setDraft({ ...draft, match: event.target.value || undefined })} placeholder="netflix" /></Field>
        <Choice label="Category" value={draft.categoryId} clearable clearLabel="None" placeholder="None" options={categoryOptions(data, ['Expense'])} onChange={(categoryId) => setDraft({ ...draft, categoryId: categoryId || undefined })} />
        <Field label="Policy or customer number"><Input value={draft.policyNumber ?? ''} onChange={(event) => setDraft({ ...draft, policyNumber: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Term & cancellation" columns={2}>
        <Field label="Started"><Input type="date" value={draft.startDate ?? ''} onChange={(event) => setDraft({ ...draft, startDate: event.target.value || undefined })} /></Field>
        <Field label="Term ends" hint="End of the current or minimum term."><Input type="date" value={draft.termEnd ?? ''} onChange={(event) => setDraft({ ...draft, termEnd: event.target.value || undefined })} /></Field>
        <Field label="Renews by (months)" hint="0 when it ends at the term end. Since 2022, most German consumer contracts become cancellable monthly after the minimum term."><Input inputMode="numeric" value={numText(draft.renewalMonths)} onChange={(event) => setDraft({ ...draft, renewalMonths: Math.max(0, Math.round(num(event.target.value) ?? 0)) })} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Notice period"><Input inputMode="numeric" value={numText(draft.noticeValue)} onChange={(event) => setDraft({ ...draft, noticeValue: num(event.target.value) === undefined ? undefined : Math.max(0, Math.round(num(event.target.value)!)) })} /></Field>
          <Choice label="Unit" value={draft.noticeUnit} options={NOTICE_UNITS} onChange={(noticeUnit) => setDraft({ ...draft, noticeUnit: noticeUnit as RecurringItem['noticeUnit'] })} />
        </div>
        <Field label="Cancelled on"><Input type="date" value={draft.cancelledOn ?? ''} onChange={(event) => setDraft({ ...draft, cancelledOn: event.target.value || undefined })} /></Field>
        <Field label="Notes"><Input value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
      </FieldGroup>
    </>
  );
}

function SubscriptionsTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankRecurring);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [openId, setOpenId] = useState<string | null>(null);
  const statuses = new Map(data.recurring.map((item) => [item.id, recurringStatus(data, item, today)]));
  const active = data.recurring.filter((item) => !['cancelled', 'ended'].includes(statuses.get(item.id)!.state));
  const monthly = round2(active.reduce((sum, item) => sum + statuses.get(item.id)!.monthly, 0));
  const decisions = data.recurring.filter((item) => statuses.get(item.id)!.state === 'cancel-soon' || statuses.get(item.id)!.priceChange && statuses.get(item.id)!.priceChange!.date >= monthOf(today).slice(0, 4));
  const candidates = useMemo(() => detectRecurring(data, today), [data, today]);
  const shown = (filter === 'active' ? active : data.recurring).sort((a, b) => statuses.get(b.id)!.monthly - statuses.get(a.id)!.monthly);
  const open = data.recurring.find((item) => item.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, recurring: [...current.recurring, { ...draft, name: draft.name.trim() }] }))) setDraft(blankRecurring());
  };

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Per month" value={<Money value={monthly} />} detail={`${active.length} active`} icon={Repeat} />
        <Metric label="Per year" value={<Money value={round2(monthly * 12)} />} />
        <Metric label="Notice deadlines in 30 days" value={data.recurring.filter((item) => statuses.get(item.id)!.state === 'cancel-soon').length} tone={data.recurring.some((item) => statuses.get(item.id)!.state === 'cancel-soon') ? 'warning' : 'default'} />
        <Metric label="Found in transactions" value={candidates.length} detail="not tracked yet" icon={Sparkles} />
      </MetricRow>

      {decisions.length > 0 && (
        <Panel title="Needs a decision" icon={Sparkles} bodyClassName="p-0">
          <ListRows>
            {decisions.map((item) => {
              const status = statuses.get(item.id)!;
              return (
                <ListRow key={item.id} title={item.name} onOpen={() => setOpenId(item.id)} detail={[status.state === 'cancel-soon' ? `Cancel by ${status.cancelBy} or it renews to ${status.termEnd && item.renewalMonths ? addMonthsLabel(status.termEnd, item.renewalMonths) : 'a new term'}` : '', status.priceChange ? `Price went from ${moneyText(status.priceChange.from, data.settings.currency, data.settings.hideAmounts)} to ${moneyText(status.priceChange.to, data.settings.currency, data.settings.hideAmounts)} on ${status.priceChange.date}` : ''].filter(Boolean).join(' · ')} meta={<Badge variant={STATE_LABEL[status.state].variant}>{STATE_LABEL[status.state].label}</Badge>} />
              );
            })}
          </ListRows>
        </Panel>
      )}

      <Panel
        title="Tracked"
        icon={Repeat}
        bodyClassName="p-0"
        actions={
          <div className="flex items-center gap-2">
            <FilterChips label="Show" value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Active', count: active.length }, { value: 'all', label: 'All', count: data.recurring.length }]} />
            <PopoverEditor title="Add subscription or contract">
              <RecurringFields data={data} draft={draft} setDraft={setDraft} />
              <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add</Button>
            </PopoverEditor>
          </div>
        }
      >
        {shown.length === 0 ? <EmptyPanel title="Nothing tracked yet" description="Add subscriptions, contracts and insurance, or track what was found in your transactions." /> : (
          <ListRows>
            {shown.map((item) => {
              const status = statuses.get(item.id)!;
              return (
                <ListRow
                  key={item.id}
                  title={item.name}
                  onOpen={() => setOpenId(item.id)}
                  muted={status.state === 'cancelled' || status.state === 'ended'}
                  detail={[item.kind, `${moneyText(item.amount, data.settings.currency, data.settings.hideAmounts)} ${item.interval.toLowerCase()}`, status.nextPayment && `next ${status.nextPayment}`, status.cancelBy && status.state !== 'cancelled' && `cancel by ${status.cancelBy}`].filter(Boolean).join(' · ')}
                  meta={<>{status.priceChange && <Badge variant="warning">Price change</Badge>}<Badge variant={STATE_LABEL[status.state].variant}>{STATE_LABEL[status.state].label}</Badge><Money value={status.monthly} className="w-24 text-right font-medium" /></>}
                />
              );
            })}
          </ListRows>
        )}
      </Panel>

      <Panel title="Found in your transactions" icon={Sparkles} description="Payments to the same payee at a steady interval and amount." bodyClassName="p-0">
        {candidates.length === 0 ? <EmptyPanel title="Nothing new found" description={data.transactions.length ? 'Every recurring payment in the ledger is tracked or dismissed.' : 'Import statements to detect subscriptions automatically.'} /> : (
          <ListRows>
            {candidates.map((candidate) => (
              <ListRow
                key={candidate.key}
                title={candidate.name}
                detail={`${moneyText(candidate.amount, data.settings.currency, data.settings.hideAmounts)} ${candidate.interval.toLowerCase()} · ${candidate.count} payments · last ${candidate.lastDate} · next ${candidate.nextExpected}`}
                actions={
                  <div className="flex gap-1">
                    <Button type="button" size="sm" onClick={() => persist((current) => ({ ...current, recurring: [...current.recurring, recurringFromCandidate(candidate)] }))}>Track</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => persist((current) => ({ ...current, dismissedRecurring: [...current.dismissedRecurring, candidate.key] }))}>Not recurring</Button>
                  </div>
                }
              />
            ))}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.kind, open.provider].filter(Boolean).join(' · ') : undefined}
        badges={open && <Badge variant={STATE_LABEL[statuses.get(open.id)!.state].variant}>{STATE_LABEL[statuses.get(open.id)!.state].label}</Badge>}
        renderEdit={(current, setCurrent) => <RecurringFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, recurring: current.recurring.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={open && (
          <>
            {!open.cancelledOn && <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, recurring: current.recurring.map((item) => item.id === open.id ? { ...item, cancelledOn: today } : item) }))}>Mark cancelled today</Button>}
            <ConfirmDelete itemName={open.name} itemLabel="subscription" onDelete={() => { persist((current) => ({ ...current, recurring: current.recurring.filter((item) => item.id !== open.id) })); setOpenId(null); }} />
          </>
        )}
      >
        {open && (() => {
          const status = statuses.get(open.id)!;
          return (
            <FactGrid>
              <Fact label="Amount" value={<>{moneyText(open.amount, data.settings.currency, data.settings.hideAmounts)} {open.interval.toLowerCase()}</>} />
              <Fact label="Per month / year" value={<><Money value={status.monthly} /> / <Money value={status.yearly} /></>} emphasis />
              <Fact label="Last paid" value={status.lastPaid} />
              <Fact label="Next payment" value={status.nextPayment} />
              <Fact label="Current term ends" value={status.termEnd} />
              <Fact label="Cancel by" value={status.cancelBy} emphasis={status.state === 'cancel-soon'} />
              <Fact label="Price change" value={status.priceChange ? `${moneyText(status.priceChange.from, data.settings.currency, data.settings.hideAmounts)} → ${moneyText(status.priceChange.to, data.settings.currency, data.settings.hideAmounts)} on ${status.priceChange.date}` : undefined} />
              <Fact label="Policy / customer no." value={open.policyNumber} />
              <Fact label="Cancelled on" value={open.cancelledOn} />
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

const addMonthsLabel = (day: string, months: number): string => {
  const [year, month, rest] = day.split('-').map(Number);
  const index = year * 12 + month - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-${String(rest).padStart(2, '0')}`;
};

// ── Investments (wealth-investments-goals) ─────────────────────────────────

export const InvestmentsView = () => <FinancePage title="Investments" icon={TrendingUp} subtitle="Holdings, gains, allocation against your targets, and your Freistellungsaufträge." render={(props) => <InvestmentsTab {...props} />} />;

const blankHolding = (): Holding => ({ id: newFinanceId('hold'), name: '', assetClass: 'Equity', quantity: 0, costBasis: 0, prices: [] });

function HoldingFields({ data, draft, setDraft }: { data: FinanceData; draft: Holding; setDraft: (next: Holding) => void }) {
  return (
    <FieldGroup legend="Holding" columns={2}>
      <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="MSCI World ETF" /></Field>
      <Choice label="Asset class" value={draft.assetClass} options={ASSET_CLASSES} onChange={(assetClass) => setDraft({ ...draft, assetClass: assetClass as Holding['assetClass'] })} />
      <Field label="ISIN"><Input value={draft.isin ?? ''} onChange={(event) => setDraft({ ...draft, isin: event.target.value.toUpperCase() || undefined })} /></Field>
      <Field label="Ticker"><Input value={draft.symbol ?? ''} onChange={(event) => setDraft({ ...draft, symbol: event.target.value || undefined })} /></Field>
      <Field label="Quantity"><Input inputMode="decimal" value={numText(draft.quantity || undefined)} onChange={(event) => setDraft({ ...draft, quantity: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Cost basis (total paid)"><Input inputMode="decimal" value={numText(draft.costBasis || undefined)} onChange={(event) => setDraft({ ...draft, costBasis: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Target share %" hint="Leave empty to skip rebalancing for it."><Input inputMode="decimal" value={numText(draft.targetPercent)} onChange={(event) => { const value = num(event.target.value); setDraft({ ...draft, targetPercent: value === undefined ? undefined : Math.max(0, Math.min(100, value)) }); }} /></Field>
      {data.accounts.some((account) => account.kind === 'Brokerage') && <Choice label="Depot" value={draft.accountId} clearable clearLabel="None" placeholder="None" options={data.accounts.filter((account) => account.kind === 'Brokerage').map((account) => ({ value: account.id, label: account.name }))} onChange={(accountId) => setDraft({ ...draft, accountId: accountId || undefined })} />}
    </FieldGroup>
  );
}

function InvestmentsTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankHolding);
  const [openId, setOpenId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState({ date: today, price: '' });
  const year = Number(today.slice(0, 4));
  const [allowanceDraft, setAllowanceDraft] = useState<TaxAllowance>(() => ({ id: newFinanceId('allow'), year, institution: '', amount: 0 }));
  const result = portfolio(data, today);
  const allowance = allowanceSummary(data, year);
  const open = data.holdings.find((holding) => holding.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, holdings: [...current.holdings, { ...draft, name: draft.name.trim() }] }))) setDraft(blankHolding());
  };

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Portfolio value" value={<Money value={result.total} />} icon={TrendingUp} detail={result.rows.some((row) => !row.priced) ? 'some holdings at cost (no price yet)' : undefined} />
        <Metric label="Gain / loss" value={<Money value={result.gain} signed />} tone={result.gain < 0 ? 'danger' : 'success'} detail={result.cost > 0 ? `${Math.round((result.gain / result.cost) * 1000) / 10}% on cost` : undefined} />
        <Metric label="Invested" value={<Money value={result.cost} />} />
        <Metric label="Targets" value={result.targetTotal ? `${result.targetTotal}%` : '—'} tone={result.targetTotal && result.targetTotal !== 100 ? 'warning' : 'default'} detail={result.targetTotal && result.targetTotal !== 100 ? 'targets should add up to 100%' : undefined} />
      </MetricRow>

      <Panel
        title="Holdings"
        icon={TrendingUp}
        bodyClassName="p-0"
        actions={
          <PopoverEditor title="Add holding">
            <HoldingFields data={data} draft={draft} setDraft={setDraft} />
            <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add holding</Button>
          </PopoverEditor>
        }
      >
        {result.rows.length === 0 ? <EmptyPanel title="No holdings yet" description="Add ETFs, shares, bonds or crypto with quantity and what you paid; update prices when you check them." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Holdings with value, gain, weight and rebalancing</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="px-3 py-1.5 font-medium">Holding</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-medium">Value</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-medium">Gain</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-medium">Weight / target</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-medium">To rebalance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.rows.map((row) => (
                  <tr key={row.holding.id}>
                    <td className="px-3 py-1.5">
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => { setOpenId(row.holding.id); setPriceDraft({ date: today, price: '' }); }}>{row.holding.name}</button>
                      <div className="text-xs text-muted-foreground">{[row.holding.assetClass, row.holding.isin ?? row.holding.symbol, row.price ? `price ${row.price.date}` : 'no price yet'].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-3 py-1.5 text-right"><Money value={row.value} /></td>
                    <td className="px-3 py-1.5 text-right"><Money value={row.gain} signed />{row.gainPercent !== null && <div className="text-xs text-muted-foreground">{row.gainPercent}%</div>}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{row.weight}%{row.holding.targetPercent !== undefined && <span className={cn('text-xs', Math.abs(row.drift ?? 0) >= 5 ? 'text-warning' : 'text-muted-foreground')}> / {row.holding.targetPercent}%</span>}</td>
                    <td className="px-3 py-1.5 text-right">{row.rebalance !== undefined && Math.abs(row.rebalance) >= 1 ? <Money value={row.rebalance} signed /> : <span className="text-muted-foreground">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {result.byClass.length > 0 && (
        <Panel title="Allocation by asset class" icon={PiggyBank}>
          <ul className="flex flex-col gap-2 text-sm">
            {result.byClass.map((row) => (
              <li key={row.assetClass} className="grid grid-cols-[8rem_1fr_4rem] items-center gap-3">
                <span>{row.assetClass}</span>
                <Progress value={row.weight} aria-label={`${row.assetClass} ${row.weight}%`} className="h-2" />
                <span className="text-right tabular-nums">{row.weight}%</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel
        title={`Freistellungsaufträge ${year}`}
        icon={ShieldCheck}
        bodyClassName="p-0"
        actions={
          <PopoverEditor title="Add Freistellungsauftrag">
            <Field label="Bank or broker"><Input value={allowanceDraft.institution} onChange={(event) => setAllowanceDraft({ ...allowanceDraft, institution: event.target.value })} /></Field>
            <Field label="Amount"><Input inputMode="decimal" value={numText(allowanceDraft.amount || undefined)} onChange={(event) => setAllowanceDraft({ ...allowanceDraft, amount: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
            <Field label="Year"><Input inputMode="numeric" value={String(allowanceDraft.year)} onChange={(event) => setAllowanceDraft({ ...allowanceDraft, year: Math.round(num(event.target.value) ?? year) })} /></Field>
            <Button onClick={() => { if (allowanceDraft.institution.trim() && persist((current) => ({ ...current, allowances: [...current.allowances, { ...allowanceDraft, institution: allowanceDraft.institution.trim() }] }))) setAllowanceDraft({ id: newFinanceId('allow'), year, institution: '', amount: 0 }); }} disabled={!allowanceDraft.institution.trim()}><Plus className="size-4" aria-hidden="true" />Add</Button>
          </PopoverEditor>
        }
      >
        <p className="border-b border-border px-3 py-2 text-sm">Sparerpauschbetrag <Money value={allowance.limit} />: assigned <Money value={allowance.assigned} />, {allowance.over ? <span className="text-destructive">over by <Money value={-allowance.remaining} /></span> : <>left <Money value={allowance.remaining} /></>}. <span className="text-muted-foreground">Capital gains above it are taxed; the Vorabpauschale of accumulating funds also uses it up.</span></p>
        {allowance.items.length === 0 ? <EmptyPanel title="None recorded for this year" /> : (
          <ListRows>
            {allowance.items.map((item) => <ListRow key={item.id} title={item.institution} meta={<Money value={item.amount} />} actions={<ConfirmDelete itemName={`${item.institution} ${item.year}`} itemLabel="Freistellungsauftrag" onDelete={() => persist((current) => ({ ...current, allowances: current.allowances.filter((entry) => entry.id !== item.id) }))} />} />)}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.assetClass, open.isin, open.symbol].filter(Boolean).join(' · ') : undefined}
        renderEdit={(current, setCurrent) => <HoldingFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, holdings: current.holdings.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && <ConfirmDelete itemName={open.name} itemLabel="holding" consequence="Its price history is deleted with it." onDelete={() => { persist((current) => ({ ...current, holdings: current.holdings.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Quantity" value={String(open.quantity)} />
              <Fact label="Cost basis" value={<Money value={open.costBasis} />} />
              <Fact label="Latest price" value={holdingPrice(open, today) ? <><Money value={holdingPrice(open, today)!.price} /> on {holdingPrice(open, today)!.date}</> : undefined} placeholder="No price yet" emphasis />
              <Fact label="Target" value={open.targetPercent !== undefined ? `${open.targetPercent}%` : undefined} />
            </FactGrid>
            <FieldGroup legend="Update price" columns={2}>
              <Field label="Date"><Input type="date" value={priceDraft.date} onChange={(event) => setPriceDraft({ ...priceDraft, date: event.target.value })} /></Field>
              <Field label="Price per unit"><Input inputMode="decimal" value={priceDraft.price} onChange={(event) => setPriceDraft({ ...priceDraft, price: event.target.value })} /></Field>
              <div className="flex items-end"><Button type="button" variant="outline" disabled={num(priceDraft.price) === undefined || !priceDraft.date} onClick={() => {
                const price = num(priceDraft.price);
                if (price === undefined) return;
                if (persist((current) => ({ ...current, holdings: current.holdings.map((item) => item.id === open.id ? { ...item, prices: [...item.prices.filter((point) => point.date !== priceDraft.date), { date: priceDraft.date, price }].sort((a, b) => a.date.localeCompare(b.date)) } : item) }))) setPriceDraft({ date: today, price: '' });
              }}>Save price</Button></div>
            </FieldGroup>
          </div>
        )}
      </RecordSheet>
    </div>
  );
}

// ── Savings goals (finance-goals) ──────────────────────────────────────────

export const SavingsGoalsView = () => <FinancePage title="Savings goals" icon={Goal} subtitle="What you save for, how far along you are, and when you get there." render={(props) => <GoalsTab {...props} />} />;

const blankGoal = (): SavingsGoal => ({ id: newFinanceId('goal'), name: '', target: 0, saved: 0, monthlyContribution: 0, done: false });

function GoalFields({ data, draft, setDraft, wishlist }: { data: FinanceData; draft: SavingsGoal; setDraft: (next: SavingsGoal) => void; wishlist: Array<{ id: string; title: string; amount?: number }> }) {
  return (
    <FieldGroup legend="Goal" columns={2}>
      <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Emergency fund, new laptop…" /></Field>
      {wishlist.length > 0 && <Choice label="For a wishlist item" value={draft.wishlistId} clearable clearLabel="None" placeholder="None" options={wishlist.map((item) => ({ value: item.id, label: item.title }))} onChange={(wishlistId) => { const item = wishlist.find((entry) => entry.id === wishlistId); setDraft({ ...draft, wishlistId: wishlistId || undefined, name: draft.name || item?.title || '', target: draft.target || item?.amount || 0 }); }} />}
      <Field label="Target"><Input inputMode="decimal" value={numText(draft.target || undefined)} onChange={(event) => setDraft({ ...draft, target: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Monthly saving"><Input inputMode="decimal" value={numText(draft.monthlyContribution || undefined)} onChange={(event) => setDraft({ ...draft, monthlyContribution: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Choice label="Saved in account" hint="Its balance counts as saved." value={draft.accountId} clearable clearLabel="Track by hand" placeholder="Track by hand" options={data.accounts.filter((account) => !account.archived).map((account) => ({ value: account.id, label: account.name }))} onChange={(accountId) => setDraft({ ...draft, accountId: accountId || undefined })} />
      {!draft.accountId && <Field label="Saved so far"><Input inputMode="decimal" value={numText(draft.saved || undefined)} onChange={(event) => setDraft({ ...draft, saved: Math.max(0, num(event.target.value) ?? 0) })} /></Field>}
      <Field label="Deadline"><Input type="date" value={draft.deadline ?? ''} onChange={(event) => setDraft({ ...draft, deadline: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

function GoalsTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankGoal);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const lifeCollections = useLifeCollections(['wishlist-purchases']);
  const wishlist = (lifeCollections['wishlist-purchases']?.records ?? []).map((record) => ({ id: record.id, title: record.title, amount: record.amount }));
  const goals = data.goals.filter((goal) => showDone || !goal.done);
  const open = data.goals.find((goal) => goal.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim() || draft.target <= 0) return;
    if (persist((current) => ({ ...current, goals: [...current.goals, { ...draft, name: draft.name.trim() }] }))) setDraft(blankGoal());
  };
  const monthlyTotal = round2(data.goals.filter((goal) => !goal.done).reduce((sum, goal) => sum + goal.monthlyContribution, 0));

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add goal">
          <GoalFields data={data} draft={draft} setDraft={setDraft} wishlist={wishlist} />
          <Button onClick={add} disabled={!draft.name.trim() || draft.target <= 0}><Plus className="size-4" aria-hidden="true" />Add goal</Button>
        </PopoverEditor>
        {data.goals.some((goal) => goal.done) && <Button type="button" size="sm" variant="ghost" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide reached' : 'Show reached'}</Button>}
        {monthlyTotal > 0 && <span className="text-sm text-muted-foreground">Saving <Money value={monthlyTotal} /> a month across goals</span>}
      </Toolbar>
      {goals.length === 0 ? <EmptyPanel icon={Goal} size="page" title="No savings goals" description="Add what you save for — an emergency fund, a trip, or an item from your wishlist." /> : (
        <CardGrid>
          {goals.map((goal) => {
            const progress = goalProgress(data, goal, today);
            return (
              <RecordCard
                key={goal.id}
                title={goal.name}
                onOpen={() => setOpenId(goal.id)}
                badges={goal.done ? <Badge variant="success">Reached</Badge> : progress.onTrack === null ? undefined : <Badge variant={progress.onTrack ? 'success' : 'warning'}>{progress.onTrack ? 'On track' : 'Behind'}</Badge>}
                detail={
                  <>
                    <Progress value={progress.percent} aria-label={`${goal.name} ${progress.percent}% saved`} className="my-1 h-2" />
                    <p><Money value={progress.saved} /> of <Money value={goal.target} /> · {progress.percent}%</p>
                    <p>{progress.remaining === 0 ? 'Target reached' : progress.eta ? `At this rate: ${progress.eta.slice(0, 7)}` : 'Set a monthly saving for a forecast'}{goal.deadline ? ` · deadline ${goal.deadline}` : ''}</p>
                    {progress.requiredMonthly !== undefined && progress.onTrack === false && <p>Needs <Money value={progress.requiredMonthly} /> a month to make the deadline</p>}
                  </>
                }
                footer={goal.accountId ? `Saved in ${data.accounts.find((account) => account.id === goal.accountId)?.name ?? 'account'}` : goal.wishlistId ? `For wishlist: ${wishlist.find((item) => item.id === goal.wishlistId)?.title ?? 'item'}` : undefined}
              />
            );
          })}
        </CardGrid>
      )}
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        renderEdit={(current, setCurrent) => <GoalFields data={data} draft={current} setDraft={setCurrent} wishlist={wishlist} />}
        onSave={(next) => persist((current) => ({ ...current, goals: current.goals.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, goals: current.goals.map((item) => item.id === open.id ? { ...item, done: !item.done } : item) }))}>{open.done ? 'Reopen' : 'Mark reached'}</Button>
            <ConfirmDelete itemName={open.name} itemLabel="goal" onDelete={() => { persist((current) => ({ ...current, goals: current.goals.filter((item) => item.id !== open.id) })); setOpenId(null); }} />
          </>
        )}
      >
        {open && (() => {
          const progress = goalProgress(data, open, today);
          return (
            <FactGrid>
              <Fact label="Saved" value={<Money value={progress.saved} />} emphasis />
              <Fact label="Remaining" value={<Money value={progress.remaining} />} />
              <Fact label="Monthly saving" value={<Money value={open.monthlyContribution} />} />
              <Fact label="Forecast" value={progress.eta} placeholder="Needs a monthly saving" />
              <Fact label="Deadline" value={open.deadline} />
              <Fact label="Needed per month" value={progress.requiredMonthly !== undefined ? <Money value={progress.requiredMonthly} /> : undefined} />
            </FactGrid>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

// ── Tax & business (finance-tax) ───────────────────────────────────────────

export const TaxView = () => <FinancePage title="Tax & business" icon={Receipt} subtitle="Tax-relevant private costs for the return, and business payments booked into the EÜR." render={(props) => <TaxTab {...props} />} />;

function TaxTab({ data, persist, today }: TabProps) {
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const lines = taxSummary(data, year);
  const business = data.transactions.filter((tx) => tx.business && tx.date.startsWith(`${year}-`)).sort((a, b) => b.date.localeCompare(a.date));
  const years = [...new Set([Number(today.slice(0, 4)), ...data.transactions.map((tx) => Number(tx.date.slice(0, 4)))])].sort((a, b) => b - a);

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <div className="w-32"><Choice label="Year" layout="inspector" value={String(year)} options={years.map(String)} onChange={(value) => setYear(Number(value))} /></div>
        <Button type="button" variant="outline" disabled={!lines.length} onClick={() => download(`steuer-belege-${year}.csv`, taxCsv(data, year), 'text/csv;charset=utf-8')}><Download className="size-4" aria-hidden="true" />Export CSV</Button>
      </Toolbar>

      <Panel title={`Tax-relevant costs ${year}`} icon={Receipt} description="Flag transactions with a tax category on the Transactions tab, or with a rule." bodyClassName="p-0">
        {lines.length === 0 ? <EmptyPanel title="Nothing flagged for this year" description="Craftsmen and household services (§35a), donations, insurance, medical costs and work expenses collect here." /> : (
          <ListRows>
            {lines.map((line) => (
              <ListRow
                key={line.category}
                title={line.category}
                detail={`${plural(line.count, 'payment')}${line.missingReceipts ? ` · ${line.missingReceipts} without a receipt` : ' · all with receipts'}`}
                meta={<>{line.missingReceipts > 0 && <Badge variant="warning">Receipts missing</Badge>}<Money value={line.total} className="w-28 text-right font-medium" /></>}
              />
            ))}
          </ListRows>
        )}
      </Panel>

      <Panel title={`Business payments ${year}`} icon={ArrowLeftRight} description="Payments marked as business. Book expenses into the EÜR with their VAT rate; income comes from your invoices." bodyClassName="p-0">
        {business.length === 0 ? <EmptyPanel title="No business payments" description="Mark a transaction as business, or add a rule that does." /> : (
          <ListRows>
            {business.map((tx) => <BusinessRow key={tx.id} tx={tx} persist={persist} />)}
          </ListRows>
        )}
      </Panel>
    </div>
  );
}

function BusinessRow({ tx, persist }: { tx: Transaction; persist: Persist }) {
  const expenses = useOperationalCollection(EXPENSE_COLLECTION);
  const categories = useExpenseCategories();
  const [vat, setVat] = useState('19');
  const [category, setCategory] = useState('');
  const booked = !!tx.euerExpenseId && expenses.value.some((expense) => expense.id === tx.euerExpenseId);
  const book = () => {
    if (!expenses.ready) return;
    const expense = euerExpenseFor(tx, Number(vat), category || categories.value[categories.value.length - 1] || 'Sonstige');
    expenses.set((current) => [...current, expense]);
    persist((current) => ({ ...current, transactions: current.transactions.map((item) => item.id === tx.id ? { ...item, euerExpenseId: expense.id } : item) }));
  };
  return (
    <ListRow
      title={tx.counterparty || tx.purpose || 'Payment'}
      detail={[tx.date, tx.purpose, tx.receiptIds.length ? `${plural(tx.receiptIds.length, 'receipt')}` : 'no receipt'].filter(Boolean).join(' · ')}
      meta={<Money value={tx.amount} signed className="w-28 text-right font-medium" />}
      actions={tx.amount >= 0 ? <Badge variant="outline">Income</Badge> : booked ? <Badge variant="success">In EÜR</Badge> : (
        <div className="flex items-center gap-1">
          <div className="w-20"><Choice label="VAT" layout="inspector" value={vat} options={[{ value: '19', label: '19%' }, { value: '7', label: '7%' }, { value: '0', label: '0%' }]} onChange={setVat} /></div>
          <div className="w-40"><Choice label="EÜR category" layout="inspector" value={category} placeholder="Category" options={categories.value} onChange={setCategory} /></div>
          <Button type="button" size="sm" disabled={!expenses.ready} onClick={book}>Book</Button>
        </div>
      )}
    />
  );
}
