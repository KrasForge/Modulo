import { useMemo, useState } from 'react';
import { ArrowUpRight, Calculator, Dumbbell, Flame, Plus, Trophy } from 'lucide-react';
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
import { ActivityHeatmap, TrendChart } from '../KitWidgets';
import { isoDate } from '../planner';
import {
  computeMetric,
  computeRecords,
  entryNumbers,
  estimatedOneRepMax,
  newKitId,
  type HobbyKit,
  type KitData,
  type KitEntry,
} from '../hobbyKits';

export interface BespokeKitViewProps {
  kit: HobbyKit;
  data: KitData;
  persist: (update: (current: KitData) => KitData) => boolean;
  onLogEntry: (entry: KitEntry) => boolean;
  onSaveEntry: (entry: KitEntry) => boolean;
  onRemoveEntry: (entry: KitEntry) => void;
  laneBanner?: React.ReactNode;
  navigateView?: (view: string) => void;
}

const LIFTS = [
  'Trap bar deadlift',
  'Leg press',
  'Row',
  'Lat pulldown',
  'DB bench press',
  'DB shoulder press',
  'Squat',
  'Bench press',
  'Other',
] as const;

const PLATES_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;

function platesPerSide(totalKg: number, barKg = 20): number[] {
  let remaining = Math.max(0, (totalKg - barKg) / 2);
  const out: number[] = [];
  for (const plate of PLATES_KG) {
    while (remaining + 0.001 >= plate) {
      out.push(plate);
      remaining -= plate;
    }
  }
  return out;
}

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

function TopSetForm({ draft, setDraft }: { draft: KitEntry; setDraft: (next: KitEntry) => void }) {
  const weight = Number(draft.values.weight || 0);
  const reps = Number(draft.values.reps || 0);
  const preview1rm = weight > 0 && reps > 0 ? estimatedOneRepMax(weight, reps) : undefined;
  return (
    <div className="space-y-3">
      <FieldGroup legend="Top set" columns={2}>
        <Field label="Date">
          <Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
        </Field>
        <Choice
          label="Lift"
          value={draft.values.lift ?? ''}
          clearable
          clearLabel="—"
          placeholder="Select lift"
          options={LIFTS}
          onChange={(lift) => setDraft({ ...draft, values: { ...draft.values, lift } })}
        />
        <Field label="Weight (kg)">
          <Input
            inputMode="decimal"
            value={draft.values.weight ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, weight: e.target.value } })}
            placeholder="135"
          />
        </Field>
        <Field label="Reps">
          <Input
            inputMode="numeric"
            value={draft.values.reps ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, reps: e.target.value } })}
            placeholder="5"
          />
        </Field>
        <Field label="Sets">
          <Input
            inputMode="numeric"
            value={draft.values.sets ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, sets: e.target.value } })}
            placeholder="3"
          />
        </Field>
        <Field label="RPE">
          <Input
            inputMode="decimal"
            value={draft.values.rpe ?? ''}
            onChange={(e) => setDraft({ ...draft, values: { ...draft.values, rpe: e.target.value } })}
            placeholder="8.5"
          />
        </Field>
      </FieldGroup>
      {preview1rm !== undefined && (
        <p className="rounded-md bg-primary/10 px-3 py-1.5 text-xs text-foreground">
          Estimated 1RM (Epley): <span className="font-semibold tabular-nums text-primary">{preview1rm} kg</span>
        </p>
      )}
      <Field label="Notes">
        <Textarea
          rows={2}
          value={draft.notes ?? ''}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value || undefined })}
          placeholder="Bar speed, cue, form notes…"
        />
      </Field>
    </div>
  );
}

