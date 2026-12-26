import { useMemo, useState } from 'react';
import { ArrowUpRight, Flag, Footprints, Gauge, Plus, Timer } from 'lucide-react';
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
import { TrendChart } from '../KitWidgets';
import { addDays, isoDate } from '../planner';
import {
  computeMetric,
  computeRecords,
  entryNumbers,
  formatSeconds,
  newKitId,
  parseDuration,
  type KitEntry,
  type KitItem,
} from '../hobbyKits';
import type { BespokeKitViewProps } from './WeightliftingView';

const RUN_TYPES = ['Easy', 'Long', 'Tempo', 'Intervals', 'Race'] as const;
const RACE_DISTANCES = ['5k', '10k', 'Half marathon', 'Marathon', 'Other'] as const;
const RACE_STATUSES = ['Planned', 'Registered', 'Done'] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

const weekOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

function daysUntil(targetDate: string | undefined, today: string): number | undefined {
  if (!targetDate) return undefined;
  const diff = Math.round((Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(diff) ? diff : undefined;
}

function RunForm({ draft, setDraft }: { draft: KitEntry; setDraft: (next: KitEntry) => void }) {
  const dist = Number((draft.values.distance ?? '').replace(',', '.'));
  const sec = parseDuration(draft.values.time);
  const pacePreview = dist > 0 && sec ? `${formatSeconds(sec / dist)} /km` : undefined;
  return (
    <div className="space-y-3">
      <FieldGroup legend="Run" columns={2}>
        <Field label="Date">
          <Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
        </Field>
        <Choice
          label="Type"
          value={draft.values.type ?? ''}
          clearable
          clearLabel="—"
          placeholder="Select type"
          options={RUN_TYPES}
          onChange={(type) => setDraft({ ...draft, values: { ...draft.values, type } })}
        />
        <Field label="Distance (km)">
          <Input
            inputMode="decimal"
            value={draft.values.distance ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, distance: e.target.value } })}
            placeholder="10.0"
          />
        </Field>
        <Field label="Time" hint="h:mm:ss or mm:ss">
          <Input
            value={draft.values.time ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, time: e.target.value } })}
            placeholder="48:30"
          />
        </Field>
        <Field label="Avg heart rate (bpm)">
          <Input
            inputMode="numeric"
            value={draft.values.hr ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, hr: e.target.value } })}
            placeholder="152"
          />
        </Field>
      </FieldGroup>
      {pacePreview && (
        <p className="rounded-md bg-primary/10 px-3 py-1.5 text-xs text-foreground">
          Computed pace: <span className="font-semibold tabular-nums text-primary">{pacePreview}</span>
        </p>
      )}
      <Field label="Notes">
        <Textarea
          rows={2}
          value={draft.notes ?? ''}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value || undefined })}
          placeholder="Route, weather, how legs felt…"
        />
      </Field>
    </div>
  );
}

function RaceForm({ draft, setDraft }: { draft: KitItem; setDraft: (next: KitItem) => void }) {
  return (
    <FieldGroup legend="Race" columns={2}>
      <Field label="Race">
        <Input value={draft.values.name ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, name: e.target.value } })} placeholder="Berlin Half Marathon" />
      </Field>
      <Field label="Date">
        <Input type="date" value={draft.values.date ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, date: e.target.value } })} />
      </Field>
      <Choice
        label="Distance"
        value={draft.values.distance ?? ''}
        clearable
        clearLabel="—"
        options={RACE_DISTANCES}
        onChange={(distance) => setDraft({ ...draft, values: { ...draft.values, distance } })}
      />
      <Choice
        label="Status"
        value={draft.values.status ?? 'Planned'}
        options={RACE_STATUSES}
        onChange={(status) => setDraft({ ...draft, values: { ...draft.values, status } })}
      />
      <Field label="Goal time">
        <Input value={draft.values.goal ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, goal: e.target.value } })} placeholder="1:40:00" />
      </Field>
      <Field label="Result">
        <Input value={draft.values.result ?? ''} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, result: e.target.value } })} placeholder="1:38:42" />
      </Field>
    </FieldGroup>
  );
}

