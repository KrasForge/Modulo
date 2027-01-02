// Bespoke Wishlist & Purchases tracker: budget/spend KPI strip, Want/Need/Gift/Upgrade filters,
// inline quick-add with price, 1-click status progression (Saved -> Comparing -> Ordered -> Received),
// return-by & warranty countdowns, and split-pane item dossier — backed by `wishlist-purchases`.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, ExternalLink, Package, Plus, Search, ShieldCheck, ShoppingBag,
  Sparkles, Star, Trash2, Undo2, X,
} from 'lucide-react';
import {
  Button, Checkbox, Combobox, Input, ScrollArea, Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue, Textarea, cn, useToast,
} from '@/ui';
import { emptyLifeCollection, newLifeId, type LifeCollectionData, type LifeRecord } from '../../features/workspace/lifeStore';
import { useLifeCollection } from '../../features/workspace/useLifeCollection';
import { useInHubTopBar } from '../../features/workspace/plugins/hubChrome';
import { isoDate } from '../../features/workspace/planner';

const WISHLIST_STATUSES = ['Saved', 'Comparing', 'Ordered', 'Received', 'Returned'] as const;
const WISHLIST_CATEGORIES = ['Want', 'Need', 'Gift', 'Upgrade'] as const;

const NEXT_STATUS: Record<string, string | undefined> = {
  Saved: 'Comparing',
  Comparing: 'Ordered',
  Ordered: 'Received',
};

const STATUS_STYLE: Record<string, string> = {
  Saved: 'bg-surface-2 text-muted-foreground',
  Comparing: 'bg-info/15 text-info',
  Ordered: 'bg-warning/15 text-warning',
  Received: 'bg-success/15 text-success',
  Returned: 'bg-destructive/15 text-destructive',
};

function fmtPrice(amount?: number): string {
  if (amount == null || !Number.isFinite(amount)) return '';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(amount);
}

