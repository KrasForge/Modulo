import { useMemo, useState } from 'react';
import { BellRing, CircleAlert, HandCoins, ListChecks, Plus, ReceiptText } from 'lucide-react';
import { Badge, Button, Input } from '@/ui';
import { Choice, ChoiceInline, ConfirmDelete, EmptyPanel, Fact, FactGrid, Field, FieldGroup, ListRow, ListRows, Metric, MetricRow, Panel, RecordSheet } from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { ReceiptPicker } from './PaperlessPicker';
import { INTERVALS, newFinanceId, reapplyRules, round2, suggestRulePattern, type Account, type FinanceData, type IncomeSource, type OpenPayment, type Transaction } from './finance';
import { financeAlerts, reviewQueue, type ReviewReason } from './financeAlerts';
import { incomeStatuses, openItems, payeeOf, type OpenItem } from './financeOpen';
import { FinancePage, Money, categoryOptions, dayLabel, moneyText, num, numText, plural, type Persist, type TabProps } from './financeKit';

/** Money → Review: alerts, what is still to pay, and entries only the owner can complete. */
export const FinanceReviewView = () => <FinancePage title="Review" icon={ListChecks} subtitle="What needs attention, what is still to pay, and entries that are missing something." render={(props) => <ReviewTab {...props} />} />;

const REASON: Record<ReviewReason, string> = { category: 'No category', merchant: 'Unknown PayPal shop', receipt: 'No receipt' };
const PAGE = 25;
const ledgerEndOf = (data: FinanceData, today: string): string => data.transactions.reduce((max, tx) => tx.date > max && tx.date <= today ? tx.date : max, '') || today;

