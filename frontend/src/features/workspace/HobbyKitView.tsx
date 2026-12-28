import { useMemo, useState, type ReactNode } from 'react';
import { Activity, ArrowUpRight, BarChart3, ListChecks, Plus, TrendingDown, Trophy } from 'lucide-react';
import { Badge, Button, Input, Textarea } from '@/ui';
import {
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
  Panel,
  RecordSheet,
  ViewShell,
} from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { addDays, isoDate } from './planner';
import { ActivityHeatmap, DayProgress, RecordBoard, RegressionList, TallyBars, TrendChart, WinLoss } from './KitWidgets';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { useHobbyStore } from './useHobbyStore';
import { newHobbyId } from './hobbies';
import { WeightliftingView } from './life/WeightliftingView';
import { RunningView } from './life/RunningView';
import { UrbexView } from './life/UrbexView';
import { KitchenLabView } from './life/KitchenLabView';
import { HardwareDesignView } from './hardware/HardwareDesignView';
import { AudioDspView } from './hardware/AudioDspView';
import { SoftwareSpecsView } from './engineering/SoftwareSpecsView';
import { MusicProductionStudioView } from './music/MusicProductionStudioView';
import type { WorkspaceViewProps } from './plugins/types';
import {
  HOBBY_KIT_NAMESPACE,
  HOBBY_KIT_SCHEMA,
  computeMetric,
  computeRecords,
  computeRegressions,
  emptyKitData,
  entryNumbers,
  entrySummary,
  hobbyKit,
  newKitId,
  parseKitData,
  rankValue,
  type CollectionDisplay,
  type HobbyKit,
  type KitCollection,
  type KitWidget,
  type KitData,
  type KitEntry,
  type KitField,
  type KitItem,
} from './hobbyKits';

const PAGE = 40;

function KitFieldInput({ field, value, onChange }: { field: KitField; value: string; onChange: (next: string) => void }) {
  if (field.type === 'select') {
    return <Choice label={field.label} value={value} clearable clearLabel="—" placeholder="—" options={field.options ?? []} onChange={onChange} />;
  }
  if (field.type === 'rating') {
    return <Choice label={field.label} value={value} clearable clearLabel="No rating" placeholder="No rating" options={['1', '2', '3', '4', '5'].map((star) => ({ value: star, label: '★'.repeat(Number(star)) }))} onChange={onChange} />;
  }
  const label = field.unit ? `${field.label} (${field.unit})` : field.label;
  if (field.type === 'textarea') return <Field label={label} className="sm:col-span-2"><Textarea rows={2} value={value} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} /></Field>;
  return (
    <Field label={label} hint={field.hint}>
      <Input
        type={field.type === 'date' ? 'date' : field.type === 'url' ? 'url' : 'text'}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.placeholder}
      />
    </Field>
  );
}

function FieldsForm({ legend, fields, values, setValues }: { legend: string; fields: KitField[]; values: Record<string, string>; setValues: (next: Record<string, string>) => void }) {
  return (
    <FieldGroup legend={legend} columns={2}>
      {fields.map((field) => <KitFieldInput key={field.key} field={field} value={values[field.key] ?? ''} onChange={(next) => setValues({ ...values, [field.key]: next })} />)}
    </FieldGroup>
  );
}

const cleanValues = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));

function EntryFields({ kit, draft, setDraft }: { kit: HobbyKit; draft: KitEntry; setDraft: (next: KitEntry) => void }) {
  return (
    <>
      <FieldGroup legend={kit.log.noun} columns={2}>
        <Field label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></Field>
        {kit.log.minutes !== false && <Field label="Minutes"><Input inputMode="numeric" value={draft.minutes === undefined ? '' : String(draft.minutes)} onChange={(event) => { const minutes = Math.round(Number(event.target.value)); setDraft({ ...draft, minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined }); }} /></Field>}
      </FieldGroup>
      <FieldsForm legend="Details" fields={kit.log.fields} values={draft.values} setValues={(values) => setDraft({ ...draft, values })} />
      <Field label="Notes"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </>
  );
}