function daysUntil(target: string | undefined, today: string): number | null {
  if (!target || !/^\d{4}-\d{2}-\d{2}$/.test(target)) return null;
  const a = new Date(`${today}T00:00:00`);
  const b = new Date(`${target}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function WishlistPurchasesView() {
  const inHubTopBar = useInHubTopBar();
  const { toast } = useToast();
  const [collection, persist, ready] = useLifeCollection('wishlist-purchases');
  const data: LifeCollectionData = collection ?? emptyLifeCollection();
  const items = data.records;
  const today = isoDate(new Date());

  const [statusTab, setStatusTab] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Inline quick-add
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPrice, setQuickPrice] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>('Want');
  const quickInputRef = useRef<HTMLInputElement>(null);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  );

  const totals = useMemo(() => {
    const sum = (statuses: string[]) => items.filter((i) => statuses.includes(i.status)).reduce((acc, i) => acc + (i.amount ?? 0), 0);
    const activeReturns = items.filter((i) => {
      const d = daysUntil(i.values.returnBy, today);
      return d !== null && d >= 0 && d <= 14 && i.status !== 'Returned';
    }).length;
    return {
      wishlistValue: sum(['Saved', 'Comparing']),
      orderedValue: sum(['Ordered']),
      receivedValue: sum(['Received']),
      activeReturns,
    };
  }, [items, today]);

  const updateItem = (id: string, updater: (item: LifeRecord) => LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.map((item) => (item.id === id ? updater(item) : item)),
    }));
  };

  const createItem = () => {
    const clean = quickTitle.trim();
    if (!clean) return;
    const parsedPrice = quickPrice.trim() ? Number(quickPrice) : undefined;
    const amount = parsedPrice !== undefined && Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : undefined;
    const record: LifeRecord = {
      id: newLifeId('record'),
      title: clean,
      status: statusTab !== 'All' ? statusTab : 'Saved',
      category: quickCategory,
      amount,
      recurrence: 'Once',
      favorite: false,
      tags: [],
      values: {},
      checklist: [],
      log: [],
    };
    if (persist((current) => ({ ...current, records: [record, ...current.records] }))) {
      setSelectedId(record.id);
      setQuickTitle('');
      setQuickPrice('');
      toast({ title: `Added ${clean}` });
    }
  };

  const deleteItem = (item: LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.filter((entry) => entry.id !== item.id),
      occurrenceCompletions: current.occurrenceCompletions.filter((entry) => entry.recordId !== item.id),
    }));
    if (selectedId === item.id) setSelectedId(null);
    toast({ title: `Removed ${item.title}` });
  };

  const advanceStatus = (item: LifeRecord) => {
    const next = NEXT_STATUS[item.status];
    if (!next) return;
    updateItem(item.id, (current) => ({
      ...current,
      status: next,
      log: [{ id: newLifeId('log'), date: today, title: `Moved to ${next}` }, ...current.log],
    }));
    toast({ title: `${item.title} → ${next}` });
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (statusTab !== 'All' && item.status !== statusTab) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return [item.title, item.category, item.status, item.notes ?? '', Object.values(item.values).join(' ')].join(' ').toLowerCase().includes(q);
    });
  }, [items, statusTab, categoryFilter, search]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Top command bar */}
      <header
        className={cn(
          'flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur',
          inHubTopBar && 'border-b-border/60',
        )}
      >
        {!inHubTopBar && (
          <div className="mr-1 flex items-center gap-2">
            <ShoppingBag className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight">Wishlist &amp; Purchases</h2>
          </div>
        )}

        <div className="inline-flex flex-wrap items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="Purchase status">
          {(['All', ...WISHLIST_STATUSES] as const).map((status) => {
            const count = status === 'All' ? items.length : items.filter((i) => i.status === status).length;
            return (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={statusTab === status}
                onClick={() => setStatusTab(status)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                  statusTab === status ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{status}</span>
                {count > 0 && (
                  <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <Button
          size="sm"
          variant="primary"
          className="ml-auto h-8 gap-1.5 rounded-lg px-3 text-xs"
          onClick={() => window.setTimeout(() => quickInputRef.current?.focus(), 40)}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add item
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Wishlist Directory */}
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            selectedItem ? 'w-full border-r border-border/75 md:w-[24rem] lg:w-[27rem] md:shrink-0' : 'mx-auto w-full max-w-5xl flex-1',
          )}
        >
          {/* Compact spend bar + quick-add */}
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/60 p-3.5">
            {items.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Wishlist <strong className="font-mono font-semibold text-foreground">{fmtPrice(totals.wishlistValue)}</strong></span>
                <span>Ordered <strong className="font-mono font-semibold text-warning">{fmtPrice(totals.orderedValue)}</strong></span>
                <span>Received <strong className="font-mono font-semibold text-success">{fmtPrice(totals.receivedValue)}</strong></span>
                {totals.activeReturns > 0 && (
                  <span className="rounded-full bg-warning/15 px-2 py-px text-xxs font-medium text-warning">
                    {totals.activeReturns} return window{totals.activeReturns === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface/60 px-2.5 py-1.5 focus-within:border-primary/60 focus-within:bg-background">
              <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={quickInputRef}
                type="text"
                value={quickTitle}
                disabled={!ready}
                onChange={(event) => setQuickTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') createItem(); if (event.key === 'Escape') setQuickTitle(''); }}
                placeholder="Add something you want, need, or ordered…"
                aria-label="Add wishlist item"
                className="min-w-[10rem] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                value={quickPrice}
                disabled={!ready}
                onChange={(event) => setQuickPrice(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') createItem(); }}
                placeholder="€ Price"
                aria-label="Target price"
                className="w-20 rounded-md bg-background/60 px-2 py-1 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/65"
              />
              <Select value={quickCategory} onValueChange={setQuickCategory}>
                <SelectTrigger className="h-7 w-24 border-border/60 bg-background/70 text-xs shadow-none" aria-label="Item category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WISHLIST_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              {quickTitle.trim() && (
                <Button size="sm" variant="primary" className="h-7 rounded-lg px-2.5 text-xs" onClick={createItem}>Add</Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative min-w-[9rem] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search items, vendors, order numbers…"
                  aria-label="Search wishlist"
                  className="h-8 rounded-lg border-border/75 bg-surface/50 pl-8 text-xs shadow-none"
                />
              </div>
              <Combobox
                value={categoryFilter}
                onValueChange={setCategoryFilter}
                aria-label="Filter by category"
                placeholder="Category"
                className="h-8 w-28 text-xs"
                options={[{ value: 'all', label: 'All types' }, ...WISHLIST_CATEGORIES.map((c) => ({ value: c, label: c }))]}
              />
            </div>
          </div>

          <ScrollArea className="flex-1">
            {filteredItems.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                <span className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted-foreground">
                  <ShoppingBag className="size-5" aria-hidden="true" />
                </span>
                <p className="text-sm font-medium">{items.length === 0 ? 'Your wishlist is empty' : 'No matching items'}</p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  Track wants, upgrades, orders in transit, return windows, and warranties in one place.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-0.5 p-2">
                {filteredItems.map((item) => {
                  const active = item.id === selectedId;
                  const next = NEXT_STATUS[item.status];
                  const returnDays = daysUntil(item.values.returnBy, today);
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedId(item.id); } }}
                      className={cn(
                        'group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-primary/10 ring-1 ring-inset ring-primary/35' : 'hover:bg-surface-2/75',
                      )}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground">
                        {item.status === 'Ordered' ? <Package className="size-4 text-warning" /> : <ShoppingBag className="size-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{item.title}</span>
                          {item.favorite && <Star className="size-3 shrink-0 fill-warning text-warning" aria-label="Favorite" />}
                          {returnDays !== null && returnDays >= 0 && returnDays <= 14 && item.status !== 'Returned' && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-warning/15 px-1.5 py-px text-xxs text-warning">
                              <Undo2 className="size-2.5" aria-hidden="true" />
                              Return {returnDays}d
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {[item.category, item.values.vendor, item.values.orderNumber ? `#${item.values.orderNumber}` : ''].filter(Boolean).join(' · ')}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {item.amount != null && (
                          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                            {fmtPrice(item.amount)}
                          </span>
                        )}
                        <span className={cn('rounded-full px-2 py-0.5 text-xxs font-medium', STATUS_STYLE[item.status] ?? 'bg-surface-2 text-muted-foreground')}>
                          {item.status}
                        </span>
                        {next && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-6 w-6 opacity-0 transition-opacity hover:bg-background hover:text-primary group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"
                            title={`Move to ${next}`}
                            aria-label={`Move ${item.title} to ${next}`}
                            onClick={(event) => { event.stopPropagation(); advanceStatus(item); }}
                          >
                            <ArrowRight className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </div>

        {/* Right Item Dossier */}
        {selectedItem && (
          <PurchaseDossier
            key={selectedItem.id}
            item={selectedItem}
            today={today}
            onClose={() => setSelectedId(null)}
            onUpdate={(updater) => updateItem(selectedItem.id, updater)}
            onDelete={() => deleteItem(selectedItem)}
            onAdvance={() => advanceStatus(selectedItem)}
          />
        )}
      </div>
    </div>
  );
}

