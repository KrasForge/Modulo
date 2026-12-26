import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ChefHat, FlaskConical, Leaf, Pause, Play, Plus, RotateCcw, Scale, Star } from 'lucide-react';
import { Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  RecordSheet,
  ViewShell,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { DayProgress } from '../KitWidgets';
import { isoDate } from '../planner';
import { newKitId, type KitEntry, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from './WeightliftingView';

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

function daysBetween(start: string | undefined, end: string): number | undefined {
  if (!start) return undefined;
  const diff = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(diff) ? diff : undefined;
}

// ── 1. Fermentation Lab ──────────────────────────────────────────────────────

const FERMENT_TYPES = ['Kimchi', 'Hot sauce', 'Sourdough', 'Sauerkraut', 'Kombucha', 'Other'] as const;
const FERMENT_STATUSES = ['Fermenting', 'Ready', 'Eaten', 'Failed'] as const;
const FERMENT_ACTIONS = ['Start', 'Feed starter', 'Burp / check', 'Taste', 'Bake', 'Bottle', 'Discard'] as const;

function BatchForm({ draft, setDraft }: { draft: KitItem; setDraft: (next: KitItem) => void }) {
  return (
    <FieldGroup legend="Batch" columns={2}>
      <Field label="Batch">
        <Input value={draft.values.name ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, name: e.target.value } })} placeholder="Napa cabbage kimchi" />
      </Field>
      <Choice label="Type" value={draft.values.type ?? ''} clearable clearLabel="—" options={FERMENT_TYPES} onChange={(type) => setDraft({ ...draft, values: { ...draft.values, type } })} />
      <Field label="Started">
        <Input type="date" value={draft.values.started ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, started: e.target.value } })} />
      </Field>
      <Field label="Ready around">
        <Input type="date" value={draft.values.ready ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, ready: e.target.value } })} />
      </Field>
      <Field label="Salt (%)">
        <Input inputMode="decimal" value={draft.values.salt ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, salt: e.target.value } })} placeholder="2.5" />
      </Field>
      <Choice label="Status" value={draft.values.status ?? 'Fermenting'} options={FERMENT_STATUSES} onChange={(status) => setDraft({ ...draft, values: { ...draft.values, status } })} />
    </FieldGroup>
  );
}

