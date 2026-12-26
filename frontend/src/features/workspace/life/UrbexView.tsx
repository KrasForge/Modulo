import { useMemo, useState } from 'react';
import { ArrowUpRight, Building2, Camera, Compass, Eye, EyeOff, MapPin, Plus, ShieldAlert } from 'lucide-react';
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
  SearchInput,
  ViewShell,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { isoDate } from '../planner';
import { newKitId, type KitEntry, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from './WeightliftingView';

const SPOT_STATUSES = ['Scouting', 'Want to go', 'Visited', 'Demolished / closed'] as const;
const CAMERAS = ['Film', 'Digital', 'Phone', 'None'] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

function SpotForm({ draft, setDraft }: { draft: KitItem; setDraft: (next: KitItem) => void }) {
  return (
    <FieldGroup legend="Spot dossier" columns={2}>
      <Field label="Spot">
        <Input value={draft.values.name ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, name: e.target.value } })} placeholder="Old turbine hall" />
      </Field>
      <Field label="Area">
        <Input value={draft.values.area ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, area: e.target.value } })} placeholder="Brandenburg" />
      </Field>
      <Field label="Coordinates (private)">
        <Input value={draft.values.coordinates ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, coordinates: e.target.value } })} placeholder="52.5200, 13.4050" />
      </Field>
      <Choice
        label="Status"
        value={draft.values.status ?? 'Scouting'}
        options={SPOT_STATUSES}
        onChange={(status) => setDraft({ ...draft, values: { ...draft.values, status } })}
      />
      <Field label="Access & hazards" className="sm:col-span-2">
        <Textarea rows={2} value={draft.values.access ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, access: e.target.value } })} placeholder="Fence condition, security patrols, floor stability…" />
      </Field>
    </FieldGroup>
  );
}

function ExpeditionForm({ draft, setDraft }: { draft: KitEntry; setDraft: (next: KitEntry) => void }) {
  return (
    <div className="space-y-3">
      <FieldGroup legend="Expedition" columns={2}>
        <Field label="Date">
          <Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
        </Field>
        <Field label="Minutes">
          <Input
            inputMode="numeric"
            value={draft.minutes === undefined ? '' : String(draft.minutes)}
            onChange={(e) => {
              const m = Math.round(Number(e.target.value));
              setDraft({ ...draft, minutes: Number.isFinite(m) && m > 0 ? m : undefined });
            }}
          />
        </Field>
        <Field label="Spot">
          <Input value={draft.values.spot ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, spot: e.target.value } })} />
        </Field>
        <Field label="With">
          <Input value={draft.values.companions ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, companions: e.target.value } })} placeholder="Solo or names" />
        </Field>
        <Choice
          label="Camera"
          value={draft.values.camera ?? ''}
          clearable
          clearLabel="—"
          options={CAMERAS}
          onChange={(camera) => setDraft({ ...draft, values: { ...draft.values, camera } })}
        />
      </FieldGroup>
      <Field label="Field notes">
        <Textarea rows={3} value={draft.values.notes ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, notes: e.target.value } })} />
      </Field>
    </div>
  );
}