export function WeightliftingView({
  kit,
  data,
  onLogEntry,
  onSaveEntry,
  onRemoveEntry,
  laneBanner,
  navigateView,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const blank = (lift = ''): KitEntry => ({ id: newKitId('entry'), date: today, values: lift ? { lift } : {} });
  const [draft, setDraft] = useState<KitEntry>(() => blank());
  const [selectedLift, setSelectedLift] = useState<string>('All');
  const [openId, setOpenId] = useState<string | null>(null);
  const [calcTarget, setCalcTarget] = useState('100');
  const [calcBar, setCalcBar] = useState('20');

  const entries = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );
  const filtered = useMemo(
    () => (selectedLift === 'All' ? entries : entries.filter((e) => e.values.lift === selectedLift)),
    [entries, selectedLift],
  );

  const fiveRmRecords = useMemo(() => computeRecords(kit, data, kit.records![0]), [kit, data]);
  const oneRmRecords = useMemo(() => computeRecords(kit, data, kit.records![1]), [kit, data]);
  const oneRmByLift = useMemo(() => new Map(oneRmRecords.map((r) => [r.group, r])), [oneRmRecords]);
  const fiveRmByLift = useMemo(() => new Map(fiveRmRecords.map((r) => [r.group, r])), [fiveRmRecords]);

  const liftsPresent = useMemo(() => {
    const set = new Set(entries.map((e) => e.values.lift).filter(Boolean));
    return [...set];
  }, [entries]);

  const trendLift = selectedLift !== 'All' ? selectedLift : liftsPresent[0];
  const trendPoints = useMemo(() => {
    if (!trendLift) return [];
    return [...entries]
      .filter((e) => e.values.lift === trendLift)
      .reverse()
      .map((e) => ({ date: e.date, value: entryNumbers(kit, e).e1rm }))
      .filter((p): p is { date: string; value: number } => Number.isFinite(p.value));
  }, [entries, kit, trendLift]);

  const trainingDays = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of data.entries) map.set(entry.date, (map.get(entry.date) ?? 0) + 1);
    return map;
  }, [data.entries]);

  const stats = useMemo(() => kit.metrics.map((m) => computeMetric(kit, data, m, today)), [kit, data, today]);
  const open = data.entries.find((e) => e.id === openId) ?? null;

  const targetKg = Number(calcTarget) || 0;
  const barKg = Number(calcBar) || 20;
  const sidePlates = platesPerSide(targetKg, barKg);
  const warmups = targetKg > barKg ? [0.5, 0.7, 0.85].map((pct) => Math.round((targetKg * pct) / 2.5) * 2.5) : [];

  const submit = () => {
    const values = cleanValues(draft.values);
    if (onLogEntry({ ...draft, values })) setDraft(blank(selectedLift !== 'All' ? selectedLift : ''));
  };

  return (
    <ViewShell
      title={kit.title}
      icon={Dumbbell}
      subtitle="Strength progression, 5RM & Epley 1RM PRs, and barbell plate loading."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {navigateView && (
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('workout-planner')}>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Workout planner
            </Button>
          )}
          <PopoverEditor title="Log top set">
            <TopSetForm draft={draft} setDraft={setDraft} />
            <Button onClick={submit} disabled={!draft.date}>
              <Plus className="size-4" aria-hidden="true" />
              Log top set
            </Button>
          </PopoverEditor>
        </div>
      }
    >
      <div className="space-y-5">
        {laneBanner}

        {/* Strength KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-lg border border-border bg-card/60 px-3.5 py-2.5">
              <p className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">{stat.label}</p>
              <p className="mt-0.5 text-xl font-semibold tabular-nums">{stat.value}</p>
            </div>
          ))}
          <div className="rounded-lg border border-border bg-card/60 px-3.5 py-2.5">
            <p className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Tracked lifts</p>
            <p className="mt-0.5 text-xl font-semibold tabular-nums">{liftsPresent.length}</p>
          </div>
        </div>

        {/* Main 2-column strength workbench */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-5">
            {/* Personal Records: 5RM & Est. 1RM Cards */}
            <section aria-label="5RM strength records" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Trophy className="size-3.5 text-primary" aria-hidden="true" />
                  5RM &amp; Estimated 1RM Records
                </h3>
                {selectedLift !== 'All' && (
                  <button
                    type="button"
                    onClick={() => setSelectedLift('All')}
                    className="text-xs text-primary hover:underline"
                  >
                    Show all lifts
                  </button>
                )}
              </div>
              {fiveRmRecords.length === 0 && oneRmRecords.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  Log your first top set to populate your 5RM and estimated 1RM strength board.
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {[...new Set([...fiveRmByLift.keys(), ...oneRmByLift.keys()])].map((lift) => {
                    const r5 = fiveRmByLift.get(lift);
                    const r1 = oneRmByLift.get(lift);
                    const active = selectedLift === lift;
                    return (
                      <button
                        key={lift}
                        type="button"
                        onClick={() => setSelectedLift(active ? 'All' : lift)}
                        className={cn(
                          'flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
                          active
                            ? 'border-primary bg-primary/10'
                            : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30',
                        )}
                      >
                        <span className="truncate text-xs font-medium text-muted-foreground">{lift}</span>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-lg font-semibold tabular-nums text-foreground">
                            {r5 ? r5.formatted : r1?.formatted}
                          </span>
                          {r5 && <Badge variant="outline" className="text-xxs">5RM</Badge>}
                        </div>
                        <div className="flex items-center justify-between text-xxs text-muted-foreground">
                          <span>{r1 ? `e1RM ${r1.formatted}` : ''}</span>
                          <span className="tabular-nums">{(r5 ?? r1)?.date}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Lift Progression Chart (only when there are >= 2 data points) */}
            {trendLift && trendPoints.length >= 2 && (
              <section className="rounded-lg border border-border bg-card p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Estimated 1RM progression · {trendLift}
                  </h3>
                  <span className="text-xxs tabular-nums text-muted-foreground">{trendPoints.length} sessions</span>
                </div>
                <TrendChart points={trendPoints} label={`${trendLift} e1RM`} unit="kg" />
              </section>
            )}

            {/* Top-Set Ledger */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Session Log {selectedLift !== 'All' ? `· ${selectedLift}` : ''}
                </h3>
                {liftsPresent.length > 1 && (
                  <div className="flex flex-wrap gap-1">
                    {['All', ...liftsPresent].map((lift) => (
                      <button
                        key={lift}
                        type="button"
                        onClick={() => setSelectedLift(lift)}
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs transition-colors',
                          selectedLift === lift
                            ? 'bg-primary/15 font-medium text-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                        )}
                      >
                        {lift}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {filtered.length === 0 ? (
                <EmptyPanel title="No top sets logged yet" description="Use “Log top set” above to record weight, reps, sets, and RPE." />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border bg-card">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border bg-muted/30 text-xxs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium">Lift</th>
                        <th className="px-3 py-2 font-medium">Top set</th>
                        <th className="px-3 py-2 font-medium">Sets</th>
                        <th className="px-3 py-2 font-medium">RPE</th>
                        <th className="px-3 py-2 text-right font-medium">Est. 1RM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filtered.slice(0, 50).map((entry) => {
                        const nums = entryNumbers(kit, entry);
                        return (
                          <tr
                            key={entry.id}
                            onClick={() => setOpenId(entry.id)}
                            className="cursor-pointer transition-colors hover:bg-muted/40"
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{entry.date}</td>
                            <td className="px-3 py-2 font-medium">{entry.values.lift || 'Top set'}</td>
                            <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                              {entry.values.weight ? `${entry.values.weight} kg` : '—'}
                              {entry.values.reps ? ` × ${entry.values.reps}` : ''}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-muted-foreground">{entry.values.sets || '—'}</td>
                            <td className="px-3 py-2 tabular-nums text-muted-foreground">{entry.values.rpe || '—'}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-primary">
                              {Number.isFinite(nums.e1rm) ? `${nums.e1rm} kg` : '—'}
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

          {/* Right Rail: Barbell Plate & Warmup Calculator + Training Heatmap */}
          <aside className="space-y-4">
            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Calculator className="size-3.5 text-primary" aria-hidden="true" />
                Plate &amp; Warmup Calculator
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xxs text-muted-foreground">
                  Target (kg)
                  <Input inputMode="decimal" value={calcTarget} onChange={(e) => setCalcTarget(e.target.value)} className="h-8 text-sm" />
                </label>
                <label className="space-y-1 text-xxs text-muted-foreground">
                  Bar (kg)
                  <Input inputMode="decimal" value={calcBar} onChange={(e) => setCalcBar(e.target.value)} className="h-8 text-sm" />
                </label>
              </div>
              <div className="space-y-1.5 rounded-md bg-muted/40 p-2.5">
                <p className="text-xxs font-medium text-muted-foreground">Per side</p>
                {sidePlates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Empty bar ({barKg} kg)</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {sidePlates.map((plate, i) => (
                      <Badge key={`${plate}-${i}`} variant="secondary" className="tabular-nums">
                        {plate} kg
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              {warmups.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xxs font-medium text-muted-foreground">Warmup ramp</p>
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    {warmups.map((kg, idx) => (
                      <div key={idx} className="rounded border border-border px-2 py-1.5">
                        <p className="text-xxs text-muted-foreground">{['50% × 8', '70% × 5', '85% × 2'][idx]}</p>
                        <p className="text-xs font-semibold tabular-nums">{kg} kg</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {entries.length > 0 && (
              <section className="space-y-2 rounded-lg border border-border bg-card p-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Flame className="size-3.5 text-primary" aria-hidden="true" />
                  Training Cadence
                </h3>
                <ActivityHeatmap days={trainingDays} today={today} weeks={16} label="Training days" />
              </section>
            )}
          </aside>
        </div>

        <RecordSheet
          record={open}
          onClose={() => setOpenId(null)}
          title={open ? `${open.values.lift || 'Top set'} · ${open.date}` : ''}
          renderEdit={(current, setCurrent) => <TopSetForm draft={current} setDraft={setCurrent} />}
          onSave={(next) => onSaveEntry({ ...next, values: cleanValues(next.values) })}
          actions={
            open && (
              <ConfirmDelete
                itemName={`${open.values.lift || 'top set'} of ${open.date}`}
                itemLabel="top set"
                consequence="Its Hobby Studio session is removed too."
                onDelete={() => {
                  onRemoveEntry(open);
                  setOpenId(null);
                }}
              />
            )
          }
        >
          {open && (
            <FactGrid>
              <Fact label="Lift" value={open.values.lift} />
              <Fact label="Weight" value={open.values.weight ? `${open.values.weight} kg` : undefined} />
              <Fact label="Reps" value={open.values.reps} />
              <Fact label="Sets" value={open.values.sets} />
              <Fact label="RPE" value={open.values.rpe} />
              <Fact
                label="Estimated 1RM"
                value={Number.isFinite(entryNumbers(kit, open).e1rm) ? `${entryNumbers(kit, open).e1rm} kg` : undefined}
              />
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
          )}
        </RecordSheet>
      </div>
    </ViewShell>
  );
}