function CollectionPanel({ collection, items, persist, display = 'list', batchDates, today }: { collection: KitCollection; items: KitItem[]; persist: (update: (current: KitData) => KitData) => boolean; display?: CollectionDisplay; batchDates?: { start: string; end: string }; today: string }) {
  const blank = (): KitItem => ({ id: newKitId('item'), collection: collection.key, values: {}, createdAt: new Date().toISOString() });
  const [draft, setDraft] = useState(blank);
  const [status, setStatus] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const statusField = collection.fields.find((field) => field.key === collection.statusField);
  const shown = items.filter((item) => status === 'all' || item.values[collection.statusField ?? ''] === status);
  const open = items.find((item) => item.id === openId) ?? null;
  const title = (item: KitItem) => item.values[collection.titleField] || `Untitled ${collection.singular}`;
  const detailFields = collection.fields.filter((field) => field.key !== collection.titleField && field.key !== collection.statusField && field.type !== 'textarea' && field.type !== 'url');
  const add = () => {
    const values = cleanValues(draft.values);
    if (!values[collection.titleField]) return;
    if (persist((current) => ({ ...current, items: [...current.items, { ...draft, values }] }))) setDraft(blank());
  };
  return (
    <Panel
      title={collection.label}
      icon={ListChecks}
      bodyClassName="p-0"
      actions={
        <div className="flex items-center gap-2">
          {statusField?.options && items.length > 0 && display !== 'board' && (
            <FilterChips label={`Filter ${collection.label.toLowerCase()}`} value={status} onChange={setStatus} options={[{ value: 'all', label: 'All', count: items.length }, ...statusField.options.map((option) => ({ value: option, label: option, count: items.filter((item) => item.values[statusField.key] === option).length })).filter((option) => option.count)]} />
          )}
          <PopoverEditor title={`Add ${collection.singular}`}>
            <FieldsForm legend={collection.singular[0].toUpperCase() + collection.singular.slice(1)} fields={collection.fields} values={draft.values} setValues={(values) => setDraft({ ...draft, values })} />
            <Button onClick={add} disabled={!draft.values[collection.titleField]?.trim()}><Plus className="size-4" aria-hidden="true" />Add {collection.singular}</Button>
          </PopoverEditor>
        </div>
      }
    >
      {(() => {
        const detail = (item: KitItem) => detailFields.map((field) => item.values[field.key] && (field.unit ? `${item.values[field.key]} ${field.unit}` : item.values[field.key])).filter(Boolean).join(' · ');
        const card = (item: KitItem, extra?: ReactNode) => (
          <button key={item.id} type="button" onClick={() => setOpenId(item.id)} className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-background p-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/30">
            <span className="truncate text-sm font-medium">{title(item)}</span>
            {detail(item) && <span className="line-clamp-2 text-xs text-muted-foreground">{detail(item)}</span>}
            {extra}
          </button>
        );
        if (items.length === 0) return <EmptyPanel title={`No ${collection.label.toLowerCase()} yet`} />;
        if (display === 'board' && statusField?.options) {
          const options = statusField.options;
          const loose = items.filter((item) => !options.includes(item.values[statusField.key] ?? ''));
          return (
            <div className="flex gap-3 overflow-x-auto p-3">
              {options.map((option) => {
                const column = items.filter((item) => item.values[statusField.key] === option);
                return (
                  <section key={option} aria-label={`${option} (${column.length})`} className="flex w-56 shrink-0 flex-col gap-2 rounded-md bg-muted/40 p-2">
                    <h4 className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">{option}<span className="tabular-nums">{column.length}</span></h4>
                    {column.map((item) => card(item))}
                  </section>
                );
              })}
              {loose.length > 0 && (
                <section aria-label="No status" className="flex w-56 shrink-0 flex-col gap-2 rounded-md bg-muted/40 p-2">
                  <h4 className="px-1 text-xs font-medium text-muted-foreground">No status</h4>
                  {loose.map((item) => card(item))}
                </section>
              )}
            </div>
          );
        }
        if (shown.length === 0) return <EmptyPanel title="Nothing here" />;
        if (display === 'cards' || display === 'batches') {
          return (
            <div className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((item) => card(item, (
                <>
                  {statusField && item.values[statusField.key] && <Badge variant="outline" className="w-fit">{item.values[statusField.key]}</Badge>}
                  {display === 'batches' && batchDates && <DayProgress start={item.values[batchDates.start]} end={item.values[batchDates.end]} today={today} />}
                </>
              )))}
            </div>
          );
        }
        return (
          <ListRows>
            {shown.map((item) => (
              <ListRow
                key={item.id}
                title={title(item)}
                onOpen={() => setOpenId(item.id)}
                detail={detail(item) || undefined}
                meta={statusField && item.values[statusField.key] ? <Badge variant="outline">{item.values[statusField.key]}</Badge> : undefined}
              />
            ))}
          </ListRows>
        );
      })()}
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? title(open) : ''}
        renderEdit={(current, setCurrent) => <FieldsForm legend={collection.singular} fields={collection.fields} values={current.values} setValues={(values) => setCurrent({ ...current, values })} />}
        onSave={(next) => persist((current) => ({ ...current, items: current.items.map((item) => item.id === next.id ? { ...next, values: cleanValues(next.values) } : item) }))}
        actions={open && <ConfirmDelete itemName={title(open)} itemLabel={collection.singular} onDelete={() => { persist((current) => ({ ...current, items: current.items.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <FactGrid>
            {collection.fields.filter((field) => field.key !== collection.titleField).map((field) => (
              <Fact key={field.key} label={field.label} wide={field.type === 'textarea'} value={field.type === 'url' && open.values[field.key] ? <LinkOut url={open.values[field.key]} /> : open.values[field.key] ? `${open.values[field.key]}${field.unit ? ` ${field.unit}` : ''}` : undefined} />
            ))}
          </FactGrid>
        )}
      </RecordSheet>
    </Panel>
  );
}

const WIDGET_ICON = { heatmap: Activity, trend: BarChart3, tally: BarChart3, winLoss: Trophy, records: Trophy, regression: TrendingDown } as const;
const weekOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

function KitWidgetPanel({ kit, data, widget, today }: { kit: HobbyKit; data: KitData; widget: KitWidget; today: string }) {
  const sorted = [...data.entries].sort((a, b) => a.date.localeCompare(b.date));
  let title = '';
  let body: ReactNode = null;
  if (widget.kind === 'heatmap') {
    title = widget.label;
    const days = new Map<string, number>();
    for (const entry of data.entries) days.set(entry.date, (days.get(entry.date) ?? 0) + (widget.by === 'minutes' ? entry.minutes ?? 1 : 1));
    body = <ActivityHeatmap days={days} today={today} label={widget.label} />;
  } else if (widget.kind === 'trend') {
    title = widget.label;
    const value = (entry: KitEntry) => widget.format === 'rank' ? rankValue(entry.values[widget.field]) : entryNumbers(kit, entry)[widget.field];
    let points: Array<{ date: string; value: number }>;
    if (widget.mode === 'weekly') {
      const start = addDays(weekOf(today), -7 * 11);
      const totals = new Map<string, number>();
      for (let index = 0; index < 12; index += 1) totals.set(addDays(start, index * 7), 0);
      for (const entry of sorted) { const week = weekOf(entry.date); if (totals.has(week)) totals.set(week, totals.get(week)! + (value(entry) ?? 0)); }
      points = [...totals.entries()].map(([date, total]) => ({ date, value: Math.round(total * 10) / 10 }));
      if (points.every((point) => point.value === 0)) points = [];
    } else {
      points = sorted.map((entry) => ({ date: entry.date, value: value(entry) })).filter((point): point is { date: string; value: number } => point.value !== undefined && Number.isFinite(point.value)).slice(-40);
    }
    body = <TrendChart points={points} label={widget.label} unit={widget.unit} format={widget.format} bars={widget.mode === 'weekly'} higherIsBetter={widget.higherIsBetter ?? true} />;
  } else if (widget.kind === 'tally') {
    title = widget.label;
    const counts = new Map<string, number>();
    for (const entry of data.entries) { const key = entry.values[widget.field]; if (key) counts.set(key, (counts.get(key) ?? 0) + 1); }
    body = <TallyBars counts={[...counts.entries()].sort((a, b) => b[1] - a[1])} label={widget.label} />;
  } else if (widget.kind === 'winLoss') {
    title = widget.label;
    const count = (values: string[] = []) => data.entries.filter((entry) => values.includes(entry.values[widget.field] ?? '')).length;
    body = <WinLoss wins={count(widget.win)} losses={count(widget.loss)} draws={count(widget.draw)} label={widget.label} />;
  } else if (widget.kind === 'regression') {
    title = widget.label;
    body = <RegressionList rows={computeRegressions(kit, data, widget)} threshold={widget.threshold} />;
  } else {
    const spec = kit.records?.[widget.record];
    if (!spec) return null;
    title = spec.label;
    body = <RecordBoard rows={computeRecords(kit, data, spec)} />;
  }
  return <Panel title={title} icon={WIDGET_ICON[widget.kind]}>{body}</Panel>;
}

/**
 * One hobby plugin: a log made for the hobby, its records and lists, links to
 * the tools that already cover part of it, and the Hobby Studio lane's next
 * step. Every logged entry also counts as a Hobby Studio session.
 */
export function HobbyKitView({ kitId, navigateView }: { kitId: string } & Partial<WorkspaceViewProps>) {
  const kit = hobbyKit(kitId);
  const [data, persist] = useServerWorkspaceStore(HOBBY_KIT_NAMESPACE, kitId, HOBBY_KIT_SCHEMA, emptyKitData(), parseKitData, undefined, kit?.title ?? kitId);
  const [hobbies, persistHobbies] = useHobbyStore();
  const today = isoDate(new Date());
  const blankEntry = (): KitEntry => ({ id: newKitId('entry'), date: today, values: {} });
  const [draft, setDraft] = useState(blankEntry);
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [nextStep, setNextStep] = useState<string | null>(null);
  const lane = useMemo(() => kit ? hobbies.hobbies.find((item) => item.title.toLowerCase() === kit.laneTitle.toLowerCase()) : undefined, [hobbies.hobbies, kit]);
  if (!kit) return <ViewShell title="Hobby" subtitle="Unknown hobby plugin."><EmptyPanel title="This hobby plugin is not available" /></ViewShell>;

  const entries = [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const open = data.entries.find((entry) => entry.id === openId) ?? null;

  const logEntry = (entry: KitEntry): boolean => {
    const values = cleanValues(entry.values);
    const sessionId = lane ? newHobbyId('session') : undefined;
    const saved: KitEntry = { ...entry, values, sessionId };
    if (!persist((current) => ({ ...current, entries: [...current.entries, saved] }))) return false;
    if (lane && sessionId) {
      persistHobbies((current) => ({ ...current, sessions: [...current.sessions, { id: sessionId, hobbyId: lane.id, date: saved.date, durationMinutes: saved.minutes ?? 0, status: 'Done', people: [], notes: `${kit.log.noun}: ${entrySummary(kit, saved)}`.slice(0, 500) }] }));
    }
    return true;
  };
  const log = () => {
    if (logEntry(draft)) setDraft(blankEntry());
  };
  const removeEntry = (entry: KitEntry) => {
    persist((current) => ({ ...current, entries: current.entries.filter((item) => item.id !== entry.id) }));
    if (entry.sessionId) persistHobbies((current) => ({ ...current, sessions: current.sessions.filter((session) => session.id !== entry.sessionId) }));
  };
  const saveEntry = (next: KitEntry) => {
    const saved = persist((current) => ({ ...current, entries: current.entries.map((item) => item.id === next.id ? { ...next, values: cleanValues(next.values) } : item) }));
    if (saved && next.sessionId) persistHobbies((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === next.sessionId ? { ...session, date: next.date, durationMinutes: next.minutes ?? 0 } : session) }));
    return saved;
  };
  const saveNextStep = () => {
    if (!lane || nextStep === null) return;
    if (persistHobbies((current) => ({ ...current, hobbies: current.hobbies.map((item) => item.id === lane.id ? { ...item, nextAction: nextStep.trim() } : item) }))) setNextStep(null);
  };

  const laneBanner = lane ? (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/25 px-3 py-1.5 text-xs">
      <Badge variant={lane.status === 'Active' ? 'success' : 'outline'} className="text-xxs">{lane.status}</Badge>
      <span className="text-muted-foreground">Next step:</span>
      {nextStep === null ? (
        <>
          <span className="min-w-0 flex-1 truncate text-foreground">{lane.nextAction || 'None set'}</span>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setNextStep(lane.nextAction)}>Change</Button>
        </>
      ) : (
        <>
          <Input value={nextStep} onChange={(event) => setNextStep(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && saveNextStep()} aria-label="Next step" className="h-7 min-w-48 flex-1 text-xs" />
          <Button type="button" size="sm" className="h-7 px-2 text-xs" onClick={saveNextStep}>Save</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setNextStep(null)}>Cancel</Button>
        </>
      )}
    </div>
  ) : undefined;

  // Bespoke domain-specific UIs for Life fitness, outdoors, and kitchen labs.
  const bespokeProps = {
    kit,
    data,
    persist,
    onLogEntry: logEntry,
    onSaveEntry: saveEntry,
    onRemoveEntry: removeEntry,
    laneBanner,
    navigateView,
  };
  if (kit.id === 'hobby-weightlifting') return <WeightliftingView {...bespokeProps} />;
  if (kit.id === 'hobby-running') return <RunningView {...bespokeProps} />;
  if (kit.id === 'hobby-urbex') return <UrbexView {...bespokeProps} />;
  if (kit.id === 'hobby-cooking' || kit.id === 'hobby-gongfu-tea' || kit.id === 'hobby-fermentation') {
    return <KitchenLabView {...bespokeProps} />;
  }
  if (kit.id === 'hobby-hardware-design') return <HardwareDesignView {...bespokeProps} />;
  if (kit.id === 'hobby-audio-dsp') return <AudioDspView {...bespokeProps} />;
  if (kit.id === 'hobby-production') return <MusicProductionStudioView {...bespokeProps} />;
  if (
    kit.id === 'hobby-full-stack' ||
    kit.id === 'hobby-low-level' ||
    kit.id === 'hobby-security-research'
  ) {
    return <SoftwareSpecsView {...bespokeProps} />;
  }

  // Distinct layout archetypes for all other hobby kits: shelf (gallery/collection-first),
  // scoreboard (win-loss / benchmark-first), or studio (practice log + side collections).
  const presentation = kit.presentation;
  const archetype: 'shelf' | 'scoreboard' | 'studio' = presentation?.collectionFirst
    ? 'shelf'
    : presentation?.widgets.some((w) => w.kind === 'winLoss' || w.kind === 'regression')
      ? 'scoreboard'
      : 'studio';

  const featuredRecords = new Set((presentation?.widgets ?? []).flatMap((widget) => widget.kind === 'records' ? [widget.record] : []));
  const hasEntries = entries.length > 0;
  const widgets = hasEntries && presentation && presentation.widgets.length > 0 && (
    <div className="grid gap-4 lg:grid-cols-2">
      {presentation.widgets.map((widget, index) => <KitWidgetPanel key={index} kit={kit} data={data} widget={widget} today={today} />)}
    </div>
  );
  const metrics = (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {kit.metrics.map((metric) => {
        const result = computeMetric(kit, data, metric, today);
        return (
          <div key={metric.label} className="min-w-0 rounded-lg border border-border bg-card/60 px-3.5 py-2.5">
            <p className="truncate text-xxs uppercase tracking-wider text-muted-foreground">{result.label}</p>
            <p className="mt-0.5 truncate text-lg font-semibold tabular-nums">{result.value}</p>
            {result.detail && <p className="truncate text-xxs text-muted-foreground">{result.detail}</p>}
          </div>
        );
      })}
    </div>
  );
  const collections = (kit.collections ?? []).map((collection) => (
    <CollectionPanel key={collection.key} collection={collection} items={data.items.filter((item) => item.collection === collection.key)} persist={persist} display={presentation?.displays?.[collection.key]} batchDates={presentation?.batchDates} today={today} />
  ));
  const records = hasEntries ? (kit.records ?? []).map((spec, index) => {
    if (featuredRecords.has(index)) return null;
    const rows = computeRecords(kit, data, spec);
    if (rows.length === 0) return null;
    return (
      <Panel key={spec.label} title={spec.label} icon={Trophy} bodyClassName="p-0">
        <ListRows>
          {rows.map((row) => <ListRow key={row.group} title={row.group} detail={`set ${row.date}`} meta={<span className="font-medium tabular-nums">{row.formatted}</span>} />)}
        </ListRows>
      </Panel>
    );
  }) : null;
  const logPanel = (
    <Panel title="Log" icon={ListChecks} bodyClassName="p-0">
      {entries.length === 0 ? <EmptyPanel title={`No ${kit.log.noun.toLowerCase()}s yet`} description={`Use “Log ${kit.log.noun.toLowerCase()}” above to start tracking.`} /> : (
        <>
          <ListRows>
            {entries.slice(0, limit).map((entry) => (
              <ListRow key={entry.id} title={entrySummary(kit, entry) || kit.log.noun} onOpen={() => setOpenId(entry.id)} detail={[entry.date, entry.minutes ? `${entry.minutes} min` : '', entry.notes].filter(Boolean).join(' · ')} />
            ))}
          </ListRows>
          {entries.length > limit && <div className="p-3"><Button type="button" size="sm" variant="outline" onClick={() => setLimit(limit + PAGE)}>Show more</Button></div>}
        </>
      )}
    </Panel>
  );

  return (
    <ViewShell
      title={kit.title}
      icon={kit.icon}
      subtitle={kit.description}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {kit.links?.map((link) => (
            <Button key={link.view} type="button" size="sm" variant="outline" disabled={!navigateView} onClick={() => navigateView?.(link.view)}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              {link.label}
            </Button>
          ))}
          <PopoverEditor title={`Log ${kit.log.noun.toLowerCase()}`}>
            <EntryFields kit={kit} draft={draft} setDraft={setDraft} />
            <Button onClick={log} disabled={!draft.date}><Plus className="size-4" aria-hidden="true" />Log {kit.log.noun.toLowerCase()}</Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {laneBanner}

        {archetype === 'shelf' ? (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0 space-y-4">{collections}</div>
            <aside className="space-y-4">
              {metrics}
              {widgets}
              {records}
              {logPanel}
            </aside>
          </div>
        ) : archetype === 'scoreboard' ? (
          <>
            {metrics}
            {widgets}
            {records}
            <div className={collections.length > 0 ? 'grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]' : 'space-y-4'}>
              <div className="min-w-0">{logPanel}</div>
              {collections.length > 0 && <div className="min-w-0 space-y-4">{collections}</div>}
            </div>
          </>
        ) : (
          <>
            {metrics}
            {widgets}
            <div className={collections.length > 0 ? 'grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]' : 'space-y-4'}>
              <div className="min-w-0 space-y-4">
                {records}
                {logPanel}
              </div>
              {collections.length > 0 && <div className="min-w-0 space-y-4">{collections}</div>}
            </div>
          </>
        )}

        <RecordSheet
          record={open}
          onClose={() => setOpenId(null)}
          title={open ? `${kit.log.noun} · ${open.date}` : ''}
          renderEdit={(current, setCurrent) => <EntryFields kit={kit} draft={current} setDraft={setCurrent} />}
          onSave={saveEntry}
          actions={open && <ConfirmDelete itemName={`${kit.log.noun.toLowerCase()} of ${open.date}`} itemLabel={kit.log.noun.toLowerCase()} consequence="Its Hobby Studio session is removed too." onDelete={() => { removeEntry(open); setOpenId(null); }} />}
        >
          {open && (
            <FactGrid>
              {open.minutes !== undefined && <Fact label="Minutes" value={String(open.minutes)} />}
              {kit.log.fields.map((field) => <Fact key={field.key} label={field.label} wide={field.type === 'textarea'} value={field.type === 'url' && open.values[field.key] ? <LinkOut url={open.values[field.key]} /> : open.values[field.key] ? `${field.type === 'rating' ? '★'.repeat(Number(open.values[field.key]) || 0) : open.values[field.key]}${field.unit ? ` ${field.unit}` : ''}` : undefined} />)}
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}