export function UrbexView({
  kit,
  data,
  persist,
  onLogEntry,
  onSaveEntry,
  onRemoveEntry,
  laneBanner,
  navigateView,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const blankSpot = (): KitItem => ({ id: newKitId('item'), collection: 'spots', values: { status: 'Scouting' }, createdAt: new Date().toISOString() });
  const blankExp = (spot = ''): KitEntry => ({ id: newKitId('entry'), date: today, values: spot ? { spot } : {} });
  const [spotDraft, setSpotDraft] = useState<KitItem>(blankSpot);
  const [expDraft, setExpDraft] = useState<KitEntry>(() => blankExp());
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [openSpotId, setOpenSpotId] = useState<string | null>(null);
  const [openExpId, setOpenExpId] = useState<string | null>(null);

  const spots = useMemo(() => data.items.filter((i) => i.collection === 'spots'), [data.items]);
  const filteredSpots = useMemo(() => {
    const q = query.trim().toLowerCase();
    return spots.filter((spot) => {
      if (statusFilter !== 'All' && spot.values.status !== statusFilter) return false;
      if (!q) return true;
      return `${spot.values.name ?? ''} ${spot.values.area ?? ''} ${spot.values.access ?? ''}`.toLowerCase().includes(q);
    });
  }, [spots, statusFilter, query]);

  const expeditions = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );
  const openSpot = spots.find((s) => s.id === openSpotId) ?? null;
  const openExp = expeditions.find((e) => e.id === openExpId) ?? null;

  const addSpot = () => {
    const values = cleanValues(spotDraft.values);
    if (!values.name) return;
    if (persist((cur) => ({ ...cur, items: [...cur.items, { ...spotDraft, values }] }))) setSpotDraft(blankSpot());
  };

  const logExp = () => {
    const values = cleanValues(expDraft.values);
    if (onLogEntry({ ...expDraft, values })) setExpDraft(blankExp());
  };

  return (
    <ViewShell
      title={kit.title}
      icon={Building2}
      subtitle="Private spot dossiers, hazard checklists, and field expedition logs."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {navigateView && (
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('hobby-film-photography')}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Film photography
            </Button>
          )}
          <PopoverEditor title="Add spot">
            <SpotForm draft={spotDraft} setDraft={setSpotDraft} />
            <Button onClick={addSpot} disabled={!spotDraft.values.name?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Add spot
            </Button>
          </PopoverEditor>
          <PopoverEditor title="Log expedition">
            <ExpeditionForm draft={expDraft} setDraft={setExpDraft} />
            <Button onClick={logExp} disabled={!expDraft.date}>
              <Plus className="size-4" aria-hidden="true" />
              Log expedition
            </Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Left: Private Spot Dossiers */}
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1">
                {['All', ...SPOT_STATUSES].map((status) => {
                  const count = status === 'All' ? spots.length : spots.filter((s) => s.values.status === status).length;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs transition-colors',
                        statusFilter === status
                          ? 'bg-primary/15 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                      )}
                    >
                      {status} <span className="ml-1 tabular-nums opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="ml-auto w-52">
                <SearchInput value={query} onChange={setQuery} label="Search spots" />
              </div>
            </div>

            {filteredSpots.length === 0 ? (
              <EmptyPanel title="No spots match" description="Add a scouting location with private coordinates and access notes." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {filteredSpots.map((spot) => {
                  const showCoords = Boolean(revealed[spot.id]);
                  return (
                    <article key={spot.id} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <button type="button" onClick={() => setOpenSpotId(spot.id)} className="min-w-0 text-left">
                          <h4 className="truncate text-sm font-semibold hover:text-primary">{spot.values.name}</h4>
                          {spot.values.area && (
                            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                              <MapPin className="size-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">{spot.values.area}</span>
                            </p>
                          )}
                        </button>
                        <Badge
                          variant={spot.values.status === 'Visited' ? 'success' : spot.values.status === 'Demolished / closed' ? 'destructive' : 'outline'}
                          className="shrink-0 text-xxs"
                        >
                          {spot.values.status || 'Scouting'}
                        </Badge>
                      </div>

                      {spot.values.coordinates && (
                        <div className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2.5 py-1 text-xs">
                          <span className="truncate font-mono text-xxs text-muted-foreground">
                            {showCoords ? spot.values.coordinates : '••.••••, ••.•••• (private)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setRevealed((prev) => ({ ...prev, [spot.id]: !showCoords }))}
                            className="inline-flex items-center gap-1 text-xxs text-primary hover:underline"
                          >
                            {showCoords ? <EyeOff className="size-3" aria-hidden="true" /> : <Eye className="size-3" aria-hidden="true" />}
                            {showCoords ? 'Hide' : 'Reveal'}
                          </button>
                        </div>
                      )}

                      {spot.values.access && (
                        <p className="line-clamp-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                          <span>{spot.values.access}</span>
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right: Field Expedition Log */}
          <aside className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Compass className="size-3.5 text-primary" aria-hidden="true" />
              Field Expeditions ({expeditions.length})
            </h3>
            {expeditions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                No field expeditions logged yet.
              </div>
            ) : (
              <ol className="space-y-2">
                {expeditions.slice(0, 30).map((exp) => (
                  <li key={exp.id}>
                    <button
                      type="button"
                      onClick={() => setOpenExpId(exp.id)}
                      className="flex w-full flex-col gap-1 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{exp.values.spot || 'Expedition'}</span>
                        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{exp.date}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xxs text-muted-foreground">
                        {exp.values.camera && exp.values.camera !== 'None' && (
                          <span className="inline-flex items-center gap-1">
                            <Camera className="size-3" aria-hidden="true" />
                            {exp.values.camera}
                          </span>
                        )}
                        {exp.values.companions && <span>with {exp.values.companions}</span>}
                        {exp.minutes && <span>{exp.minutes} min</span>}
                      </div>
                      {exp.values.notes && <p className="line-clamp-2 text-xs text-muted-foreground">{exp.values.notes}</p>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </aside>
        </div>

        <RecordSheet
          record={openSpot}
          onClose={() => setOpenSpotId(null)}
          title={openSpot?.values.name || 'Spot'}
          renderEdit={(current, setCurrent) => <SpotForm draft={current} setDraft={setCurrent} />}
          onSave={(next) =>
            persist((cur) => ({
              ...cur,
              items: cur.items.map((i) => (i.id === next.id ? { ...next, values: cleanValues(next.values) } : i)),
            }))
          }
          actions={
            openSpot && (
              <ConfirmDelete
                itemName={openSpot.values.name || 'spot'}
                itemLabel="spot"
                onDelete={() => {
                  persist((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== openSpot.id) }));
                  setOpenSpotId(null);
                }}
              />
            )
          }
        >
          {openSpot && (
            <FactGrid>
              <Fact label="Area" value={openSpot.values.area} />
              <Fact label="Status" value={openSpot.values.status} />
              <Fact label="Coordinates" value={openSpot.values.coordinates} wide />
              <Fact label="Access & hazards" value={openSpot.values.access} wide />
            </FactGrid>
          )}
        </RecordSheet>

        <RecordSheet
          record={openExp}
          onClose={() => setOpenExpId(null)}
          title={openExp ? `${openExp.values.spot || 'Expedition'} · ${openExp.date}` : ''}
          renderEdit={(current, setCurrent) => <ExpeditionForm draft={current} setDraft={setCurrent} />}
          onSave={(next) => onSaveEntry({ ...next, values: cleanValues(next.values) })}
          actions={
            openExp && (
              <ConfirmDelete
                itemName={`expedition of ${openExp.date}`}
                itemLabel="expedition"
                consequence="Its Hobby Studio session is removed too."
                onDelete={() => {
                  onRemoveEntry(openExp);
                  setOpenExpId(null);
                }}
              />
            )
          }
        >
          {openExp && (
            <FactGrid>
              <Fact label="Spot" value={openExp.values.spot} />
              <Fact label="With" value={openExp.values.companions} />
              <Fact label="Camera" value={openExp.values.camera} />
              <Fact label="Minutes" value={openExp.minutes !== undefined ? String(openExp.minutes) : undefined} />
              <Fact label="Field notes" value={openExp.values.notes} wide />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}