function PurchaseDossier({
  item,
  today,
  onClose,
  onUpdate,
  onDelete,
  onAdvance,
}: {
  item: LifeRecord;
  today: string;
  onClose: () => void;
  onUpdate: (updater: (current: LifeRecord) => LifeRecord) => void;
  onDelete: () => void;
  onAdvance: () => void;
}) {
  const [checkDraft, setCheckDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState(item.notes ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => { setNotesDraft(item.notes ?? ''); }, [item.notes]);
  const next = NEXT_STATUS[item.status];
  const warrantyDays = daysUntil(item.values.warrantyUntil, today);

  const setField = (key: string, value: string) => {
    onUpdate((current) => {
      const nextValues = { ...current.values };
      if (value.trim()) nextValues[key] = value;
      else delete nextValues[key];
      return { ...current, values: nextValues };
    });
  };

  const addCheck = () => {
    const title = checkDraft.trim();
    if (!title) return;
    onUpdate((c) => ({ ...c, checklist: [...c.checklist, { id: newLifeId('check'), title, done: false }] }));
    setCheckDraft('');
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/75 bg-card/45 px-5 py-4">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <ShoppingBag className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-lg font-semibold tracking-tight">{item.title}</h3>
              <button
                type="button"
                onClick={() => onUpdate((c) => ({ ...c, favorite: !c.favorite }))}
                aria-label={item.favorite ? 'Remove favorite' : 'Mark favorite'}
                className="rounded-md p-1 text-muted-foreground hover:bg-surface-2 hover:text-warning"
              >
                <Star className={cn('size-4', item.favorite && 'fill-warning text-warning')} />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {[item.category, item.values.vendor, item.amount != null ? fmtPrice(item.amount) : ''].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Select value={item.status} onValueChange={(status) => onUpdate((c) => ({ ...c, status }))}>
              <SelectTrigger className="h-7 w-28 rounded-lg text-xs shadow-none"><SelectValue /></SelectTrigger>
              <SelectContent>{WISHLIST_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close item dossier">
              <X className="size-4" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {next && (
            <Button size="sm" variant="primary" className="h-7 gap-1.5 rounded-lg px-2.5 text-xs" onClick={onAdvance}>
              Move to {next}
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          )}
          {item.values.productUrl && (
            <a
              href={/^https?:\/\//i.test(item.values.productUrl) ? item.values.productUrl : `https://${item.values.productUrl}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs hover:bg-surface-2"
            >
              <Sparkles className="size-3 text-muted-foreground" aria-hidden="true" />
              Product link
              <ExternalLink className="size-2.5 text-muted-foreground" aria-hidden="true" />
            </a>
          )}
          {warrantyDays !== null && warrantyDays > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-0.5 text-xxs font-medium text-success">
              <ShieldCheck className="size-3" aria-hidden="true" />
              Warranty {warrantyDays}d left
            </span>
          )}
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5">
          <section className="grid gap-3 rounded-xl border border-border/75 bg-card/65 p-4 sm:grid-cols-2">
            <PurchaseInput label="Item name" value={item.title} onSave={(v) => { if (v.trim()) onUpdate((c) => ({ ...c, title: v.trim() })); }} />
            <div className="flex flex-col gap-1">
              <span className="text-xxs font-medium text-muted-foreground">Category</span>
              <Select value={item.category} onValueChange={(category) => onUpdate((c) => ({ ...c, category }))}>
                <SelectTrigger className="h-8 rounded-lg text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{WISHLIST_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <PurchaseInput
              label="Target or paid price (€)"
              type="number"
              value={item.amount != null ? String(item.amount) : ''}
              onSave={(v) => {
                const n = v.trim() ? Number(v) : undefined;
                onUpdate((c) => ({ ...c, amount: n !== undefined && Number.isFinite(n) && n >= 0 ? n : undefined }));
              }}
            />
            <PurchaseInput label="Vendor / Store" value={item.values.vendor ?? ''} onSave={(v) => setField('vendor', v)} />
            <PurchaseInput label="Order number" value={item.values.orderNumber ?? ''} onSave={(v) => setField('orderNumber', v)} />
            <PurchaseInput label="Return by" type="date" value={item.values.returnBy ?? ''} onSave={(v) => setField('returnBy', v)} />
            <PurchaseInput label="Warranty until" type="date" value={item.values.warrantyUntil ?? ''} onSave={(v) => setField('warrantyUntil', v)} />
            <PurchaseInput label="Product URL" value={item.values.productUrl ?? ''} placeholder="https://…" onSave={(v) => setField('productUrl', v)} />
          </section>

          <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/65 p-4">
            <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Comparison checklist ({item.checklist.length})</h4>
            <div className="flex items-center gap-2">
              <Input
                value={checkDraft}
                onChange={(event) => setCheckDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addCheck(); }}
                placeholder="Compare specs, check review, wait 48h…"
                aria-label="Add comparison check"
                className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
              />
              <Button size="sm" variant="outline" className="h-8 rounded-lg px-2.5 text-xs" disabled={!checkDraft.trim()} onClick={addCheck}>Add</Button>
            </div>
            {item.checklist.length > 0 && (
              <div className="flex flex-col gap-1">
                {item.checklist.map((entry) => (
                  <div key={entry.id} className="group flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-2/60">
                    <Checkbox
                      checked={entry.done}
                      onCheckedChange={(checked) =>
                        onUpdate((c) => ({ ...c, checklist: c.checklist.map((e) => (e.id === entry.id ? { ...e, done: checked === true } : e)) }))
                      }
                    />
                    <span className={cn('min-w-0 flex-1 truncate text-xs', entry.done && 'text-muted-foreground line-through')}>{entry.title}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:text-destructive coarse:opacity-100"
                      aria-label={`Remove ${entry.title}`}
                      onClick={() => onUpdate((c) => ({ ...c, checklist: c.checklist.filter((e) => e.id !== entry.id) }))}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <label className="flex flex-col gap-1">
            <span className="text-xxs font-medium text-muted-foreground">Notes &amp; alternatives</span>
            <Textarea
              value={notesDraft}
              rows={3}
              placeholder="Pros, cons, alternative models, price history…"
              className="rounded-xl border-border/75 bg-card/60 text-xs"
              onChange={(event) => setNotesDraft(event.target.value)}
              onBlur={() => {
                const clean = notesDraft.trim() || undefined;
                if (clean !== item.notes) onUpdate((c) => ({ ...c, notes: clean }));
              }}
            />
          </label>

          <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/[0.04] px-4 py-3">
            <span className="text-xs text-muted-foreground">Delete {item.title}</span>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={onDelete}>Confirm</Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" className="h-7 border-destructive/40 text-xs text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="size-3.5" aria-hidden="true" />
                Delete
              </Button>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function PurchaseInput({ label, value, placeholder, type = 'text', onSave }: { label: string; value: string; placeholder?: string; type?: 'text' | 'date' | 'number'; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xxs font-medium text-muted-foreground">{label}</span>
      <Input
        type={type}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value);
          if (type === 'date') onSave(event.target.value);
        }}
        onBlur={() => { if (draft !== value) onSave(draft); }}
        className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
      />
    </label>
  );
}