export function RunningView({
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
  const blankRun = (): KitEntry => ({ id: newKitId('entry'), date: today, values: { type: 'Easy' } });
  const blankRace = (): KitItem => ({ id: newKitId('item'), collection: 'races', values: { status: 'Planned' }, createdAt: new Date().toISOString() });
  const [runDraft, setRunDraft] = useState<KitEntry>(blankRun);
  const [raceDraft, setRaceDraft] = useState<KitItem>(blankRace);
  const [typeFilter, setTypeFilter] = useState<string>('All');
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [openRaceId, setOpenRaceId] = useState<string | null>(null);
  const [paceInput, setPaceInput] = useState('5:00');

  const entries = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );
  const filteredRuns = useMemo(
    () => (typeFilter === 'All' ? entries : entries.filter((e) => e.values.type === typeFilter)),
    [entries, typeFilter],
  );
  const races = useMemo(
    () =>
      data.items
        .filter((i) => i.collection === 'races')
        .sort((a, b) => (a.values.date ?? '9999').localeCompare(b.values.date ?? '9999')),
    [data.items],
  );
  const stats = useMemo(() => kit.metrics.map((m) => computeMetric(kit, data, m, today)), [kit, data, today]);
  const paceRecords = useMemo(() => computeRecords(kit, data, kit.records![0]), [kit, data]);

  const weeklyMileage = useMemo(() => {
    if (entries.length === 0) return [];
    const start = addDays(weekOf(today), -7 * 11);
    const totals = new Map<string, number>();
    for (let i = 0; i < 12; i += 1) totals.set(addDays(start, i * 7), 0);
    for (const entry of entries) {
      const w = weekOf(entry.date);
      const km = entryNumbers(kit, entry).distance ?? 0;
      if (totals.has(w)) totals.set(w, totals.get(w)! + km);
    }
    const pts = [...totals.entries()].map(([date, v]) => ({ date, value: Math.round(v * 10) / 10 }));
    return pts.every((p) => p.value === 0) ? [] : pts;
  }, [entries, kit, today]);

  const paceSeries = useMemo(
    () =>
      [...entries]
        .reverse()
        .map((e) => ({ date: e.date, value: entryNumbers(kit, e).pace }))
        .filter((p): p is { date: string; value: number } => Number.isFinite(p.value))
        .slice(-30),
    [entries, kit],
  );

  const paceSec = parseDuration(paceInput);
  const splits = paceSec
    ? [
        { label: '5k', time: formatSeconds(paceSec * 5) },
        { label: '10k', time: formatSeconds(paceSec * 10) },
        { label: 'Half', time: formatSeconds(paceSec * 21.0975) },
        { label: 'Marathon', time: formatSeconds(paceSec * 42.195) },
      ]
    : [];

  const openRun = data.entries.find((e) => e.id === openRunId) ?? null;
  const openRace = races.find((r) => r.id === openRaceId) ?? null;

  const submitRun = () => {
    const values = cleanValues(runDraft.values);
    if (onLogEntry({ ...runDraft, values })) setRunDraft(blankRun());
  };

  const addRace = () => {
    const values = cleanValues(raceDraft.values);
    if (!values.name) return;
    if (persist((cur) => ({ ...cur, items: [...cur.items, { ...raceDraft, values }] }))) setRaceDraft(blankRace());
  };

  return (
    <ViewShell
      title={kit.title}
      icon={Footprints}
      subtitle="Mileage, pace splits, heart rate, and race calendar."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {navigateView && (
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('workout-planner')}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Workout planner
            </Button>
          )}
          <PopoverEditor title="Log run">
            <RunForm draft={runDraft} setDraft={setRunDraft} />
            <Button onClick={submitRun} disabled={!runDraft.date}>
              <Plus className="size-4" aria-hidden="true" />
              Log run
            </Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        {/* Mileage & Pace KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-lg border border-border bg-card/60 px-3.5 py-2.5">
              <p className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">{stat.label}</p>
              <p className="mt-0.5 text-xl font-semibold tabular-nums">{stat.value}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
          {/* Left: Charts + Structured Run Log */}
          <div className="min-w-0 space-y-5">
            {(weeklyMileage.length >= 2 || paceSeries.length >= 2) && (
              <div className="grid gap-4 lg:grid-cols-2">
                {weeklyMileage.length >= 2 && (
                  <section className="rounded-lg border border-border bg-card p-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Weekly mileage</h3>
                    <TrendChart points={weeklyMileage} label="Kilometres per week" unit="km" bars />
                  </section>
                )}
                {paceSeries.length >= 2 && (
                  <section className="rounded-lg border border-border bg-card p-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pace trend (faster up)</h3>
                    <TrendChart points={paceSeries} label="Pace per run" format="pace" higherIsBetter={false} />
                  </section>
                )}
              </div>
            )}

            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Run Log</h3>
                <div className="flex flex-wrap gap-1">
                  {['All', ...RUN_TYPES].map((type) => (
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
              </div>
              {filteredRuns.length === 0 ? (
                <EmptyPanel title="No runs logged yet" description="Use “Log run” above to record distance, time, and average heart rate." />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border bg-card">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border bg-muted/30 text-xxs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 font-medium">Distance</th>
                        <th className="px-3 py-2 font-medium">Time</th>
                        <th className="px-3 py-2 font-medium">Pace</th>
                        <th className="px-3 py-2 text-right font-medium">Avg HR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredRuns.slice(0, 50).map((entry) => {
                        const pace = entryNumbers(kit, entry).pace;
                        return (
                          <tr
                            key={entry.id}
                            onClick={() => setOpenRunId(entry.id)}
                            className="cursor-pointer transition-colors hover:bg-muted/40"
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{entry.date}</td>
                            <td className="px-3 py-2">
                              <Badge variant={entry.values.type === 'Race' ? 'default' : 'outline'} className="text-xxs">
                                {entry.values.type || 'Run'}
                              </Badge>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 font-medium tabular-nums">
                              {entry.values.distance ? `${entry.values.distance} km` : '—'}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{entry.values.time || '—'}</td>
                            <td className="whitespace-nowrap px-3 py-2 font-medium tabular-nums text-primary">
                              {Number.isFinite(pace) ? `${formatSeconds(pace)} /km` : '—'}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                              {entry.values.hr ? `${entry.values.hr} bpm` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Right Rail: Race Countdown Calendar + Pace Split Calculator + Best Pace by Type */}
          <aside className="space-y-4">
            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Flag className="size-3.5 text-primary" aria-hidden="true" />
                  Races
                </h3>
                <PopoverEditor title="Add race">
                  <RaceForm draft={raceDraft} setDraft={setRaceDraft} />
                  <Button onClick={addRace} disabled={!raceDraft.values.name?.trim()}>
                    <Plus className="size-4" aria-hidden="true" />
                    Add race
                  </Button>
                </PopoverEditor>
              </div>
              {races.length === 0 ? (
                <p className="text-xs text-muted-foreground">Add a target 10k or half-marathon to track your countdown and goal time.</p>
              ) : (
                <ul className="space-y-2">
                  {races.map((race) => {
                    const left = daysUntil(race.values.date, today);
                    return (
                      <li key={race.id}>
                        <button
                          type="button"
                          onClick={() => setOpenRaceId(race.id)}
                          className="flex w-full flex-col gap-1 rounded-md border border-border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium">{race.values.name}</span>
                            {race.values.distance && <Badge variant="secondary" className="text-xxs">{race.values.distance}</Badge>}
                          </div>
                          <div className="flex items-center justify-between text-xxs text-muted-foreground">
                            <span>{race.values.date || 'TBD'}{race.values.goal ? ` · Goal ${race.values.goal}` : ''}</span>
                            {left !== undefined && race.values.status !== 'Done' && (
                              <span className="font-medium tabular-nums text-primary">
                                {left > 0 ? `in ${left}d` : left === 0 ? 'Today' : `${Math.abs(left)}d ago`}
                              </span>
                            )}
                            {race.values.result && <span className="font-medium tabular-nums text-success">{race.values.result}</span>}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Timer className="size-3.5 text-primary" aria-hidden="true" />
                Race Pace Splits
              </h3>
              <label className="block space-y-1 text-xxs text-muted-foreground">
                Target pace (mm:ss / km)
                <Input value={paceInput} onChange={(e) => setPaceInput(e.target.value)} placeholder="4:45" className="h-8 text-sm" />
              </label>
              {splits.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {splits.map((s) => (
                    <div key={s.label} className="rounded border border-border bg-muted/30 px-2.5 py-1.5">
                      <p className="text-xxs text-muted-foreground">{s.label}</p>
                      <p className="text-xs font-semibold tabular-nums">{s.time}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {paceRecords.length > 0 && (
              <section className="space-y-2 rounded-lg border border-border bg-card p-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Gauge className="size-3.5 text-primary" aria-hidden="true" />
                  Best Pace by Type
                </h3>
                <ul className="divide-y divide-border text-xs">
                  {paceRecords.map((row) => (
                    <li key={row.group} className="flex items-center justify-between py-1.5">
                      <span className="font-medium">{row.group}</span>
                      <span className="tabular-nums text-primary">{row.formatted}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>

        <RecordSheet
          record={openRun}
          onClose={() => setOpenRunId(null)}
          title={openRun ? `${openRun.values.type || 'Run'} · ${openRun.date}` : ''}
          renderEdit={(current, setCurrent) => <RunForm draft={current} setDraft={setCurrent} />}
          onSave={(next) => onSaveEntry({ ...next, values: cleanValues(next.values) })}
          actions={
            openRun && (
              <ConfirmDelete
                itemName={`run of ${openRun.date}`}
                itemLabel="run"
                consequence="Its Hobby Studio session is removed too."
                onDelete={() => {
                  onRemoveEntry(openRun);
                  setOpenRunId(null);
                }}
              />
            )
          }
        >
          {openRun && (
            <FactGrid>
              <Fact label="Type" value={openRun.values.type} />
              <Fact label="Distance" value={openRun.values.distance ? `${openRun.values.distance} km` : undefined} />
              <Fact label="Time" value={openRun.values.time} />
              <Fact label="Pace" value={Number.isFinite(entryNumbers(kit, openRun).pace) ? `${formatSeconds(entryNumbers(kit, openRun).pace)} /km` : undefined} />
              <Fact label="Avg HR" value={openRun.values.hr ? `${openRun.values.hr} bpm` : undefined} />
              <Fact label="Notes" value={openRun.notes} wide />
            </FactGrid>
          )}
        </RecordSheet>

        <RecordSheet
          record={openRace}
          onClose={() => setOpenRaceId(null)}
          title={openRace?.values.name || 'Race'}
          renderEdit={(current, setCurrent) => <RaceForm draft={current} setDraft={setCurrent} />}
          onSave={(next) =>
            persist((cur) => ({
              ...cur,
              items: cur.items.map((i) => (i.id === next.id ? { ...next, values: cleanValues(next.values) } : i)),
            }))
          }
          actions={
            openRace && (
              <ConfirmDelete
                itemName={openRace.values.name || 'race'}
                itemLabel="race"
                onDelete={() => {
                  persist((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== openRace.id) }));
                  setOpenRaceId(null);
                }}
              />
            )
          }
        >
          {openRace && (
            <FactGrid>
              <Fact label="Date" value={openRace.values.date} />
              <Fact label="Distance" value={openRace.values.distance} />
              <Fact label="Status" value={openRace.values.status} />
              <Fact label="Goal time" value={openRace.values.goal} />
              <Fact label="Result" value={openRace.values.result} />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}