function FermentationLab({ kit, data, persist, onLogEntry, laneBanner, navigateView }: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const blankBatch = (): KitItem => ({ id: newKitId('item'), collection: 'batches', values: { started: today, status: 'Fermenting' }, createdAt: new Date().toISOString() });
  const [batchDraft, setBatchDraft] = useState<KitItem>(blankBatch);
  const [openBatchId, setOpenBatchId] = useState<string | null>(null);
  const [vegGrams, setVegGrams] = useState('1000');
  const [saltPct, setSaltPct] = useState('2.5');
  const [checkBatch, setCheckBatch] = useState('');
  const [checkAction, setCheckAction] = useState<string>('Burp / check');
  const [checkNotes, setCheckNotes] = useState('');

  const batches = useMemo(() => data.items.filter((i) => i.collection === 'batches'), [data.items]);
  const activeBatches = batches.filter((b) => b.values.status === 'Fermenting' || b.values.status === 'Ready');
  const archivedBatches = batches.filter((b) => b.values.status === 'Eaten' || b.values.status === 'Failed');
  const checks = useMemo(() => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)), [data.entries]);
  const openBatch = batches.find((b) => b.id === openBatchId) ?? null;

  const saltGrams = Math.round(((Number(vegGrams) || 0) * (Number(saltPct) || 0)) / 10) / 10;

  const addBatch = () => {
    const values = cleanValues(batchDraft.values);
    if (!values.name) return;
    if (persist((cur) => ({ ...cur, items: [...cur.items, { ...batchDraft, values }] }))) setBatchDraft(blankBatch());
  };

  const quickCheck = (batchName: string, action = 'Burp / check') => {
    onLogEntry({ id: newKitId('entry'), date: today, values: cleanValues({ batch: batchName, action, notes: checkNotes }) });
    setCheckNotes('');
  };

  return (
    <ViewShell
      title={kit.title}
      icon={FlaskConical}
      subtitle="Active jars, salt percentages, fermentation timelines, and burp/feeding logs."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {navigateView && (
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('meal-planner')}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Meals
            </Button>
          )}
          <PopoverEditor title="Start batch">
            <BatchForm draft={batchDraft} setDraft={setBatchDraft} />
            <Button onClick={addBatch} disabled={!batchDraft.values.name?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Start batch
            </Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-5">
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Jars &amp; Cultures ({activeBatches.length})
              </h3>
              {activeBatches.length === 0 ? (
                <EmptyPanel title="No active batches" description="Start a kimchi, sourdough, or hot sauce batch to track its salt % and ready date." />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {activeBatches.map((batch) => {
                    const dayNum = daysBetween(batch.values.started, today);
                    return (
                      <article key={batch.id} className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => setOpenBatchId(batch.id)} className="min-w-0 text-left">
                            <h4 className="truncate text-sm font-semibold hover:text-primary">{batch.values.name}</h4>
                            <p className="text-xs text-muted-foreground">
                              {[batch.values.type, batch.values.salt ? `${batch.values.salt}% salt` : '', dayNum !== undefined ? `Day ${Math.max(0, dayNum)}` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </button>
                          <Badge variant={batch.values.status === 'Ready' ? 'success' : 'secondary'} className="text-xxs">
                            {batch.values.status}
                          </Badge>
                        </div>
                        <DayProgress start={batch.values.started} end={batch.values.ready} today={today} />
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => quickCheck(batch.values.name, 'Burp / check')}>
                            Log check
                          </Button>
                          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => quickCheck(batch.values.name, 'Feed starter')}>
                            Feed
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {archivedBatches.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Past Batches</h3>
                <div className="flex flex-wrap gap-2">
                  {archivedBatches.map((batch) => (
                    <button
                      key={batch.id}
                      type="button"
                      onClick={() => setOpenBatchId(batch.id)}
                      className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs hover:border-primary/40"
                    >
                      <span className="font-medium">{batch.values.name}</span>
                      <Badge variant="outline" className="text-xxs">{batch.values.status}</Badge>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          <aside className="space-y-4">
            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Scale className="size-3.5 text-primary" aria-hidden="true" />
                Brine &amp; Salt Calculator
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xxs text-muted-foreground">
                  Weight (g)
                  <Input inputMode="decimal" value={vegGrams} onChange={(e) => setVegGrams(e.target.value)} className="h-8 text-sm" />
                </label>
                <label className="space-y-1 text-xxs text-muted-foreground">
                  Salt (%)
                  <Input inputMode="decimal" value={saltPct} onChange={(e) => setSaltPct(e.target.value)} className="h-8 text-sm" />
                </label>
              </div>
              <p className="rounded-md bg-primary/10 px-3 py-2 text-center text-sm font-semibold tabular-nums text-primary">
                {saltGrams} g salt
              </p>
            </section>

            <section className="space-y-2.5 rounded-lg border border-border bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Recent Checks ({checks.length})</h3>
              <div className="space-y-2">
                <Input value={checkBatch} onChange={(e) => setCheckBatch(e.target.value)} placeholder="Batch name" className="h-8 text-xs" />
                <Choice label="Action" value={checkAction} options={FERMENT_ACTIONS} onChange={setCheckAction} layout="stacked" />
                <Input value={checkNotes} onChange={(e) => setCheckNotes(e.target.value)} placeholder="Bubble activity, pH, taste…" className="h-8 text-xs" />
                <Button type="button" size="sm" className="w-full" disabled={!checkBatch.trim()} onClick={() => { quickCheck(checkBatch, checkAction); setCheckBatch(''); }}>
                  Record check
                </Button>
              </div>
              {checks.length > 0 && (
                <ul className="divide-y divide-border pt-2 text-xs">
                  {checks.slice(0, 12).map((c) => (
                    <li key={c.id} className="py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{c.values.batch || 'Check'}</span>
                        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{c.date}</span>
                      </div>
                      <p className="text-xxs text-muted-foreground">{[c.values.action, c.values.notes].filter(Boolean).join(' · ')}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>

        <RecordSheet
          record={openBatch}
          onClose={() => setOpenBatchId(null)}
          title={openBatch?.values.name || 'Batch'}
          renderEdit={(current, setCurrent) => <BatchForm draft={current} setDraft={setCurrent} />}
          onSave={(next) =>
            persist((cur) => ({
              ...cur,
              items: cur.items.map((i) => (i.id === next.id ? { ...next, values: cleanValues(next.values) } : i)),
            }))
          }
          actions={
            openBatch && (
              <ConfirmDelete
                itemName={openBatch.values.name || 'batch'}
                itemLabel="batch"
                onDelete={() => {
                  persist((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== openBatch.id) }));
                  setOpenBatchId(null);
                }}
              />
            )
          }
        >
          {openBatch && (
            <FactGrid>
              <Fact label="Type" value={openBatch.values.type} />
              <Fact label="Salt" value={openBatch.values.salt ? `${openBatch.values.salt}%` : undefined} />
              <Fact label="Started" value={openBatch.values.started} />
              <Fact label="Ready around" value={openBatch.values.ready} />
              <Fact label="Status" value={openBatch.values.status} />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}

// ── 2. Gongfu Tea Room ───────────────────────────────────────────────────────

const TEA_TYPES = ['Green', 'White', 'Yellow', 'Oolong', 'Black (hong)', 'Sheng puer', 'Shou puer', 'Heicha'] as const;
const TEA_VESSELS = ['Gaiwan', 'Yixing pot', 'Clay pot', 'Glass'] as const;

function TeaShelfForm({ draft, setDraft }: { draft: KitItem; setDraft: (next: KitItem) => void }) {
  return (
    <FieldGroup legend="Tea" columns={2}>
      <Field label="Tea">
        <Input value={draft.values.name ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, name: e.target.value } })} placeholder="2019 Yiwu Sheng" />
      </Field>
      <Choice label="Type" value={draft.values.type ?? ''} clearable clearLabel="—" options={TEA_TYPES} onChange={(type) => setDraft({ ...draft, values: { ...draft.values, type } })} />
      <Field label="Origin">
        <Input value={draft.values.origin ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, origin: e.target.value } })} placeholder="Yunnan" />
      </Field>
      <Field label="Vendor">
        <Input value={draft.values.vendor ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, vendor: e.target.value } })} />
      </Field>
      <Field label="Left (g)">
        <Input inputMode="decimal" value={draft.values.left ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, left: e.target.value } })} placeholder="50" />
      </Field>
      <Choice label="Status" value={draft.values.status ?? 'On the shelf'} options={['Want', 'On the shelf', 'Finished']} onChange={(status) => setDraft({ ...draft, values: { ...draft.values, status } })} />
    </FieldGroup>
  );
}

function GongfuTeaRoom({ kit, data, persist, onLogEntry, laneBanner }: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const blankTea = (): KitItem => ({ id: newKitId('item'), collection: 'teas', values: { status: 'On the shelf' }, createdAt: new Date().toISOString() });
  const [teaDraft, setTeaDraft] = useState<KitItem>(blankTea);
  const [openTeaId, setOpenTeaId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('All');
  // Live Gongfu steep timer
  const [activeTea, setActiveTea] = useState('');
  const [vessel, setVessel] = useState<string>('Gaiwan');
  const [grams, setGrams] = useState('5');
  const [water, setWater] = useState('95');
  const [steepNum, setSteepNum] = useState(1);
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(false);
  const [rating, setRating] = useState('4');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const teas = useMemo(() => data.items.filter((i) => i.collection === 'teas'), [data.items]);
  const shelf = useMemo(
    () => teas.filter((t) => typeFilter === 'All' || t.values.type === typeFilter),
    [teas, typeFilter],
  );
  const sessions = useMemo(() => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)), [data.entries]);
  const openTea = teas.find((t) => t.id === openTeaId) ?? null;

  const addTea = () => {
    const values = cleanValues(teaDraft.values);
    if (!values.name) return;
    if (persist((cur) => ({ ...cur, items: [...cur.items, { ...teaDraft, values }] }))) setTeaDraft(blankTea());
  };

  const logSession = () => {
    if (!activeTea.trim()) return;
    onLogEntry({
      id: newKitId('entry'),
      date: today,
      values: cleanValues({ tea: activeTea, grams, water, steeps: String(steepNum), vessel, rating, notes }),
    });
    setRunning(false);
    setSeconds(0);
    setSteepNum(1);
    setNotes('');
  };

  return (
    <ViewShell
      title={kit.title}
      icon={Leaf}
      subtitle="Live steep timer, tea shelf inventory, and tasting journal."
      actions={
        <PopoverEditor title="Add tea">
          <TeaShelfForm draft={teaDraft} setDraft={setTeaDraft} />
          <Button onClick={addTea} disabled={!teaDraft.values.name?.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add tea
          </Button>
        </PopoverEditor>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Left: Tea Shelf */}
          <div className="min-w-0 space-y-5">
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-1">
                {['All', ...TEA_TYPES].map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setTypeFilter(type)}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-xs transition-colors',
                      typeFilter === type
                        ? 'bg-primary/15 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                    )}
                  >
                    {type}
                  </button>
                ))}
              </div>
              {shelf.length === 0 ? (
                <EmptyPanel title="Tea shelf is empty" description="Add teas with origin, vendor, and grams remaining." />
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {shelf.map((tea) => {
                    const leftG = Number(tea.values.left);
                    const low = Number.isFinite(leftG) && leftG > 0 && leftG <= 15;
                    return (
                      <article key={tea.id} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
                        <button type="button" onClick={() => setOpenTeaId(tea.id)} className="min-w-0 text-left">
                          <h4 className="truncate text-sm font-semibold hover:text-primary">{tea.values.name}</h4>
                          <p className="truncate text-xxs text-muted-foreground">
                            {[tea.values.type, tea.values.origin, tea.values.vendor].filter(Boolean).join(' · ')}
                          </p>
                        </button>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className={cn('text-xs tabular-nums', low ? 'font-medium text-warning' : 'text-muted-foreground')}>
                            {tea.values.left ? `${tea.values.left} g left` : tea.values.status || 'On the shelf'}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-xxs"
                            onClick={() => {
                              setActiveTea(tea.values.name ?? '');
                              setSteepNum(1);
                              setSeconds(0);
                            }}
                          >
                            Brew
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {sessions.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Tasting Journal</h3>
                <div className="divide-y divide-border rounded-lg border border-border bg-card">
                  {sessions.slice(0, 25).map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{s.values.tea || 'Tea session'}</p>
                        <p className="text-xs text-muted-foreground">
                          {[s.date, s.values.vessel, s.values.grams ? `${s.values.grams}g` : '', s.values.water ? `${s.values.water}°C` : '', s.values.steeps ? `${s.values.steeps} steeps` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {s.values.notes && <p className="mt-0.5 text-xs text-muted-foreground">{s.values.notes}</p>}
                      </div>
                      {s.values.rating && (
                        <span className="text-xs text-warning">{'★'.repeat(Number(s.values.rating) || 0)}</span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right: Live Gongfu Steep Timer */}
          <aside className="space-y-3 rounded-lg border border-border bg-card p-4 self-start">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Steep Timer</h3>
            <div className="flex flex-col items-center rounded-md bg-muted/40 py-4">
              <span className="text-xxs uppercase tracking-wider text-muted-foreground">Steep #{steepNum}</span>
              <span className="mt-1 font-mono text-3xl font-semibold tabular-nums">{seconds}s</span>
              <div className="mt-3 flex items-center gap-1.5">
                <Button type="button" size="sm" variant={running ? 'secondary' : 'primary'} onClick={() => setRunning((r) => !r)}>
                  {running ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
                  {running ? 'Pause' : 'Start'}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => { setRunning(false); setSeconds(0); setSteepNum((n) => n + 1); }}>
                  Next steep
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label="Reset timer" onClick={() => { setRunning(false); setSeconds(0); setSteepNum(1); }}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Input value={activeTea} onChange={(e) => setActiveTea(e.target.value)} placeholder="Tea name (or click Brew on shelf)" className="h-8 text-xs" />
              <div className="grid grid-cols-2 gap-2">
                <Input inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} placeholder="Leaf (g)" className="h-8 text-xs" />
                <Input inputMode="numeric" value={water} onChange={(e) => setWater(e.target.value)} placeholder="Water (°C)" className="h-8 text-xs" />
              </div>
              <Choice label="Vessel" value={vessel} options={TEA_VESSELS} onChange={setVessel} layout="stacked" />
              <Choice label="Rating" value={rating} options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: '★'.repeat(Number(v)) }))} onChange={setRating} layout="stacked" />
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Aroma, liquor, hui gan…" className="text-xs" />
              <Button type="button" size="sm" className="w-full" disabled={!activeTea.trim()} onClick={logSession}>
                Save tea session
              </Button>
            </div>
          </aside>
        </div>

        <RecordSheet
          record={openTea}
          onClose={() => setOpenTeaId(null)}
          title={openTea?.values.name || 'Tea'}
          renderEdit={(current, setCurrent) => <TeaShelfForm draft={current} setDraft={setCurrent} />}
          onSave={(next) =>
            persist((cur) => ({
              ...cur,
              items: cur.items.map((i) => (i.id === next.id ? { ...next, values: cleanValues(next.values) } : i)),
            }))
          }
          actions={
            openTea && (
              <ConfirmDelete
                itemName={openTea.values.name || 'tea'}
                itemLabel="tea"
                onDelete={() => {
                  persist((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== openTea.id) }));
                  setOpenTeaId(null);
                }}
              />
            )
          }
        >
          {openTea && (
            <FactGrid>
              <Fact label="Type" value={openTea.values.type} />
              <Fact label="Origin" value={openTea.values.origin} />
              <Fact label="Vendor" value={openTea.values.vendor} />
              <Fact label="Left" value={openTea.values.left ? `${openTea.values.left} g` : undefined} />
              <Fact label="Status" value={openTea.values.status} />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}

// ── 3. Cooking Desk ──────────────────────────────────────────────────────────

function CookingDesk({ kit, data, persist, onLogEntry, laneBanner, navigateView }: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const blankDish = (): KitEntry => ({ id: newKitId('entry'), date: today, values: {} });
  const blankIdea = (): KitItem => ({ id: newKitId('item'), collection: 'totry', values: { status: 'Want to try' }, createdAt: new Date().toISOString() });
  const [dishDraft, setDishDraft] = useState<KitEntry>(blankDish);
  const [ideaDraft, setIdeaDraft] = useState<KitItem>(blankIdea);

  const dishes = useMemo(() => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)), [data.entries]);
  const ideas = useMemo(() => data.items.filter((i) => i.collection === 'totry'), [data.items]);
  const columns = ['Want to try', 'Tried', 'In rotation'] as const;

  const logDish = () => {
    const values = cleanValues(dishDraft.values);
    if (!values.dish) return;
    if (onLogEntry({ ...dishDraft, values })) setDishDraft(blankDish());
  };

  const addIdea = () => {
    const values = cleanValues(ideaDraft.values);
    if (!values.dish) return;
    if (persist((cur) => ({ ...cur, items: [...cur.items, { ...ideaDraft, values }] }))) setIdeaDraft(blankIdea());
  };

  return (
    <ViewShell
      title={kit.title}
      icon={ChefHat}
      subtitle="Recipe queue board and culinary log."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {navigateView && (
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('meal-planner')}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Meals
            </Button>
          )}
          <PopoverEditor title="Add dish to try">
            <FieldGroup legend="Recipe idea" columns={2}>
              <Field label="Dish">
                <Input value={ideaDraft.values.dish ?? ''} onChange={(e) => setIdeaDraft({ ...ideaDraft, values: { ...ideaDraft.values, dish: e.target.value } })} />
              </Field>
              <Field label="Source">
                <Input value={ideaDraft.values.source ?? ''} onChange={(e) => setIdeaDraft({ ...ideaDraft, values: { ...ideaDraft.values, source: e.target.value } })} />
              </Field>
              <Choice label="Status" value={ideaDraft.values.status ?? 'Want to try'} options={columns} onChange={(status) => setIdeaDraft({ ...ideaDraft, values: { ...ideaDraft.values, status } })} />
            </FieldGroup>
            <Button onClick={addIdea} disabled={!ideaDraft.values.dish?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Add idea
            </Button>
          </PopoverEditor>
          <PopoverEditor title="Log cook">
            <FieldGroup legend="Cook" columns={2}>
              <Field label="Date">
                <Input type="date" value={dishDraft.date} onChange={(e) => setDishDraft({ ...dishDraft, date: e.target.value })} />
              </Field>
              <Field label="Dish">
                <Input value={dishDraft.values.dish ?? ''} onChange={(e) => setDishDraft({ ...dishDraft, values: { ...dishDraft.values, dish: e.target.value } })} />
              </Field>
              <Field label="Technique / source">
                <Input value={dishDraft.values.source ?? ''} onChange={(e) => setDishDraft({ ...dishDraft, values: { ...dishDraft.values, source: e.target.value } })} />
              </Field>
              <Choice label="Rating" value={dishDraft.values.rating ?? ''} clearable clearLabel="No rating" options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: '★'.repeat(Number(v)) }))} onChange={(rating) => setDishDraft({ ...dishDraft, values: { ...dishDraft.values, rating } })} />
              <Field label="Adjustments for next time" className="sm:col-span-2">
                <Textarea rows={2} value={dishDraft.values.notes ?? ''} onChange={(e) => setDishDraft({ ...dishDraft, values: { ...dishDraft.values, notes: e.target.value } })} />
              </Field>
            </FieldGroup>
            <Button onClick={logDish} disabled={!dishDraft.values.dish?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Log cook
            </Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        {/* Recipe Queue Board */}
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Recipe Queue</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {columns.map((col) => {
              const items = ideas.filter((i) => (i.values.status || 'Want to try') === col);
              return (
                <div key={col} className="rounded-lg border border-border bg-muted/25 p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-muted-foreground">
                    <span>{col}</span>
                    <span className="tabular-nums">{items.length}</span>
                  </div>
                  {items.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground/70">Empty</p>
                  ) : (
                    <ul className="space-y-2">
                      {items.map((item) => (
                        <li key={item.id} className="rounded-md border border-border bg-card p-2.5 text-sm">
                          <p className="font-medium">{item.values.dish}</p>
                          {item.values.source && <p className="text-xs text-muted-foreground">{item.values.source}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Dish Journal */}
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Cook Log ({dishes.length})</h3>
          {dishes.length === 0 ? (
            <EmptyPanel title="No dishes logged yet" description="Log what you cooked along with seasoning/timing adjustments for next time." />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {dishes.slice(0, 30).map((d) => (
                <article key={d.id} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-semibold">{d.values.dish || 'Dish'}</h4>
                    <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{d.date}</span>
                  </div>
                  {d.values.rating && (
                    <span className="inline-flex items-center gap-0.5 text-xs text-warning">
                      <Star className="size-3 fill-current" aria-hidden="true" />
                      {d.values.rating}/5
                    </span>
                  )}
                  {d.values.source && <p className="text-xs text-muted-foreground">{d.values.source}</p>}
                  {d.values.notes && <p className="line-clamp-3 text-xs text-muted-foreground">{d.values.notes}</p>}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </ViewShell>
  );
}

export function KitchenLabView(props: BespokeKitViewProps) {
  if (props.kit.id === 'hobby-fermentation') return <FermentationLab {...props} />;
  if (props.kit.id === 'hobby-gongfu-tea') return <GongfuTeaRoom {...props} />;
  return <CookingDesk {...props} />;
}