function ReviewTab({ data, persist, today }: TabProps) {
  const { currency, hideAmounts } = data.settings;
  const alerts = useMemo(() => financeAlerts(data, today, (amount) => moneyText(amount, currency, hideAmounts)), [data, today, currency, hideAmounts]);
  const open = useMemo(() => openItems(data, ledgerEndOf(data, today)), [data, today]);
  const queue = useMemo(() => reviewQueue(data, today), [data, today]);
  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Alerts" value={alerts.length} tone={alerts.some((item) => item.severity === 'high') ? 'danger' : 'default'} />
        <Metric label="Still to pay" value={<Money value={round2(open.reduce((sum, item) => sum + item.amount, 0))} />} detail={plural(open.length, 'payment')} tone={open.length ? 'warning' : 'default'} />
        <Metric label="To check" value={queue.transactions.length + queue.balances.length} />
      </MetricRow>

      <Panel title="Alerts" icon={BellRing} bodyClassName="p-0">
        {alerts.length === 0 ? <EmptyPanel title="Nothing needs attention" description="Late income, returned debits, price increases and a balance that will not last show up here." /> : (
          <ul className="divide-y divide-border">
            {alerts.map((alert) => (
              <li key={alert.id} className="flex items-start gap-3 px-3 py-2">
                <CircleAlert className={alert.severity === 'high' ? 'mt-0.5 size-4 shrink-0 text-destructive' : 'mt-0.5 size-4 shrink-0 text-warning'} role="img" aria-label={alert.severity === 'high' ? 'Important' : 'Notice'} />
                <div className="min-w-0 flex-1 text-sm">{alert.title}<p className="text-xs text-muted-foreground">{alert.detail}</p></div>
                <Button type="button" size="sm" variant="ghost" aria-label={`Dismiss ${alert.title}`} onClick={() => persist((current) => ({ ...current, dismissedAlerts: [...current.dismissedAlerts, alert.id] }))}>Dismiss</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <OpenPaymentsPanel data={data} persist={persist} today={today} items={open} />

      {queue.balances.length > 0 && (
        <Panel title="Balances to confirm" icon={HandCoins} bodyClassName="p-0">
          <ul className="divide-y divide-border">{queue.balances.map(({ account, state }) => <BalanceRow key={account.id} account={account} state={state} persist={persist} today={today} />)}</ul>
        </Panel>
      )}
      <TransactionsToCheck data={data} persist={persist} items={queue.transactions} />
    </div>
  );
}

function BalanceRow({ account, state, persist, today }: { account: Account; state: 'estimated' | 'unknown'; persist: Persist; today: string }) {
  const [draft, setDraft] = useState({ date: today, amount: '' });
  const amount = num(draft.amount);
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2">
      <div className="min-w-40 flex-1 text-sm">{account.name}<span className="block text-xs text-muted-foreground">{state === 'estimated' ? 'Uses an estimate. Enter what your bank shows.' : 'No balance yet. Enter what your bank shows.'}</span></div>
      <Input type="date" aria-label={`Balance date for ${account.name}`} className="w-40" max={today} value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} />
      <Input inputMode="decimal" aria-label={`Balance of ${account.name}`} placeholder="Balance" className="w-28" value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
      <Button type="button" disabled={amount === undefined || !draft.date} onClick={() => { if (amount !== undefined) persist((current) => ({ ...current, balances: [...current.balances, { id: newFinanceId('bal'), accountId: account.id, date: draft.date, amount, source: 'manual' }] })); }}>Save balance</Button>
    </li>
  );
}

// ── Still to pay ───────────────────────────────────────────────────────────

function OpenPaymentsPanel({ data, persist, today, items }: TabProps & { items: OpenItem[] }) {
  const blank = (): OpenPayment => ({ id: newFinanceId('open'), name: '', amount: 0 });
  const [draft, setDraft] = useState(blank);
  const valid = !!draft.name.trim() && draft.amount > 0;
  const settle = (item: OpenItem) => persist((current) => item.kind === 'returned'
    ? { ...current, settledReturns: [...current.settledReturns, item.key] }
    : { ...current, openPayments: current.openPayments.map((bill) => bill.id === item.billId ? { ...bill, paidOn: today } : bill) });
  return (
    <Panel
      title="Still to pay"
      icon={ReceiptText}
      description="Returned debits stay here until the same payee is paid. Add bills that are not a direct debit."
      bodyClassName="p-0"
      actions={
        <PopoverEditor title="Add bill">
          <Field label="What"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Dentist, electricity settlement…" /></Field>
          <Field label="Amount"><Input inputMode="decimal" value={numText(draft.amount || undefined)} onChange={(event) => setDraft({ ...draft, amount: Math.abs(num(event.target.value) ?? 0) })} /></Field>
          <Field label="Due"><Input type="date" value={draft.dueDate ?? ''} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value || undefined })} /></Field>
          <Field label="Notes"><Input value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
          <Button disabled={!valid} onClick={() => { if (persist((current) => ({ ...current, openPayments: [...current.openPayments, { ...draft, name: draft.name.trim() }] }))) setDraft(blank()); }}><Plus className="size-4" aria-hidden="true" />Add bill</Button>
        </PopoverEditor>
      }
    >
      {items.length === 0 ? <EmptyPanel title="Nothing open" description="No returned debits and no unpaid bills." /> : (
        <ListRows>
          {items.map((item) => (
            <ListRow
              key={item.key}
              title={item.name}
              detail={[item.kind === 'returned' ? `Debit returned on ${item.date}` : item.date ? `Due ${item.date}` : 'No due date', data.openPayments.find((bill) => bill.id === item.billId)?.notes].filter(Boolean).join(' · ')}
              meta={<>{item.kind === 'returned' ? <Badge variant="warning">Returned</Badge> : item.date && item.date < today ? <Badge variant="destructive">Overdue</Badge> : null}<Money value={item.amount} className="font-medium" /></>}
              actions={
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="outline" aria-label={`Mark ${item.name} as paid`} onClick={() => settle(item)}>Paid</Button>
                  {item.billId && <ConfirmDelete itemName={item.name} itemLabel="bill" onDelete={() => persist((current) => ({ ...current, openPayments: current.openPayments.filter((bill) => bill.id !== item.billId) }))} />}
                </div>
              }
            />
          ))}
        </ListRows>
      )}
    </Panel>
  );
}

// ── Transactions to check ──────────────────────────────────────────────────

