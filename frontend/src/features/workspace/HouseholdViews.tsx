import { lazy, useMemo, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Check,
  Gauge,
  Home,
  IdCard,
  KeyRound,
  ListChecks,
  Minus,
  PackageSearch,
  Plus,
  Printer,
  ShoppingBasket,
  Siren,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { Badge, Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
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
  LinkOut,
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
import { ViewSwitch } from '../chora/ViewSwitch';
import { PopoverEditor } from './EntryPopover';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { isoDate } from './planner';
import { ReceiptPicker } from './PaperlessPicker';
import { useHouseholdStore, useMealPlannerStore } from './usePluginDataStores';
import { useFinance } from './useFinance';
import { newMealPlannerId } from './mealPlanner';
import type { WorkspaceViewProps } from './plugins/types';
import {
  DOCUMENT_KINDS,
  ITEM_CATEGORIES,
  MAINTENANCE_TEMPLATES,
  METER_KINDS,
  RECURRENCE_UNITS,
  RENEWAL_LEAD_DAYS,
  STATEMENT_STATUSES,
  SUPPLY_CATEGORIES,
  activeItems,
  billProjection,
  completeTask,
  currentColdRent,
  dueState,
  emergencyKit,
  homeAlerts,
  insuranceCheck,
  isLow,
  kitProgress,
  maintenanceCost,
  meterReadings,
  monthlyHousingCost,
  monthlyUsage,
  newHouseholdId,
  readingProblems,
  removeItem,
  removeMeter,
  removeTask,
  renewalState,
  rentCheck,
  restock,
  searchItems,
  statementCheck,
  taskFromTemplate,
  taskHistory,
  toBuy,
  consumeSupply,
  warrantyStatus,
  type DueState,
  type HomeAlert,
  type HouseholdData,
  type Housing,
  type InventoryItem,
  type MaintenanceTask,
  type Meter,
  type PersonalDocument,
  type RenewalState,
  type ServiceChargeStatement,
  type Supply,
} from './household';

type Persist = (update: (current: HouseholdData) => HouseholdData) => boolean;
interface TabProps { data: HouseholdData; persist: Persist; today: string; navigate?: (view: string) => void; }

const num = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
const numText = (value: number | undefined): string => value === undefined ? '' : String(value);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const money = (value: number | undefined): string => value === undefined ? '—' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(value);
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

/** Every Home tab reads and writes the one household record. */
function HouseholdPage({ title, icon, subtitle, navigate, render }: { title: string; icon: LucideIcon; subtitle: string; navigate?: (view: string) => void; render: (props: TabProps) => ReactNode }) {
  const [data, persist] = useHouseholdStore();
  const today = isoDate(new Date());
  return <ViewShell title={title} icon={icon} subtitle={subtitle}>{render({ data, persist, today, navigate })}</ViewShell>;
}

const roomOptions = (data: HouseholdData) => data.rooms;

// ── Maintenance ────────────────────────────────────────────────────────────

const DUE_BADGE: Record<DueState, { label: string; variant: 'destructive' | 'warning' | 'outline' | 'secondary' }> = {
  overdue: { label: 'Overdue', variant: 'destructive' },
  'due-soon': { label: 'Due soon', variant: 'warning' },
  upcoming: { label: 'Scheduled', variant: 'outline' },
  paused: { label: 'Paused', variant: 'secondary' },
};
const recurrenceLabel = (task: MaintenanceTask): string => task.recurrence ? `every ${task.recurrence.every === 1 ? '' : `${task.recurrence.every} `}${task.recurrence.every === 1 ? task.recurrence.unit.replace(/s$/, '') : task.recurrence.unit}` : 'once';
const blankTask = (today: string): MaintenanceTask => ({ id: newHouseholdId('task'), title: '', recurrence: { every: 1, unit: 'years' }, nextDue: today, active: true });

function TaskFields({ data, draft, setDraft }: { data: HouseholdData; draft: MaintenanceTask; setDraft: (next: MaintenanceTask) => void }) {
  return (
    <FieldGroup legend="Job" columns={2}>
      <Field label="Job" className="sm:col-span-2"><Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Service the boiler" /></Field>
      <Choice label="Room" value={draft.room} clearable clearLabel="No room" placeholder="No room" options={roomOptions(data)} onChange={(room) => setDraft({ ...draft, room: room || undefined })} />
      <Choice label="For item" value={draft.itemId} clearable clearLabel="None" placeholder="None" options={activeItems(data).map((item) => ({ value: item.id, label: item.name }))} onChange={(itemId) => setDraft({ ...draft, itemId: itemId || undefined })} />
      <Field label="Next due"><Input type="date" value={draft.nextDue} onChange={(event) => setDraft({ ...draft, nextDue: event.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Repeat every"><Input inputMode="numeric" value={draft.recurrence ? String(draft.recurrence.every) : ''} placeholder="once" onChange={(event) => { const every = Math.round(num(event.target.value) ?? 0); setDraft({ ...draft, recurrence: every > 0 ? { every, unit: draft.recurrence?.unit ?? 'months' } : null }); }} /></Field>
        <Choice label="Unit" value={draft.recurrence?.unit ?? 'months'} disabled={!draft.recurrence} options={RECURRENCE_UNITS} onChange={(unit) => draft.recurrence && setDraft({ ...draft, recurrence: { ...draft.recurrence, unit: unit as typeof RECURRENCE_UNITS[number] } })} />
      </div>
      <Field label="Done by / provider"><Input value={draft.provider ?? ''} onChange={(event) => setDraft({ ...draft, provider: event.target.value || undefined })} /></Field>
      <Choice label="Day block" hint="Shows the job in the calendar on its due day." value={draft.blockId} clearable clearLabel="Not in calendar" placeholder="Not in calendar" options={DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }))} onChange={(blockId) => setDraft({ ...draft, blockId: (blockId || undefined) as DayBlockId | undefined })} />
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

export function MaintenanceView({ navigateView }: Partial<WorkspaceViewProps>) {
  return <HouseholdPage title="Maintenance" icon={Wrench} navigate={navigateView} subtitle="Recurring household jobs, what they cost, and what is due across Home." render={(props) => <MaintenanceTab {...props} />} />;
}

function MaintenanceTab({ data, persist, today, navigate }: TabProps) {
  const [draft, setDraft] = useState(() => blankTask(today));
  const [filter, setFilter] = useState<'due' | 'all' | 'paused'>('due');
  const [showTemplates, setShowTemplates] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [logDraft, setLogDraft] = useState({ date: today, cost: '', doneBy: '', note: '', receiptIds: [] as number[] });
  const alerts = homeAlerts(data, today).filter((alert) => alert.view !== 'home-maintenance');
  const states = new Map(data.tasks.map((task) => [task.id, dueState(task, today)]));
  const shown = data.tasks
    .filter((task) => filter === 'all' ? task.active : filter === 'paused' ? !task.active : task.active && (states.get(task.id) === 'overdue' || states.get(task.id) === 'due-soon' || task.nextDue.slice(0, 7) === today.slice(0, 7)))
    .sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  const open = data.tasks.find((task) => task.id === openId) ?? null;
  const overdue = data.tasks.filter((task) => states.get(task.id) === 'overdue').length;
  const available = MAINTENANCE_TEMPLATES.filter((template) => !data.tasks.some((task) => task.templateId === template.id));
  const add = () => {
    if (!draft.title.trim() || !draft.nextDue) return;
    if (persist((current) => ({ ...current, tasks: [...current.tasks, { ...draft, title: draft.title.trim() }] }))) setDraft(blankTask(today));
  };
  const addTemplates = () => {
    const tasks = MAINTENANCE_TEMPLATES.filter((template) => picked.includes(template.id)).map((template) => taskFromTemplate(template, today));
    if (tasks.length && persist((current) => ({ ...current, tasks: [...current.tasks, ...tasks] }))) { setPicked([]); setShowTemplates(false); setFilter('all'); }
  };
  const done = (taskId: string, entry = { date: today, receiptIds: [] as number[] } as { date: string; cost?: number; doneBy?: string; note?: string; receiptIds: number[] }) => persist((current) => completeTask(current, taskId, entry));

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Overdue" value={overdue} tone={overdue ? 'danger' : 'success'} icon={Wrench} />
        <Metric label="Due this month" value={data.tasks.filter((task) => task.active && task.nextDue.slice(0, 7) === today.slice(0, 7)).length} />
        <Metric label={`Spent ${today.slice(0, 4)}`} value={money(maintenanceCost(data, Number(today.slice(0, 4))))} />
        <Metric label="Across Home" value={alerts.length} detail="warranties, meters, documents, supplies…" tone={alerts.some((alert) => alert.tone === 'danger') ? 'danger' : alerts.length ? 'warning' : 'default'} />
      </MetricRow>

      {alerts.length > 0 && (
        <Panel title="Across Home" icon={AlertTriangle} bodyClassName="p-0">
          <ListRows>
            {alerts.map((alert: HomeAlert) => (
              <ListRow key={alert.id} title={alert.title} detail={alert.detail} onOpen={navigate ? () => navigate(alert.view) : undefined}
                meta={<Badge variant={alert.tone === 'danger' ? 'destructive' : alert.tone === 'warning' ? 'warning' : 'info'}>{alert.tone === 'danger' ? 'Urgent' : alert.tone === 'warning' ? 'Soon' : 'To do'}</Badge>} />
            ))}
          </ListRows>
        </Panel>
      )}

      <Toolbar>
        <PopoverEditor title="Add job">
          <TaskFields data={data} draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!draft.title.trim() || !draft.nextDue}><Plus className="size-4" aria-hidden="true" />Add job</Button>
        </PopoverEditor>
        {available.length > 0 && <Button type="button" variant="outline" aria-expanded={showTemplates} onClick={() => setShowTemplates(!showTemplates)}><Sparkles className="size-4" aria-hidden="true" />Common jobs</Button>}
        <FilterChips label="Show jobs" value={filter} onChange={setFilter} options={[{ value: 'due', label: 'Due now & this month' }, { value: 'all', label: 'All', count: data.tasks.filter((task) => task.active).length }, { value: 'paused', label: 'Done & paused', count: data.tasks.filter((task) => !task.active).length }]} />
      </Toolbar>

      {showTemplates && (
        <Panel title="Common household jobs" icon={Sparkles}>
          <div className="grid gap-2 sm:grid-cols-2">
            {available.map((template) => (
              <label key={template.id} className="flex items-start gap-2 text-sm">
                <Checkbox checked={picked.includes(template.id)} onCheckedChange={(checked) => setPicked(checked === true ? [...picked, template.id] : picked.filter((id) => id !== template.id))} />
                <span>{template.title}<span className="block text-xs text-muted-foreground">every {template.recurrence.every > 1 ? `${template.recurrence.every} ` : ''}{template.recurrence.every > 1 ? template.recurrence.unit : template.recurrence.unit.replace(/s$/, '')}{template.month ? ` · usually ${new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, template.month - 1, 1)))}` : ''}</span></span>
              </label>
            ))}
          </div>
          <div className="mt-3"><Button type="button" disabled={!picked.length} onClick={addTemplates}>Add {picked.length ? plural(picked.length, 'job') : 'jobs'}</Button></div>
        </Panel>
      )}

      <Panel title="Jobs" icon={Wrench} bodyClassName="p-0">
        {shown.length === 0 ? (
          <EmptyPanel title={data.tasks.length ? 'Nothing due' : 'No jobs yet'} description={data.tasks.length ? 'Show all jobs to see what comes later.' : 'Add a job, or pick common ones such as testing smoke alarms or servicing the boiler.'} />
        ) : (
          <ListRows>
            {shown.map((task) => {
              const state = states.get(task.id)!;
              return (
                <ListRow
                  key={task.id}
                  title={task.title}
                  onOpen={() => { setOpenId(task.id); setLogDraft({ date: today, cost: '', doneBy: task.provider ?? '', note: '', receiptIds: [] }); }}
                  muted={!task.active}
                  detail={[task.room, recurrenceLabel(task), task.active ? `due ${task.nextDue}` : 'done', task.provider].filter(Boolean).join(' · ')}
                  meta={<Badge variant={DUE_BADGE[state].variant}>{DUE_BADGE[state].label}</Badge>}
                  actions={task.active && <Button type="button" size="sm" variant="outline" onClick={() => done(task.id)}><Check className="size-4" aria-hidden="true" />Done</Button>}
                />
              );
            })}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.title ?? ''}
        subtitle={open ? [open.room, recurrenceLabel(open)].filter(Boolean).join(' · ') : undefined}
        renderEdit={(current, setCurrent) => <TaskFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === next.id ? { ...next, title: next.title.trim() || item.title } : item) }))}
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === open.id ? { ...item, active: !item.active } : item) }))}>{open.active ? 'Pause' : 'Resume'}</Button>
            <ConfirmDelete itemName={open.title} itemLabel="job" consequence="Its service history is deleted with it." onDelete={() => { persist((current) => removeTask(current, open.id)); setOpenId(null); }} />
          </>
        )}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Next due" value={open.active ? open.nextDue : undefined} placeholder="Not scheduled" emphasis />
              <Fact label="For item" value={data.items.find((item) => item.id === open.itemId)?.name} />
              <Fact label="Done by" value={open.provider} />
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
            <FieldGroup legend="Log as done" columns={2}>
              <Field label="Date"><Input type="date" value={logDraft.date} onChange={(event) => setLogDraft({ ...logDraft, date: event.target.value })} /></Field>
              <Field label="Cost"><Input inputMode="decimal" value={logDraft.cost} onChange={(event) => setLogDraft({ ...logDraft, cost: event.target.value })} /></Field>
              <Field label="Done by"><Input value={logDraft.doneBy} onChange={(event) => setLogDraft({ ...logDraft, doneBy: event.target.value })} /></Field>
              <Field label="Note"><Input value={logDraft.note} onChange={(event) => setLogDraft({ ...logDraft, note: event.target.value })} /></Field>
            </FieldGroup>
            <ReceiptPicker legend="Invoice (Paperless)" ids={logDraft.receiptIds} onChange={(receiptIds) => setLogDraft({ ...logDraft, receiptIds })} />
            <div><Button type="button" disabled={!logDraft.date} onClick={() => { if (done(open.id, { date: logDraft.date, cost: num(logDraft.cost), doneBy: logDraft.doneBy || undefined, note: logDraft.note || undefined, receiptIds: logDraft.receiptIds })) setLogDraft({ date: today, cost: '', doneBy: open.provider ?? '', note: '', receiptIds: [] }); }}>Log as done</Button></div>
            <div>
              <h4 className="mb-1 text-xs font-medium text-muted-foreground">History</h4>
              {taskHistory(data, open.id).length === 0 ? <p className="text-sm text-muted-foreground">Not done yet.</p> : (
                <ul className="divide-y divide-border text-sm">
                  {taskHistory(data, open.id).map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center gap-2 py-1.5">
                      <span className="font-mono text-xs">{entry.date}</span>
                      <span className="flex-1">{[entry.doneBy, entry.note].filter(Boolean).join(' · ')}</span>
                      {entry.receiptIds.length > 0 && <Badge variant="outline">{plural(entry.receiptIds.length, 'invoice')}</Badge>}
                      {entry.cost !== undefined && <span className="tabular-nums">{money(entry.cost)}</span>}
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

// ── Inventory ──────────────────────────────────────────────────────────────

const blankItem = (): InventoryItem => ({ id: newHouseholdId('item'), name: '', category: 'Other', quantity: 1, statutoryWarranty: true, receiptIds: [] });
const WARRANTY_BADGE = { active: { label: 'Under warranty', variant: 'success' }, ending: { label: 'Warranty ending', variant: 'warning' }, expired: { label: 'Warranty over', variant: 'outline' }, none: { label: 'No warranty', variant: 'outline' } } as const;

function ItemFields({ data, draft, setDraft }: { data: HouseholdData; draft: InventoryItem; setDraft: (next: InventoryItem) => void }) {
  return (
    <>
      <FieldGroup legend="Item" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Cordless drill" /></Field>
        <Choice label="Category" value={draft.category} options={ITEM_CATEGORIES} onChange={(category) => setDraft({ ...draft, category: category as InventoryItem['category'] })} />
        <Choice label="Room" value={draft.room} clearable clearLabel="No room" placeholder="No room" options={roomOptions(data)} onChange={(room) => setDraft({ ...draft, room: room || undefined })} />
        <Field label="Where exactly"><Input value={draft.place ?? ''} onChange={(event) => setDraft({ ...draft, place: event.target.value || undefined })} placeholder="Hallway cupboard, top shelf" /></Field>
        <Field label="Brand"><Input value={draft.brand ?? ''} onChange={(event) => setDraft({ ...draft, brand: event.target.value || undefined })} /></Field>
        <Field label="Model"><Input value={draft.model ?? ''} onChange={(event) => setDraft({ ...draft, model: event.target.value || undefined })} /></Field>
        <Field label="Serial number"><Input value={draft.serialNumber ?? ''} onChange={(event) => setDraft({ ...draft, serialNumber: event.target.value || undefined })} /></Field>
        <Field label="Quantity"><Input inputMode="numeric" value={String(draft.quantity)} onChange={(event) => setDraft({ ...draft, quantity: Math.max(1, Math.round(num(event.target.value) ?? 1)) })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Purchase & warranty" columns={2}>
        <Field label="Bought on"><Input type="date" value={draft.purchasedOn ?? ''} onChange={(event) => setDraft({ ...draft, purchasedOn: event.target.value || undefined })} /></Field>
        <Field label="Price (each)" hint="Replacement value counts towards contents insurance."><Input inputMode="decimal" value={numText(draft.price)} onChange={(event) => setDraft({ ...draft, price: num(event.target.value) })} /></Field>
        <Field label="Bought new from a shop" hint="2-year statutory warranty (Gewährleistung)."><Checkbox checked={draft.statutoryWarranty} onCheckedChange={(checked) => setDraft({ ...draft, statutoryWarranty: checked === true })} /></Field>
        <Field label="Manufacturer warranty until"><Input type="date" value={draft.warrantyUntil ?? ''} onChange={(event) => setDraft({ ...draft, warrantyUntil: event.target.value || undefined })} /></Field>
        <Field label="Manual URL" className="sm:col-span-2"><Input value={draft.manualUrl ?? ''} onChange={(event) => setDraft({ ...draft, manualUrl: event.target.value || undefined })} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
      </FieldGroup>
    </>
  );
}

export const InventoryView = () => <HouseholdPage title="Inventory" icon={PackageSearch} subtitle="What you own, where it is, warranties, receipts, and what it is worth for your contents insurance." render={(props) => <InventoryTab {...props} />} />;

const PlacesCanvas = lazy(() => import('../chora/PlacesCanvas'));
function InventoryTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankItem);
  const [query, setQuery] = useState('');
  const [room, setRoom] = useState('');
  const [filter, setFilter] = useState<'all' | 'warranty' | 'disposed'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const check = insuranceCheck(data);
  const shown = (filter === 'disposed' ? data.items.filter((item) => item.disposedOn) : query.trim() ? searchItems(data, query) : activeItems(data))
    .filter((item) => !room || item.room === room)
    .filter((item) => filter !== 'warranty' || ['active', 'ending'].includes(warrantyStatus(item, today).state))
    .sort((a, b) => a.name.localeCompare(b.name));
  const open = data.items.find((item) => item.id === openId) ?? null;
  const ending = activeItems(data).filter((item) => warrantyStatus(item, today).state === 'ending').length;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, items: [...current.items, { ...draft, name: draft.name.trim() }] }))) setDraft(blankItem());
  };

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Items" value={activeItems(data).length} icon={PackageSearch} />
        <Metric label="Replacement value" value={money(check.value)} detail={check.unpriced ? `${check.unpriced} without a price` : undefined} />
        <Metric label="Contents insurance" value={check.ratio !== undefined ? `${check.ratio}% of sum` : '—'} tone={check.underinsured ? 'danger' : 'default'} detail={check.insured !== undefined ? (check.underinsured ? `underinsured: sum ${money(check.insured)}` : `sum ${money(check.insured)}`) : 'set the insured sum on Housing'} />
        <Metric label="Warranties ending" value={ending} tone={ending ? 'warning' : 'default'} detail="within 60 days" />
      </MetricRow>

      <Toolbar>
        <PopoverEditor title="Add item">
          <ItemFields data={data} draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add item</Button>
        </PopoverEditor>
        <SearchInput value={query} onChange={setQuery} placeholder="Where is…? name, place, brand, serial" label="Search inventory" />
        <div className="w-40"><Choice label="Room" layout="inspector" value={room} clearable clearLabel="All rooms" placeholder="All rooms" options={roomOptions(data)} onChange={setRoom} /></div>
        <FilterChips label="Show items" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'warranty', label: 'Under warranty' }, { value: 'disposed', label: 'Gone', count: data.items.filter((item) => item.disposedOn).length }]} />
      </Toolbar>

      <Panel title="Items" icon={PackageSearch} bodyClassName="p-0">
        <ViewSwitch label="Items" list={<>
        {shown.length === 0 ? <EmptyPanel title={data.items.length ? 'Nothing matches' : 'No items yet'} description={data.items.length ? 'Try another search, room or filter.' : 'Start with valuables, appliances and anything with a warranty or a receipt.'} /> : (
          <ListRows>
            {shown.map((item) => {
              const warranty = warrantyStatus(item, today);
              return (
                <ListRow
                  key={item.id}
                  title={item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name}
                  current={item.id === chosen}
                  onOpen={() => { setChosen(item.id); setOpenId(item.id); }}
                  muted={!!item.disposedOn}
                  detail={[item.room, item.place, [item.brand, item.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || item.category}
                  meta={<>{warranty.state !== 'none' && warranty.state !== 'expired' && <Badge variant={WARRANTY_BADGE[warranty.state].variant}>{WARRANTY_BADGE[warranty.state].label}</Badge>}{item.receiptIds.length > 0 && <Badge variant="outline">Receipt</Badge>}<span className="w-24 text-right tabular-nums">{item.price !== undefined ? money(item.price * item.quantity) : ''}</span></>}
                />
              );
            })}
          </ListRows>
        )}
        </>} canvas={() => <PlacesCanvas things={data.items.map((item) => ({ id: item.id, name: item.name, path: [item.room, item.place] }))}
          shown={shown.map((item) => item.id)} selected={chosen} onSelect={setChosen} onOpen={setOpenId} />} />
      </Panel>

      {check.byRoom.length > 0 && (
        <Panel title="Value by room" icon={Home}>
          <ul className="flex flex-col gap-2 text-sm">
            {check.byRoom.map((row) => (
              <li key={row.room} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3">
                <span>{row.room} <span className="text-xs text-muted-foreground">({row.count})</span></span>
                <Progress value={check.value ? (row.value / check.value) * 100 : 0} aria-label={`${row.room}: ${money(row.value)}`} className="h-2" />
                <span className="text-right tabular-nums">{money(row.value)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.room, open.place].filter(Boolean).join(' · ') : undefined}
        renderEdit={(current, setCurrent) => <ItemFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, items: current.items.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, items: current.items.map((item) => item.id === open.id ? { ...item, disposedOn: item.disposedOn ? undefined : today } : item) }))}>{open.disposedOn ? 'Still have it' : 'Sold or thrown away'}</Button>
            <ConfirmDelete itemName={open.name} itemLabel="item" consequence="Maintenance jobs linked to it stay but lose the link." onDelete={() => { persist((current) => removeItem(current, open.id)); setOpenId(null); }} />
          </>
        )}
      >
        {open && (() => {
          const warranty = warrantyStatus(open, today);
          return (
            <div className="flex flex-col gap-4">
              <FactGrid>
                <Fact label="Category" value={open.category} />
                <Fact label="Brand / model" value={[open.brand, open.model].filter(Boolean).join(' ')} />
                <Fact label="Serial number" value={open.serialNumber} />
                <Fact label="Bought" value={[open.purchasedOn, open.price !== undefined ? money(open.price) : ''].filter(Boolean).join(' · ')} />
                <Fact label="Warranty" value={warranty.until ? `${warranty.kind === 'statutory' ? 'Statutory' : 'Manufacturer'} until ${warranty.until}` : undefined} placeholder="None recorded" emphasis={warranty.state === 'ending'} />
                <Fact label="Manual" value={open.manualUrl ? <LinkOut url={open.manualUrl} label="Open manual" /> : undefined} />
                <Fact label="Gone since" value={open.disposedOn} />
                <Fact label="Notes" value={open.notes} wide />
              </FactGrid>
              <ReceiptPicker ids={open.receiptIds} onChange={(receiptIds) => persist((current) => ({ ...current, items: current.items.map((item) => item.id === open.id ? { ...item, receiptIds } : item) }))} />
            </div>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

// ── Meters & utilities ─────────────────────────────────────────────────────

const blankMeter = (): Meter => ({ id: newHouseholdId('meter'), name: '', kind: 'Electricity', unit: 'kWh', active: true });
const METER_UNITS: Record<string, string> = { Electricity: 'kWh', Gas: 'm³', Water: 'm³', Heating: 'kWh', Other: '' };

function MeterFields({ draft, setDraft, contracts }: { draft: Meter; setDraft: (next: Meter) => void; contracts: Array<{ id: string; name: string }> }) {
  return (
    <>
      <FieldGroup legend="Meter" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Strom Wohnung" /></Field>
        <Choice label="Kind" value={draft.kind} options={METER_KINDS} onChange={(kind) => setDraft({ ...draft, kind: kind as Meter['kind'], unit: METER_UNITS[kind] || draft.unit })} />
        <Field label="Unit"><Input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} /></Field>
        <Field label="Meter number"><Input value={draft.number ?? ''} onChange={(event) => setDraft({ ...draft, number: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Tariff" columns={2}>
        <Field label="Price per unit" hint="Gross, e.g. 0.32 per kWh."><Input inputMode="decimal" value={numText(draft.unitPrice)} onChange={(event) => setDraft({ ...draft, unitPrice: num(event.target.value) })} /></Field>
        <Field label="Base price per month"><Input inputMode="decimal" value={numText(draft.basePrice)} onChange={(event) => setDraft({ ...draft, basePrice: num(event.target.value) })} /></Field>
        <Field label="Monthly advance (Abschlag)"><Input inputMode="decimal" value={numText(draft.monthlyAdvance)} onChange={(event) => setDraft({ ...draft, monthlyAdvance: num(event.target.value) })} /></Field>
        <Field label="Billing year starts"><Input type="date" value={draft.billingStart ?? ''} onChange={(event) => setDraft({ ...draft, billingStart: event.target.value || undefined })} /></Field>
        {contracts.length > 0 && <Choice label="Contract (Money)" value={draft.contractId} clearable clearLabel="None" placeholder="None" options={contracts.map((contract) => ({ value: contract.id, label: contract.name }))} onChange={(contractId) => setDraft({ ...draft, contractId: contractId || undefined })} />}
      </FieldGroup>
    </>
  );
}

function UsageBars({ months, unit, label }: { months: Array<{ month: string; usage: number }>; unit: string; label: string }) {
  if (months.length < 2) return null;
  const width = 480;
  const height = 120;
  const peak = Math.max(...months.map((month) => month.usage), 1);
  const slot = width / months.length;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label} per month: ${months.map((month) => `${month.month} ${Math.round(month.usage)} ${unit}`).join(', ')}`} className="h-auto w-full">
      {months.map((month, index) => {
        const barHeight = Math.max(1.5, (month.usage / peak) * (height - 22));
        const current = index === months.length - 1;
        return (
          <g key={month.month}>
            <rect x={slot * index + slot * 0.2} y={height - 18 - barHeight} width={slot * 0.6} height={barHeight} rx={2} className={current ? 'fill-primary' : 'fill-muted-foreground/50'}><title>{`${month.month}: ${Math.round(month.usage * 10) / 10} ${unit}`}</title></rect>
            <text x={slot * index + slot / 2} y={height - 5} textAnchor="middle" className="fill-muted-foreground text-xxs">{month.month.slice(5)}</text>
          </g>
        );
      })}
    </svg>
  );
}

export const MetersView = () => <HouseholdPage title="Meters & utilities" icon={Gauge} subtitle="Meter readings, consumption per month, and whether your advances cover the year." render={(props) => <MetersTab {...props} />} />;

function MetersTab({ data, persist, today }: TabProps) {
  const finance = useFinance();
  const contracts = finance.status === 'open' ? finance.data.recurring.map((item) => ({ id: item.id, name: item.name })) : [];
  const [draft, setDraft] = useState(blankMeter);
  const [readingDrafts, setReadingDrafts] = useState<Record<string, { date: string; value: string }>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data.meters.find((meter) => meter.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, meters: [...current.meters, { ...draft, name: draft.name.trim() }] }))) setDraft(blankMeter());
  };
  const addReading = (meter: Meter) => {
    const entry = readingDrafts[meter.id] ?? { date: today, value: '' };
    const value = num(entry.value);
    if (value === undefined || !entry.date) return;
    if (persist((current) => ({ ...current, readings: [...current.readings, { id: newHouseholdId('read'), meterId: meter.id, date: entry.date, value }] }))) setReadingDrafts({ ...readingDrafts, [meter.id]: { date: today, value: '' } });
  };

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add meter">
          <MeterFields draft={draft} setDraft={setDraft} contracts={contracts} />
          <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add meter</Button>
        </PopoverEditor>
      </Toolbar>
      {data.meters.length === 0 ? <EmptyPanel icon={Gauge} size="page" title="No meters yet" description="Add electricity, gas and water meters, then read them monthly — the Maintenance tab has a reminder for it." /> : (
        <CardGrid>
          {data.meters.map((meter) => {
            const readings = meterReadings(data, meter.id);
            const latest = readings.at(-1);
            const projection = billProjection(data, meter, today);
            const entry = readingDrafts[meter.id] ?? { date: today, value: '' };
            return (
              <RecordCard
                key={meter.id}
                title={meter.name}
                onOpen={() => setOpenId(meter.id)}
                badges={<>{projection?.difference !== undefined && <Badge variant={projection.difference >= 0 ? 'success' : 'warning'}>{projection.difference >= 0 ? `Refund ~${money(projection.difference)}` : `Back-payment ~${money(-projection.difference)}`}</Badge>}{readingProblems(readings).length > 0 && <Badge variant="destructive">Check readings</Badge>}</>}
                detail={
                  <>
                    <p>{latest ? `${latest.value} ${meter.unit} on ${latest.date}` : 'No readings yet'}</p>
                    {projection && <p>This billing year: ~{Math.round(projection.projectedUsage)} {meter.unit}{projection.projectedCost !== undefined ? ` · ~${money(projection.projectedCost)}` : ''}{projection.sameTimeLastYear !== undefined ? ` · ${projection.sameTimeLastYear > 0 ? `${Math.round(((projection.usedSoFar - projection.sameTimeLastYear) / projection.sameTimeLastYear) * 100)}% vs last year` : ''}` : ''}</p>}
                    <div className="mt-2 flex gap-1.5">
                      <Input type="date" value={entry.date} onChange={(event) => setReadingDrafts({ ...readingDrafts, [meter.id]: { ...entry, date: event.target.value } })} className="h-8 w-36" aria-label={`Reading date for ${meter.name}`} />
                      <Input inputMode="decimal" value={entry.value} onChange={(event) => setReadingDrafts({ ...readingDrafts, [meter.id]: { ...entry, value: event.target.value } })} onKeyDown={(event) => event.key === 'Enter' && addReading(meter)} placeholder={`Reading (${meter.unit})`} className="h-8 flex-1" aria-label={`New reading for ${meter.name}`} />
                      <Button type="button" size="sm" variant="outline" disabled={num(entry.value) === undefined} onClick={() => addReading(meter)}>Add</Button>
                    </div>
                  </>
                }
                footer={`${plural(readings.length, 'reading')}${meter.number ? ` · no. ${meter.number}` : ''}`}
              />
            );
          })}
        </CardGrid>
      )}

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.kind, open.number && `no. ${open.number}`].filter(Boolean).join(' · ') : undefined}
        renderEdit={(current, setCurrent) => <MeterFields draft={current} setDraft={setCurrent} contracts={contracts} />}
        onSave={(next) => persist((current) => ({ ...current, meters: current.meters.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={open && <ConfirmDelete itemName={open.name} itemLabel="meter" consequence="All its readings are deleted with it." onDelete={() => { persist((current) => removeMeter(current, open.id)); setOpenId(null); }} />}
      >
        {open && (() => {
          const readings = meterReadings(data, open.id);
          const projection = billProjection(data, open, today);
          const problems = new Set(readingProblems(readings).map((reading) => reading.id));
          return (
            <div className="flex flex-col gap-4">
              <FactGrid>
                <Fact label="Billing year" value={projection ? `${projection.periodStart} → ${projection.periodEnd}` : open.billingStart} />
                <Fact label="Used so far" value={projection ? `${Math.round(projection.usedSoFar)} ${open.unit} in ${projection.coveredDays} days` : undefined} placeholder="Needs two readings" />
                <Fact label="Projected year" value={projection ? `${Math.round(projection.projectedUsage)} ${open.unit}${projection.projectedCost !== undefined ? ` · ${money(projection.projectedCost)}` : ''}` : undefined} emphasis />
                <Fact label="Advances" value={projection?.advances !== undefined ? `${money(projection.advances)} a year` : open.monthlyAdvance !== undefined ? `${money(open.monthlyAdvance)} a month` : undefined} />
                <Fact label="Expected result" value={projection?.difference !== undefined ? (projection.difference >= 0 ? `Refund of about ${money(projection.difference)}` : `Back-payment of about ${money(-projection.difference)}`) : undefined} placeholder="Needs price and advance" emphasis={projection?.difference !== undefined && projection.difference < 0} />
                <Fact label="Contract" value={contracts.find((contract) => contract.id === open.contractId)?.name} />
              </FactGrid>
              <UsageBars months={monthlyUsage(readings, 12, today)} unit={open.unit} label={open.name} />
              <table className="w-full text-sm">
                <caption className="sr-only">Readings of {open.name}</caption>
                <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Date</th><th scope="col" className="py-1 text-right font-medium">Reading</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody className="divide-y divide-border">
                  {[...readings].reverse().map((reading) => (
                    <tr key={reading.id} className={cn(problems.has(reading.id) && 'text-destructive')}>
                      <td className="py-1.5 font-mono text-xs">{reading.date}</td>
                      <td className="py-1.5 text-right tabular-nums">{reading.value} {open.unit}{problems.has(reading.id) ? ' (lower than before — typo or new meter?)' : ''}</td>
                      <td className="py-1.5 text-right"><ConfirmDelete itemName={`reading of ${reading.date}`} itemLabel="reading" onDelete={() => persist((current) => ({ ...current, readings: current.readings.filter((item) => item.id !== reading.id) }))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

// ── Housing ────────────────────────────────────────────────────────────────

function HousingFields({ draft, setDraft }: { draft: Housing; setDraft: (next: Housing) => void }) {
  const set = (patch: Partial<Housing>) => setDraft({ ...draft, ...patch });
  return (
    <>
      <FieldGroup legend="Home" columns={2}>
        <Field label="Address" className="sm:col-span-2"><Input value={draft.address ?? ''} onChange={(event) => set({ address: event.target.value || undefined })} /></Field>
        <Field label="Contents insurance sum (Hausrat)" hint="Compared with your inventory value."><Input inputMode="decimal" value={numText(draft.contentsInsuredSum)} onChange={(event) => set({ contentsInsuredSum: num(event.target.value) })} /></Field>
      </FieldGroup>
      {draft.mode === 'rent' ? (
        <FieldGroup legend="Lease" columns={2}>
          <Field label="Landlord"><Input value={draft.landlord ?? ''} onChange={(event) => set({ landlord: event.target.value || undefined })} /></Field>
          <Field label="Landlord contact"><Input value={draft.landlordContact ?? ''} onChange={(event) => set({ landlordContact: event.target.value || undefined })} /></Field>
          <Field label="Lease start"><Input type="date" value={draft.leaseStart ?? ''} onChange={(event) => set({ leaseStart: event.target.value || undefined })} /></Field>
          <Field label="Cold rent at start"><Input inputMode="decimal" value={numText(draft.coldRent)} onChange={(event) => set({ coldRent: num(event.target.value) })} /></Field>
          <Field label="Service charge advance / month"><Input inputMode="decimal" value={numText(draft.serviceChargeAdvance)} onChange={(event) => set({ serviceChargeAdvance: num(event.target.value) })} /></Field>
          <Field label="Heating advance / month"><Input inputMode="decimal" value={numText(draft.heatingAdvance)} onChange={(event) => set({ heatingAdvance: num(event.target.value) })} /></Field>
          <Field label="Deposit"><Input inputMode="decimal" value={numText(draft.deposit)} onChange={(event) => set({ deposit: num(event.target.value) })} /></Field>
          <Field label="Deposit held at"><Input value={draft.depositHeldAt ?? ''} onChange={(event) => set({ depositHeldAt: event.target.value || undefined })} placeholder="Mietkautionskonto, bank…" /></Field>
          <Field label="Your notice period (months)"><Input inputMode="numeric" value={String(draft.noticeMonths)} onChange={(event) => set({ noticeMonths: Math.max(0, Math.round(num(event.target.value) ?? 3)) })} /></Field>
          <Field label="Lower rent cap applies" hint="Your city has the 15% Kappungsgrenze."><Checkbox checked={draft.tightMarket} onCheckedChange={(checked) => set({ tightMarket: checked === true })} /></Field>
        </FieldGroup>
      ) : (
        <FieldGroup legend="Ownership costs" columns={2}>
          <Field label="Property tax / year (Grundsteuer)"><Input inputMode="decimal" value={numText(draft.propertyTaxYearly)} onChange={(event) => set({ propertyTaxYearly: num(event.target.value) })} /></Field>
          <Field label="Owners' association fee / month (Hausgeld)"><Input inputMode="decimal" value={numText(draft.hoaMonthly)} onChange={(event) => set({ hoaMonthly: num(event.target.value) })} /></Field>
          <Field label="Own repair reserve / month"><Input inputMode="decimal" value={numText(draft.reserveMonthly)} onChange={(event) => set({ reserveMonthly: num(event.target.value) })} /></Field>
        </FieldGroup>
      )}
      <Field label="Notes"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => set({ notes: event.target.value || undefined })} /></Field>
    </>
  );
}

const parseLines = (value: string) => value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
  const match = /^(.*?)[:;\t]\s*(-?[\d.,]+)\s*€?$/.exec(line);
  if (!match) return undefined;
  const amount = num(match[2].includes(',') ? match[2].replace(/\./g, '') : match[2]);
  return amount === undefined ? undefined : { label: match[1].trim(), amount };
}).filter((line): line is { label: string; amount: number } => !!line);

const blankStatement = (today: string): ServiceChargeStatement => ({ id: newHouseholdId('stmt'), periodStart: `${Number(today.slice(0, 4)) - 1}-01-01`, periodEnd: `${Number(today.slice(0, 4)) - 1}-12-31`, receivedOn: today, totalCosts: 0, advancesPaid: 0, status: 'Received', lines: [], receiptIds: [] });

function StatementFields({ draft, setDraft }: { draft: ServiceChargeStatement; setDraft: (next: ServiceChargeStatement) => void }) {
  const [linesText, setLinesText] = useState(() => draft.lines.map((line) => `${line.label}: ${line.amount}`).join('\n'));
  return (
    <FieldGroup legend="Service-charge statement (Nebenkostenabrechnung)" columns={2}>
      <Field label="Period from"><Input type="date" value={draft.periodStart} onChange={(event) => setDraft({ ...draft, periodStart: event.target.value })} /></Field>
      <Field label="Period to"><Input type="date" value={draft.periodEnd} onChange={(event) => setDraft({ ...draft, periodEnd: event.target.value })} /></Field>
      <Field label="Received on"><Input type="date" value={draft.receivedOn} onChange={(event) => setDraft({ ...draft, receivedOn: event.target.value })} /></Field>
      <Choice label="Status" value={draft.status} options={STATEMENT_STATUSES} onChange={(status) => setDraft({ ...draft, status: status as ServiceChargeStatement['status'] })} />
      <Field label="Your total costs"><Input inputMode="decimal" value={numText(draft.totalCosts || undefined)} onChange={(event) => setDraft({ ...draft, totalCosts: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Advances paid"><Input inputMode="decimal" value={numText(draft.advancesPaid || undefined)} onChange={(event) => setDraft({ ...draft, advancesPaid: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Cost lines" hint="One per line, e.g. “Heizung: 912,40”. Compared with last year." className="sm:col-span-2">
        <Textarea rows={5} value={linesText} onChange={(event) => { setLinesText(event.target.value); setDraft({ ...draft, lines: parseLines(event.target.value) }); }} placeholder={'Heizung: 912,40\nWasser: 310,00\nMüll: 120,00'} />
      </Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

export const HousingView = () => <HouseholdPage title="Housing" icon={KeyRound} subtitle="Rent or ownership costs, rent increases, and service-charge statements with their deadlines." render={(props) => <HousingTab {...props} />} />;

function HousingTab({ data, persist, today }: TabProps) {
  const housing = data.housing;
  const [editing, setEditing] = useState<Housing | null>(null);
  const [increase, setIncrease] = useState({ date: today, coldRent: '', note: '' });
  const [statementDraft, setStatementDraft] = useState(() => blankStatement(today));
  const [openId, setOpenId] = useState<string | null>(null);
  const setHousing = (patch: Partial<Housing>) => persist((current) => ({ ...current, housing: { ...current.housing, ...patch } }));
  const check = rentCheck(housing, today);
  const rent = currentColdRent(housing, today);
  const open = housing.statements.find((statement) => statement.id === openId) ?? null;
  const saveStatement = (next: ServiceChargeStatement) => persist((current) => ({ ...current, housing: { ...current.housing, statements: current.housing.statements.some((item) => item.id === next.id) ? current.housing.statements.map((item) => item.id === next.id ? next : item) : [...current.housing.statements, next] } }));

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <FilterChips label="Housing type" value={housing.mode} onChange={(mode) => setHousing({ mode })} options={[{ value: 'rent', label: 'I rent' }, { value: 'own', label: 'I own' }]} />
        <Button type="button" variant="outline" onClick={() => setEditing(housing)}>Edit details</Button>
      </Toolbar>

      <MetricRow>
        <Metric label={housing.mode === 'rent' ? 'Warm rent / month' : 'Ownership costs / month'} value={money(monthlyHousingCost(housing, today))} icon={KeyRound} detail={housing.mode === 'rent' && rent !== undefined ? `cold ${money(rent)}` : undefined} />
        {housing.mode === 'rent' ? (
          <>
            <Metric label="Next increase possible from" value={check.earliestNextIncrease ?? '—'} detail="comparative-rent increase (§558 BGB)" />
            <Metric label="Rise over 3 years" value={check.threeYearIncrease !== undefined ? `${check.threeYearIncrease}%` : '—'} tone={check.overCap ? 'danger' : 'default'} detail={check.overCap ? `above the ${check.cap}% cap — check it` : `cap ${check.cap}%`} />
            <Metric label="If you give notice today" value={check.moveOutIfNoticeToday} detail={`${housing.noticeMonths}-month notice`} />
          </>
        ) : (
          <Metric label="Contents insurance sum" value={money(housing.contentsInsuredSum)} />
        )}
      </MetricRow>

      <Panel title="Details" icon={Home}>
        <FactGrid>
          <Fact label="Address" value={housing.address} wide />
          {housing.mode === 'rent' ? (
            <>
              <Fact label="Landlord" value={[housing.landlord, housing.landlordContact].filter(Boolean).join(' · ')} />
              <Fact label="Lease start" value={housing.leaseStart} />
              <Fact label="Advances" value={`service ${money(housing.serviceChargeAdvance)} · heating ${money(housing.heatingAdvance)}`} />
              <Fact label="Deposit" value={housing.deposit !== undefined ? `${money(housing.deposit)}${housing.depositHeldAt ? ` · ${housing.depositHeldAt}` : ''}` : undefined} />
            </>
          ) : (
            <>
              <Fact label="Property tax" value={housing.propertyTaxYearly !== undefined ? `${money(housing.propertyTaxYearly)} / year` : undefined} />
              <Fact label="Hausgeld" value={housing.hoaMonthly !== undefined ? `${money(housing.hoaMonthly)} / month` : undefined} />
              <Fact label="Repair reserve" value={housing.reserveMonthly !== undefined ? `${money(housing.reserveMonthly)} / month` : undefined} />
            </>
          )}
          <Fact label="Contents insurance" value={money(housing.contentsInsuredSum)} />
          <Fact label="Notes" value={housing.notes} wide />
        </FactGrid>
        {housing.mode === 'rent' && <p className="mt-3 text-xs text-muted-foreground">Hints follow the usual BGB rules for open-ended leases (§558 comparative-rent increases, §573c notice). Index and graduated rents work differently; check before you act.</p>}
      </Panel>

      {housing.mode === 'rent' && (
        <>
          <Panel
            title="Rent changes"
            icon={KeyRound}
            bodyClassName="p-0"
            actions={
              <PopoverEditor title="Add rent change">
                <Field label="Effective from"><Input type="date" value={increase.date} onChange={(event) => setIncrease({ ...increase, date: event.target.value })} /></Field>
                <Field label="New cold rent"><Input inputMode="decimal" value={increase.coldRent} onChange={(event) => setIncrease({ ...increase, coldRent: event.target.value })} /></Field>
                <Field label="Note"><Input value={increase.note} onChange={(event) => setIncrease({ ...increase, note: event.target.value })} placeholder="Mietspiegel, modernisation…" /></Field>
                <Button onClick={() => { const coldRent = num(increase.coldRent); if (coldRent !== undefined && setHousing({ increases: [...housing.increases, { id: newHouseholdId('rent'), date: increase.date, coldRent, note: increase.note || undefined }].sort((a, b) => a.date.localeCompare(b.date)) })) setIncrease({ date: today, coldRent: '', note: '' }); }} disabled={num(increase.coldRent) === undefined}><Plus className="size-4" aria-hidden="true" />Add</Button>
              </PopoverEditor>
            }
          >
            {housing.increases.length === 0 ? <EmptyPanel title="No rent changes" /> : (
              <ListRows>
                {[...housing.increases].reverse().map((item) => (
                  <ListRow key={item.id} title={`${money(item.coldRent)} cold from ${item.date}`} detail={item.note} actions={<ConfirmDelete itemName={`rent change of ${item.date}`} itemLabel="rent change" onDelete={() => setHousing({ increases: housing.increases.filter((entry) => entry.id !== item.id) })} />} />
                ))}
              </ListRows>
            )}
          </Panel>

          <Panel
            title="Service-charge statements"
            icon={ListChecks}
            bodyClassName="p-0"
            actions={
              <PopoverEditor title="Add statement">
                <StatementFields draft={statementDraft} setDraft={setStatementDraft} />
                <Button onClick={() => { if (saveStatement(statementDraft)) setStatementDraft(blankStatement(today)); }}><Plus className="size-4" aria-hidden="true" />Add statement</Button>
              </PopoverEditor>
            }
          >
            <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">The landlord must deliver the statement within 12 months after the period ends, or can no longer claim a back-payment; you have 12 months after receiving it to object (§556 (3) BGB).</p>
            {housing.statements.length === 0 ? <EmptyPanel title="No statements yet" /> : (
              <ListRows>
                {[...housing.statements].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd)).map((statement) => {
                  const result = statementCheck(housing, statement, today);
                  return (
                    <ListRow
                      key={statement.id}
                      title={`${statement.periodStart.slice(0, 4)}${statement.periodStart.slice(0, 4) !== statement.periodEnd.slice(0, 4) ? `/${statement.periodEnd.slice(2, 4)}` : ''} · ${result.balance >= 0 ? `refund ${money(result.balance)}` : `back-payment ${money(-result.balance)}`}`}
                      onOpen={() => setOpenId(statement.id)}
                      detail={`received ${statement.receivedOn}${result.objectionOpen ? ` · object by ${result.objectionBy}` : ''}`}
                      meta={<>{result.late && result.balance < 0 && <Badge variant="success">Arrived late: back-payment not owed</Badge>}<Badge variant={statement.status === 'Received' ? 'warning' : statement.status === 'Objected' ? 'info' : 'outline'}>{statement.status}</Badge></>}
                    />
                  );
                })}
              </ListRows>
            )}
          </Panel>
        </>
      )}

      <RecordSheet
        record={editing}
        onClose={() => setEditing(null)}
        title={housing.mode === 'rent' ? 'Lease details' : 'Home details'}
        renderEdit={(current, setCurrent) => <HousingFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => { const saved = persist((current) => ({ ...current, housing: next })); if (saved) setEditing(null); return saved; }}
      >
        <p className="text-sm text-muted-foreground">Choose Edit to change the details.</p>
      </RecordSheet>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? `Statement ${open.periodStart} → ${open.periodEnd}` : ''}
        renderEdit={(current, setCurrent) => <StatementFields draft={current} setDraft={setCurrent} />}
        onSave={saveStatement}
        contentClassName="sm:max-w-2xl"
        actions={open && <ConfirmDelete itemName={`statement ${open.periodStart.slice(0, 4)}`} itemLabel="statement" onDelete={() => { setHousing({ statements: housing.statements.filter((item) => item.id !== open.id) }); setOpenId(null); }} />}
      >
        {open && (() => {
          const result = statementCheck(housing, open, today);
          return (
            <div className="flex flex-col gap-4">
              <FactGrid>
                <Fact label="Costs / advances" value={`${money(open.totalCosts)} / ${money(open.advancesPaid)}`} />
                <Fact label="Result" value={result.balance >= 0 ? `Refund ${money(result.balance)}` : `Back-payment ${money(-result.balance)}`} emphasis />
                <Fact label="Delivered in time" value={result.late ? 'No — more than 12 months after the period: a back-payment cannot be demanded' : 'Yes'} emphasis={result.late} />
                <Fact label="Object by" value={result.objectionBy} emphasis={result.objectionOpen} />
                <Fact label="Notes" value={open.notes} wide />
              </FactGrid>
              {result.changes.length > 0 && (
                <table className="w-full text-sm">
                  <caption className="sr-only">Cost lines compared with the previous statement</caption>
                  <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Cost</th><th scope="col" className="py-1 text-right font-medium">This period</th><th scope="col" className="py-1 text-right font-medium">Previous</th><th scope="col" className="py-1 text-right font-medium">Change</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {result.changes.map((line) => (
                      <tr key={line.label}>
                        <td className="py-1.5">{line.label}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(line.amount)}</td>
                        <td className="py-1.5 text-right tabular-nums text-muted-foreground">{line.previous !== undefined ? money(line.previous) : '—'}</td>
                        <td className={cn('py-1.5 text-right tabular-nums', (line.change ?? 0) >= 10 && 'font-medium text-warning')}>{line.change !== undefined ? `${line.change > 0 ? '+' : ''}${line.change}%` : 'new'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <ReceiptPicker legend="Statement document (Paperless)" ids={open.receiptIds} onChange={(receiptIds) => saveStatement({ ...open, receiptIds })} />
            </div>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

// ── Documents & IDs ────────────────────────────────────────────────────────

const RENEWAL_BADGE: Record<RenewalState, { label: string; variant: 'destructive' | 'warning' | 'success' | 'outline' }> = {
  expired: { label: 'Expired', variant: 'destructive' }, 'renew-now': { label: 'Renew now', variant: 'warning' }, ok: { label: 'Valid', variant: 'success' }, 'no-expiry': { label: 'No expiry', variant: 'outline' },
};
const blankDocument = (): PersonalDocument => ({ id: newHouseholdId('doc'), kind: 'ID card', holder: '', renewalLeadDays: RENEWAL_LEAD_DAYS['ID card'], receiptIds: [] });

function DocumentFields({ draft, setDraft }: { draft: PersonalDocument; setDraft: (next: PersonalDocument) => void }) {
  return (
    <FieldGroup legend="Document" columns={2}>
      <Choice label="Kind" value={draft.kind} options={DOCUMENT_KINDS} onChange={(kind) => setDraft({ ...draft, kind: kind as PersonalDocument['kind'], renewalLeadDays: RENEWAL_LEAD_DAYS[kind as PersonalDocument['kind']] })} />
      <Field label="Holder"><Input value={draft.holder} onChange={(event) => setDraft({ ...draft, holder: event.target.value })} placeholder="Name" /></Field>
      <Field label="Number, last characters only" hint="This is a reminder list, not a document vault."><Input value={draft.reference ?? ''} maxLength={6} onChange={(event) => setDraft({ ...draft, reference: event.target.value || undefined })} placeholder="…4F2" /></Field>
      <Field label="Issued by"><Input value={draft.issuer ?? ''} onChange={(event) => setDraft({ ...draft, issuer: event.target.value || undefined })} placeholder="Bürgeramt, Ausländerbehörde…" /></Field>
      <Field label="Issued on"><Input type="date" value={draft.issuedOn ?? ''} onChange={(event) => setDraft({ ...draft, issuedOn: event.target.value || undefined })} /></Field>
      <Field label="Expires on"><Input type="date" value={draft.expiresOn ?? ''} onChange={(event) => setDraft({ ...draft, expiresOn: event.target.value || undefined })} /></Field>
      <Field label="Remind days ahead" hint="Passports and residence permits can take weeks."><Input inputMode="numeric" value={String(draft.renewalLeadDays)} onChange={(event) => setDraft({ ...draft, renewalLeadDays: Math.max(0, Math.round(num(event.target.value) ?? 60)) })} /></Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

export const DocumentsView = () => <HouseholdPage title="Documents & IDs" icon={IdCard} subtitle="ID cards, passports, licences, permits and passes, with renewal reminders before they expire." render={(props) => <DocumentsTab {...props} />} />;

function DocumentsTab({ data, persist, today }: TabProps) {
  const [draft, setDraft] = useState(blankDocument);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data.documents.find((document) => document.id === openId) ?? null;
  const sorted = [...data.documents].sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999'));
  const add = () => {
    if (!draft.holder.trim()) return;
    if (persist((current) => ({ ...current, documents: [...current.documents, { ...draft, holder: draft.holder.trim() }] }))) setDraft(blankDocument());
  };
  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add document">
          <DocumentFields draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!draft.holder.trim()}><Plus className="size-4" aria-hidden="true" />Add document</Button>
        </PopoverEditor>
      </Toolbar>
      <Panel title="Documents" icon={IdCard} bodyClassName="p-0">
        {sorted.length === 0 ? <EmptyPanel title="No documents yet" description="Add ID cards, passports and licences for everyone in the household, with their expiry dates." /> : (
          <ListRows>
            {sorted.map((document) => {
              const state = renewalState(document, today);
              return <ListRow key={document.id} title={`${document.kind} · ${document.holder}`} onOpen={() => setOpenId(document.id)} detail={[document.expiresOn ? `expires ${document.expiresOn}` : 'no expiry', document.reference, document.issuer].filter(Boolean).join(' · ')} meta={<Badge variant={RENEWAL_BADGE[state].variant}>{RENEWAL_BADGE[state].label}</Badge>} />;
            })}
          </ListRows>
        )}
      </Panel>
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? `${open.kind} · ${open.holder}` : ''}
        renderEdit={(current, setCurrent) => <DocumentFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, documents: current.documents.map((item) => item.id === next.id ? { ...next, holder: next.holder.trim() || item.holder } : item) }))}
        actions={open && <ConfirmDelete itemName={`${open.kind} of ${open.holder}`} itemLabel="document" onDelete={() => { persist((current) => ({ ...current, documents: current.documents.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <FactGrid>
              <Fact label="Expires" value={open.expiresOn} emphasis={renewalState(open, today) !== 'ok'} />
              <Fact label="Reminder" value={`${open.renewalLeadDays} days ahead`} />
              <Fact label="Issued" value={[open.issuedOn, open.issuer].filter(Boolean).join(' · ')} />
              <Fact label="Number (end)" value={open.reference} />
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
            <ReceiptPicker legend="Scan or appointment letter (Paperless)" ids={open.receiptIds} onChange={(receiptIds) => persist((current) => ({ ...current, documents: current.documents.map((item) => item.id === open.id ? { ...item, receiptIds } : item) }))} />
          </div>
        )}
      </RecordSheet>
    </div>
  );
}

// ── Emergency sheet ────────────────────────────────────────────────────────

function printSheet(data: HouseholdData) {
  const sheet = data.emergency;
  const section = (title: string, rows: string[]) => rows.length ? `<h2>${escapeHtml(title)}</h2><ul>${rows.map((row) => `<li>${row}</li>`).join('')}</ul>` : '';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Emergency sheet</title><style>body{font:14px system-ui,sans-serif;margin:2rem;max-width:40rem}h1{font-size:20px}h2{font-size:15px;margin:1.2rem 0 .3rem;border-bottom:1px solid #999}ul{padding-left:1.2rem;margin:0}li{margin:.15rem 0}</style></head><body>
<h1>Emergency sheet${data.housing.address ? ` — ${escapeHtml(data.housing.address)}` : ''}</h1>
${section('Shut-offs', sheet.shutOffs.map((item) => `<b>${escapeHtml(item.label)}</b>: ${escapeHtml(item.location)}`))}
${section('Contacts', sheet.contacts.map((item) => `<b>${escapeHtml(item.role || item.name)}</b>: ${escapeHtml([item.role ? item.name : '', item.phone].filter(Boolean).join(' · '))}`))}
${section('Guest Wi-Fi', sheet.guestWifiName ? [`${escapeHtml(sheet.guestWifiName)}${sheet.guestWifiPassword ? ` / ${escapeHtml(sheet.guestWifiPassword)}` : ''}`] : [])}
${section('Meeting point', sheet.meetingPoint ? [escapeHtml(sheet.meetingPoint)] : [])}
${section('Notes', sheet.notes ? [escapeHtml(sheet.notes)] : [])}
<p style="margin-top:2rem;color:#666">Emergency numbers in Germany: 112 fire and ambulance · 110 police · 116 117 out-of-hours doctor.</p>
</body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const opened = window.open(url, '_blank', 'noopener');
  if (!opened) {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'emergency-sheet.html';
    link.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const EmergencyView = () => <HouseholdPage title="Emergency sheet" icon={Siren} subtitle="Shut-offs, emergency contacts, guest Wi-Fi, and an emergency-supplies checklist — printable on one page." render={(props) => <EmergencyTab {...props} />} />;

function EmergencyTab({ data, persist, today }: TabProps) {
  const sheet = data.emergency;
  const setSheet = (patch: Partial<HouseholdData['emergency']>) => persist((current) => ({ ...current, emergency: { ...current.emergency, ...patch } }));
  const [shutOff, setShutOff] = useState({ label: '', location: '' });
  const [contact, setContact] = useState({ role: '', name: '', phone: '' });
  const [kitItem, setKitItem] = useState('');
  const progress = kitProgress(sheet, today);
  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <Button type="button" variant="outline" onClick={() => printSheet(data)}><Printer className="size-4" aria-hidden="true" />Print sheet</Button>
      </Toolbar>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Shut-offs and fuse box" icon={Wrench} bodyClassName="p-0">
          <ListRows>
            {sheet.shutOffs.map((item) => <ListRow key={item.id} title={item.label} detail={item.location} actions={<ConfirmDelete itemName={item.label} itemLabel="shut-off" onDelete={() => setSheet({ shutOffs: sheet.shutOffs.filter((entry) => entry.id !== item.id) })} />} />)}
          </ListRows>
          <div className="flex flex-wrap gap-1.5 p-3">
            <Input value={shutOff.label} onChange={(event) => setShutOff({ ...shutOff, label: event.target.value })} placeholder="Main water valve" className="h-8 flex-1" aria-label="Shut-off" />
            <Input value={shutOff.location} onChange={(event) => setShutOff({ ...shutOff, location: event.target.value })} placeholder="Basement, left of the boiler" className="h-8 flex-1" aria-label="Where" />
            <Button type="button" size="sm" variant="outline" disabled={!shutOff.label.trim()} onClick={() => { if (setSheet({ shutOffs: [...sheet.shutOffs, { id: newHouseholdId('shut'), label: shutOff.label.trim(), location: shutOff.location.trim() }] })) setShutOff({ label: '', location: '' }); }}>Add</Button>
          </div>
        </Panel>
        <Panel title="Emergency contacts" icon={Siren} bodyClassName="p-0">
          <ListRows>
            {sheet.contacts.map((item) => <ListRow key={item.id} title={item.role || item.name} detail={[item.role ? item.name : '', item.phone].filter(Boolean).join(' · ')} actions={<ConfirmDelete itemName={item.name || item.role} itemLabel="contact" onDelete={() => setSheet({ contacts: sheet.contacts.filter((entry) => entry.id !== item.id) })} />} />)}
          </ListRows>
          <div className="flex flex-wrap gap-1.5 p-3">
            <Input value={contact.role} onChange={(event) => setContact({ ...contact, role: event.target.value })} placeholder="Landlord, plumber, neighbour…" className="h-8 w-40" aria-label="Role" />
            <Input value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} placeholder="Name" className="h-8 flex-1" aria-label="Name" />
            <Input value={contact.phone} onChange={(event) => setContact({ ...contact, phone: event.target.value })} placeholder="Phone" className="h-8 w-36" aria-label="Phone" />
            <Button type="button" size="sm" variant="outline" disabled={!contact.name.trim() && !contact.phone.trim()} onClick={() => { if (setSheet({ contacts: [...sheet.contacts, { id: newHouseholdId('contact'), role: contact.role.trim(), name: contact.name.trim(), phone: contact.phone.trim() }] })) setContact({ role: '', name: '', phone: '' }); }}>Add</Button>
          </div>
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">112 fire and ambulance · 110 police · 116 117 out-of-hours doctor — printed on the sheet automatically.</p>
        </Panel>
      </div>

      <Panel title="For guests and the household" icon={Home}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Guest Wi-Fi name"><Input value={sheet.guestWifiName ?? ''} onChange={(event) => setSheet({ guestWifiName: event.target.value || undefined })} /></Field>
          <Field label="Guest Wi-Fi password" hint="Guest network only — this sheet gets printed."><Input value={sheet.guestWifiPassword ?? ''} onChange={(event) => setSheet({ guestWifiPassword: event.target.value || undefined })} /></Field>
          <Field label="Meeting point"><Input value={sheet.meetingPoint ?? ''} onChange={(event) => setSheet({ meetingPoint: event.target.value || undefined })} placeholder="In front of the bakery across the street" /></Field>
          <Field label="Notes"><Input value={sheet.notes ?? ''} onChange={(event) => setSheet({ notes: event.target.value || undefined })} placeholder="Spare key with…" /></Field>
        </div>
      </Panel>

      <Panel
        title="Emergency supplies (10 days)"
        icon={ListChecks}
        actions={<span className="text-xs text-muted-foreground">{progress.total ? `${progress.done}/${progress.total} ready` : ''}</span>}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="People in the household" className="w-48"><Input inputMode="numeric" value={String(sheet.people)} onChange={(event) => setSheet({ people: Math.max(1, Math.round(num(event.target.value) ?? 1)) })} /></Field>
            {sheet.kit.length === 0
              ? <Button type="button" onClick={() => setSheet({ kit: emergencyKit(sheet.people) })}>Create checklist (BBK guidance)</Button>
              : <Button type="button" variant="ghost" onClick={() => setSheet({ kit: sheet.kit.map((item) => { const fresh = emergencyKit(sheet.people).find((entry) => entry.item === item.item); return fresh?.quantity ? { ...item, quantity: fresh.quantity } : item; }) })}>Rescale quantities</Button>}
          </div>
          {progress.total > 0 && <Progress value={(progress.done / progress.total) * 100} aria-label={`${progress.done} of ${progress.total} supplies ready`} className="h-2" />}
          <ul className="flex flex-col gap-1.5">
            {sheet.kit.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Checkbox checked={item.done} onCheckedChange={(checked) => setSheet({ kit: sheet.kit.map((entry) => entry.id === item.id ? { ...entry, done: checked === true } : entry) })} aria-label={`${item.item} ${item.done ? 'ready' : 'missing'}`} />
                <span className={cn('min-w-0 flex-1', item.done && 'text-muted-foreground')}>{item.item}{item.quantity ? <span className="text-muted-foreground"> · {item.quantity}</span> : ''}</span>
                <Input type="date" value={item.expiresOn ?? ''} onChange={(event) => setSheet({ kit: sheet.kit.map((entry) => entry.id === item.id ? { ...entry, expiresOn: event.target.value || undefined } : entry) })} className="h-7 w-36 text-xs" aria-label={`Best before for ${item.item}`} />
                <button type="button" aria-label={`Remove ${item.item}`} className="text-muted-foreground hover:text-destructive" onClick={() => setSheet({ kit: sheet.kit.filter((entry) => entry.id !== item.id) })}><Trash2 className="size-3.5" /></button>
              </li>
            ))}
          </ul>
          {sheet.kit.length > 0 && (
            <div className="flex gap-1.5">
              <Input value={kitItem} onChange={(event) => setKitItem(event.target.value)} placeholder="Add item" className="h-8" aria-label="Add emergency supply" />
              <Button type="button" size="sm" variant="outline" disabled={!kitItem.trim()} onClick={() => { if (setSheet({ kit: [...sheet.kit, { id: newHouseholdId('kit'), item: kitItem.trim(), done: false }] })) setKitItem(''); }}>Add</Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Quantities follow the Federal Office of Civil Protection's (BBK) 10-day guidance; add a best-before date to get a reminder to use and replace food and water.</p>
        </div>
      </Panel>
    </div>
  );
}

// ── Supplies ───────────────────────────────────────────────────────────────

const blankSupply = (): Supply => ({ id: newHouseholdId('supply'), name: '', category: 'Cleaning', stock: 0, reorderAt: 1, target: 3 });

function SupplyFields({ draft, setDraft }: { draft: Supply; setDraft: (next: Supply) => void }) {
  return (
    <FieldGroup legend="Supply" columns={2}>
      <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Dishwasher tabs" /></Field>
      <Choice label="Category" value={draft.category} options={SUPPLY_CATEGORIES} onChange={(category) => setDraft({ ...draft, category: category as Supply['category'] })} />
      <Field label="Unit"><Input value={draft.unit ?? ''} onChange={(event) => setDraft({ ...draft, unit: event.target.value || undefined })} placeholder="packs, rolls, pcs" /></Field>
      <Field label="In stock"><Input inputMode="decimal" value={String(draft.stock)} onChange={(event) => setDraft({ ...draft, stock: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Reorder at"><Input inputMode="decimal" value={String(draft.reorderAt)} onChange={(event) => setDraft({ ...draft, reorderAt: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Buy up to"><Input inputMode="decimal" value={String(draft.target)} onChange={(event) => setDraft({ ...draft, target: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
      <Field label="Usual store"><Input value={draft.store ?? ''} onChange={(event) => setDraft({ ...draft, store: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

export const SuppliesView = () => <HouseholdPage title="Supplies" icon={ShoppingBasket} subtitle="Household stock with reorder points; low items go straight onto the Meals shopping list." render={(props) => <SuppliesTab {...props} />} />;

function SuppliesTab({ data, persist, today }: TabProps) {
  const [meals, persistMeals] = useMealPlannerStore();
  const [draft, setDraft] = useState(blankSupply);
  const [filter, setFilter] = useState<'all' | 'low'>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const low = data.supplies.filter(isLow);
  const onList = useMemo(() => new Set(meals.groceries.filter((item) => !item.checked).map((item) => item.title.toLowerCase())), [meals.groceries]);
  const shown = data.supplies.filter((supply) => (filter === 'all' || isLow(supply)) && (!query.trim() || supply.name.toLowerCase().includes(query.trim().toLowerCase()))).sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name));
  const open = data.supplies.find((supply) => supply.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, supplies: [...current.supplies, { ...draft, name: draft.name.trim() }] }))) setDraft(blankSupply());
  };
  const addToShopping = () => {
    const missing = low.filter((supply) => !onList.has(supply.name.toLowerCase()));
    if (!missing.length) return;
    const saved = persistMeals((current) => ({
      ...current,
      groceries: [...current.groceries, ...missing.map((supply) => ({ id: newMealPlannerId('grocery'), title: supply.name, quantity: String(toBuy(supply)), unit: supply.unit, category: 'Household' as const, store: supply.store, sourceMealIds: [], checked: false }))],
    }));
    setNotice(saved ? `${plural(missing.length, 'item')} added to the Meals shopping list.` : 'The shopping list could not be saved.');
  };

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add supply">
          <SupplyFields draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add supply</Button>
        </PopoverEditor>
        <SearchInput value={query} onChange={setQuery} placeholder="Search supplies…" label="Search supplies" />
        <FilterChips label="Show supplies" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All', count: data.supplies.length }, { value: 'low', label: 'Running low', count: low.length }]} />
        <Button type="button" variant="outline" disabled={!low.some((supply) => !onList.has(supply.name.toLowerCase()))} onClick={addToShopping}><ShoppingBasket className="size-4" aria-hidden="true" />Add low items to shopping list</Button>
      </Toolbar>
      {notice && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{notice}</p>}
      <Panel title="Supplies" icon={ShoppingBasket} bodyClassName="p-0">
        {shown.length === 0 ? <EmptyPanel title={data.supplies.length ? 'Nothing here' : 'No supplies yet'} description={data.supplies.length ? 'Everything is stocked.' : 'Track detergent, filters, bulbs, batteries… with a reorder point each.'} /> : (
          <ListRows>
            {shown.map((supply) => (
              <ListRow
                key={supply.id}
                title={supply.name}
                onOpen={() => setOpenId(supply.id)}
                detail={`${supply.stock}${supply.unit ? ` ${supply.unit}` : ''} in stock · reorder at ${supply.reorderAt}${supply.store ? ` · ${supply.store}` : ''}`}
                meta={<>{onList.has(supply.name.toLowerCase()) && <Badge variant="info">On list</Badge>}{isLow(supply) && <Badge variant="warning">Low</Badge>}</>}
                actions={
                  <div className="flex items-center gap-1">
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Used one ${supply.name}`} disabled={supply.stock <= 0} onClick={() => persist((current) => consumeSupply(current, supply.id))}><Minus className="size-4" /></Button>
                    <Button type="button" size="sm" variant="outline" disabled={toBuy(supply) <= 0} onClick={() => persist((current) => restock(current, supply.id, toBuy(supply), today))}>Bought {toBuy(supply) || ''}</Button>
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
        subtitle={open?.category}
        renderEdit={(current, setCurrent) => <SupplyFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, supplies: current.supplies.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && <ConfirmDelete itemName={open.name} itemLabel="supply" onDelete={() => { persist((current) => ({ ...current, supplies: current.supplies.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <FactGrid>
            <Fact label="In stock" value={`${open.stock}${open.unit ? ` ${open.unit}` : ''}`} emphasis={isLow(open)} />
            <Fact label="Reorder at / buy up to" value={`${open.reorderAt} / ${open.target}`} />
            <Fact label="Last bought" value={open.lastBought} />
            <Fact label="Store" value={open.store} />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}
