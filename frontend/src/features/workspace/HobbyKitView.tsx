import { useMemo, useState } from 'react';
import { ArrowUpRight, ListChecks, Plus, Trophy } from 'lucide-react';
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
  Metric,
  MetricRow,
  Panel,
  RecordSheet,
  ViewShell,
} from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { isoDate } from './planner';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { useHobbyStore } from './useHobbyStore';
import { newHobbyId } from './hobbies';
import type { WorkspaceViewProps } from './plugins/types';
import {
  HOBBY_KIT_NAMESPACE,
  HOBBY_KIT_SCHEMA,
  computeMetric,
  computeRecords,
  emptyKitData,
  entrySummary,
  hobbyKit,
  newKitId,
  parseKitData,
  type HobbyKit,
  type KitCollection,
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

function CollectionPanel({ collection, items, persist }: { collection: KitCollection; items: KitItem[]; persist: (update: (current: KitData) => KitData) => boolean }) {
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
          {statusField?.options && items.length > 0 && (
            <FilterChips label={`Filter ${collection.label.toLowerCase()}`} value={status} onChange={setStatus} options={[{ value: 'all', label: 'All', count: items.length }, ...statusField.options.map((option) => ({ value: option, label: option, count: items.filter((item) => item.values[statusField.key] === option).length })).filter((option) => option.count)]} />
          )}
          <PopoverEditor title={`Add ${collection.singular}`}>
            <FieldsForm legend={collection.singular[0].toUpperCase() + collection.singular.slice(1)} fields={collection.fields} values={draft.values} setValues={(values) => setDraft({ ...draft, values })} />
            <Button onClick={add} disabled={!draft.values[collection.titleField]?.trim()}><Plus className="size-4" aria-hidden="true" />Add {collection.singular}</Button>
          </PopoverEditor>
        </div>
      }
    >
      {shown.length === 0 ? <EmptyPanel title={items.length ? 'Nothing here' : `No ${collection.label.toLowerCase()} yet`} /> : (
        <ListRows>
          {shown.map((item) => (
            <ListRow
              key={item.id}
              title={title(item)}
              onOpen={() => setOpenId(item.id)}
              detail={detailFields.map((field) => item.values[field.key] && (field.unit ? `${item.values[field.key]} ${field.unit}` : item.values[field.key])).filter(Boolean).join(' · ') || undefined}
              meta={statusField && item.values[statusField.key] ? <Badge variant="outline">{item.values[statusField.key]}</Badge> : undefined}
            />
          ))}
        </ListRows>
      )}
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

  const log = () => {
    const values = cleanValues(draft.values);
    const sessionId = lane ? newHobbyId('session') : undefined;
    const entry: KitEntry = { ...draft, values, sessionId };
    if (!persist((current) => ({ ...current, entries: [...current.entries, entry] }))) return;
    if (lane && sessionId) {
      persistHobbies((current) => ({ ...current, sessions: [...current.sessions, { id: sessionId, hobbyId: lane.id, date: entry.date, durationMinutes: entry.minutes ?? 0, status: 'Done', people: [], notes: `${kit.log.noun}: ${entrySummary(kit, entry)}`.slice(0, 500) }] }));
    }
    setDraft(blankEntry());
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

  return (
    <ViewShell
      title={kit.title}
      icon={kit.icon}
      subtitle={kit.description}
      actions={
        <PopoverEditor title={`Log ${kit.log.noun.toLowerCase()}`}>
          <EntryFields kit={kit} draft={draft} setDraft={setDraft} />
          <Button onClick={log} disabled={!draft.date}><Plus className="size-4" aria-hidden="true" />Log {kit.log.noun.toLowerCase()}</Button>
        </PopoverEditor>
      }
    >
      <div className="flex flex-col gap-4">
        <MetricRow>
          {kit.metrics.slice(0, 4).map((metric) => { const result = computeMetric(kit, data, metric, today); return <Metric key={metric.label} label={result.label} value={result.value} detail={result.detail} />; })}
        </MetricRow>
        {kit.metrics.length > 4 && (
          <MetricRow>
            {kit.metrics.slice(4).map((metric) => { const result = computeMetric(kit, data, metric, today); return <Metric key={metric.label} label={result.label} value={result.value} detail={result.detail} />; })}
          </MetricRow>
        )}

        <Panel title={lane ? `${lane.stack ?? kit.stack} · ${lane.status}` : kit.stack} icon={kit.icon}>
          <div className="flex flex-col gap-2 text-sm">
            {lane?.purpose && <p>{lane.purpose}</p>}
            {lane ? (
              nextStep === null ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">Next step:</span>
                  <span className="flex-1">{lane.nextAction || 'None set'}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNextStep(lane.nextAction)}>Change</Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input value={nextStep} onChange={(event) => setNextStep(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && saveNextStep()} aria-label="Next step" />
                  <Button type="button" size="sm" onClick={saveNextStep}>Save</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNextStep(null)}>Cancel</Button>
                </div>
              )
            ) : <p className="text-muted-foreground">Not in Hobby Studio yet — load the documented stack there to link this plugin to its lane.</p>}
            {kit.links && kit.links.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {kit.links.map((link) => <Button key={link.view} type="button" size="sm" variant="outline" disabled={!navigateView} onClick={() => navigateView?.(link.view)}><ArrowUpRight className="size-3.5" aria-hidden="true" />{link.label}</Button>)}
              </div>
            )}
          </div>
        </Panel>

        {(kit.records ?? []).map((spec) => {
          const rows = computeRecords(kit, data, spec);
          return (
            <Panel key={spec.label} title={spec.label} icon={Trophy} bodyClassName="p-0">
              {rows.length === 0 ? <EmptyPanel title="No records yet" description={`Log a ${kit.log.noun.toLowerCase()} to set one.`} /> : (
                <ListRows>
                  {rows.map((row) => <ListRow key={row.group} title={row.group} detail={`set ${row.date}`} meta={<span className="font-medium tabular-nums">{row.formatted}</span>} />)}
                </ListRows>
              )}
            </Panel>
          );
        })}

        {(kit.collections ?? []).map((collection) => <CollectionPanel key={collection.key} collection={collection} items={data.items.filter((item) => item.collection === collection.key)} persist={persist} />)}

        <Panel title="Log" icon={ListChecks} bodyClassName="p-0">
          {entries.length === 0 ? <EmptyPanel title={`No ${kit.log.noun.toLowerCase()}s yet`} description={`Use “Log ${kit.log.noun.toLowerCase()}” above. Each entry also counts as a Hobby Studio session.`} /> : (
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