function TransactionsToCheck({ data, persist, items }: { data: FinanceData; persist: Persist; items: Array<{ tx: Transaction; reasons: ReviewReason[] }> }) {
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const open = data.transactions.find((tx) => tx.id === openId) ?? null;
  const update = (id: string, patch: Partial<Transaction>) => persist((current) => ({ ...current, transactions: current.transactions.map((item) => item.id === id ? { ...item, ...patch } : item) }));
  const categorize = (tx: Transaction, categoryId: string) => { if (categoryId && update(tx.id, { categoryId, categorySource: 'manual' })) setNotice(''); };
  const similar = open?.categoryId ? data.transactions.filter((tx) => tx.id !== open.id && !tx.categoryId && payeeOf(tx) === payeeOf(open) && payeeOf(open)).length : 0;
  return (
    <Panel title="Transactions to check" icon={ListChecks} bodyClassName="p-0">
      {notice && <p role="status" className="border-b border-border px-3 py-2 text-xs">{notice}</p>}
      {items.length === 0 ? <EmptyPanel title="All done" description="Every transaction has a category, and business and tax payments have receipts." /> : (
        <>
          <ul className="divide-y divide-border">
            {items.slice(0, limit).map(({ tx, reasons }) => (
              <li key={tx.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <button type="button" className="min-w-48 flex-1 text-left text-sm" onClick={() => setOpenId(tx.id)}>{payeeOf(tx) || tx.counterparty || 'No description'}<span className="line-clamp-1 text-xs text-muted-foreground">{tx.date} · {tx.purpose}</span></button>
                {reasons.map((reason) => <Badge key={reason} variant="outline">{REASON[reason]}</Badge>)}
                {reasons.includes('category') && <ChoiceInline label={`Category for ${payeeOf(tx) || tx.counterparty} on ${tx.date}`} value="" placeholder="Category…" options={categoryOptions(data)} onChange={(value) => categorize(tx, value)} />}
                <Money value={tx.amount} signed className="ml-auto w-24 text-right text-sm font-medium" />
              </li>
            ))}
          </ul>
          {items.length > limit && <div className="p-3"><Button type="button" variant="outline" size="sm" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, items.length - limit)} more</Button></div>}
        </>
      )}
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? payeeOf(open) || open.counterparty || 'Transaction' : ''}
        subtitle={open?.date}
        badges={open && <Money value={open.amount} signed className="font-semibold" />}
        renderEdit={(draft, setDraft) => (
          <FieldGroup legend="Transaction" columns={2}>
            <Choice label="Category" value={draft.categoryId} clearable clearLabel="Uncategorized" placeholder="Uncategorized" options={categoryOptions(data)} onChange={(categoryId) => setDraft({ ...draft, categoryId: categoryId || undefined })} />
            <Field label="Note" hint="For an unknown PayPal shop, write what it was."><Input value={draft.note ?? ''} onChange={(event) => setDraft({ ...draft, note: event.target.value || undefined })} /></Field>
          </FieldGroup>
        )}
        onSave={(next) => update(next.id, { note: next.note, categoryId: next.categoryId, categorySource: next.categoryId ? (next.categoryId !== open?.categoryId ? 'manual' : open?.categorySource) : undefined })}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Purpose" value={open.purpose} wide />
              <Fact label="Category" value={data.categories.find((item) => item.id === open.categoryId)?.name} placeholder="Uncategorized" />
              <Fact label="Note" value={open.note} />
            </FactGrid>
            <ReceiptPicker ids={open.receiptIds} onChange={(receiptIds) => update(open.id, { receiptIds })} />
            {similar > 0 && (
              <Button type="button" variant="outline" onClick={() => {
                let changed = 0;
                const pattern = payeeOf(open) !== open.counterparty ? payeeOf(open) : suggestRulePattern(open);
                if (persist((current) => { const result = reapplyRules({ ...current, rules: [...current.rules, { id: newFinanceId('rule'), pattern, field: 'any', categoryId: open.categoryId }] }); changed = result.changed; return result.data; })) { setNotice(`Rule added; ${plural(changed, 'transaction')} updated.`); setOpenId(null); }
              }}>Use this category for {plural(similar, 'similar payment')} too</Button>
            )}
          </div>
        )}
      </RecordSheet>
    </Panel>
  );
}

// ── Regular income (shown on Budget) ───────────────────────────────────────

const blankIncome = (): IncomeSource => ({ id: newFinanceId('inc'), name: '', amount: 0, interval: 'Monthly', remindDays: 60 });

function IncomeFields({ draft, setDraft }: { draft: IncomeSource; setDraft: (next: IncomeSource) => void }) {
  return (
    <FieldGroup legend="Income" columns={2}>
      <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Salary, BAföG, Wohngeld…" /></Field>
      <Field label="Amount per payment"><Input inputMode="decimal" value={numText(draft.amount || undefined)} onChange={(event) => setDraft({ ...draft, amount: Math.abs(num(event.target.value) ?? 0) })} /></Field>
      <Choice label="Every" value={draft.interval} options={INTERVALS} onChange={(interval) => setDraft({ ...draft, interval: interval as IncomeSource['interval'] })} />
      <Field label="Matches payments containing" hint="Finds its payments in the ledger."><Input value={draft.match ?? ''} onChange={(event) => setDraft({ ...draft, match: event.target.value || undefined })} /></Field>
      <Field label="First expected on" hint="Only needed until the first payment is in the ledger."><Input type="date" value={draft.startDate ?? ''} onChange={(event) => setDraft({ ...draft, startDate: event.target.value || undefined })} /></Field>
      <Field label="Approved until" hint="Nothing is expected after the last payment day covered."><Input type="date" value={draft.approvedUntil ?? ''} onChange={(event) => setDraft({ ...draft, approvedUntil: event.target.value || undefined })} /></Field>
      <Field label="Remind to renew (days before)"><Input inputMode="numeric" value={numText(draft.remindDays)} onChange={(event) => setDraft({ ...draft, remindDays: Math.max(0, Math.round(num(event.target.value) ?? 0)) })} /></Field>
      <Field label="Ended on"><Input type="date" value={draft.endedOn ?? ''} onChange={(event) => setDraft({ ...draft, endedOn: event.target.value || undefined })} /></Field>
      <Field label="Notes" className="sm:col-span-2"><Input value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

export function IncomePanel({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankIncome);
  const [openId, setOpenId] = useState<string | null>(null);
  const statuses = useMemo(() => incomeStatuses(data, ledgerEndOf(data, today)), [data, today]);
  const open = data.incomes.find((item) => item.id === openId) ?? null;
  const openStatus = statuses.find((item) => item.source?.id === openId);
  return (
    <Panel
      title="Regular income"
      icon={HandCoins}
      bodyClassName="p-0"
      actions={
        <PopoverEditor title="Add income">
          <IncomeFields draft={draft} setDraft={setDraft} />
          <Button disabled={!draft.name.trim() || !draft.amount} onClick={() => { if (persist((current) => ({ ...current, incomes: [...current.incomes, { ...draft, name: draft.name.trim() }] }))) setDraft(blankIncome()); }}><Plus className="size-4" aria-hidden="true" />Add income</Button>
        </PopoverEditor>
      }
    >
      {statuses.length === 0 ? <EmptyPanel title="No regular income yet" description="Add what should arrive regularly, so a missing payment is noticed." /> : (
        <ListRows>
          {statuses.map((item) => (
            <ListRow
              key={item.source?.id ?? item.name}
              title={item.name}
              onOpen={item.source ? () => setOpenId(item.source!.id) : undefined}
              muted={!!item.source?.endedOn}
              detail={[item.interval, item.last && `last ${dayLabel(item.last)}`, item.source?.endedOn ? `ended ${item.source.endedOn}` : item.expected ? `next ${dayLabel(item.expected)}` : 'nothing more expected', item.approvedUntil && `approved until ${item.approvedUntil}`].filter(Boolean).join(' · ')}
              meta={<>{item.missing && <Badge variant="destructive">Late</Badge>}{!item.source && <Badge variant="outline">Found in transactions</Badge>}<Money value={item.amount} className="font-medium" /></>}
              actions={!item.source && <Button type="button" size="sm" aria-label={`Track ${item.name}`} onClick={() => persist((current) => ({ ...current, incomes: [...current.incomes, { ...blankIncome(), name: item.name, amount: item.amount, interval: item.interval, match: item.match }] }))}>Track</Button>}
            />
          ))}
        </ListRows>
      )}
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle="Regular income"
        renderEdit={(current, setCurrent) => <IncomeFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, incomes: current.incomes.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && <ConfirmDelete itemName={open.name} itemLabel="income" onDelete={() => { persist((current) => ({ ...current, incomes: current.incomes.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <FactGrid>
            <Fact label="Amount" value={<Money value={open.amount} />} emphasis />
            <Fact label="Every" value={open.interval} />
            <Fact label="Last received" value={openStatus?.last} placeholder="Not in the ledger" />
            <Fact label="Next expected" value={openStatus?.expected} placeholder="Nothing more expected" />
            <Fact label="Approved until" value={open.approvedUntil} />
            <Fact label="Notes" value={open.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </Panel>
  );
}
