import { useMemo, useState } from 'react';
import { AlertTriangle, AudioWaveform, Plus, Trophy } from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  RecordSheet,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { TrendChart } from '../KitWidgets';
import { isoDate } from '../planner';
import {
  computeMetric,
  computeRecords,
  computeRegressions,
  entryNumbers,
  newKitId,
  type KitEntry,
  type KitItem,
} from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

const PROJECTS = ['Tessera', 'RADIAN/Courant', 'Other'] as const;
const MILESTONE_STATUSES = ['Queued', 'In progress', 'Done'] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

export function AudioDspView({
  kit,
  data,
  persist,
  onLogEntry,
  onSaveEntry,
  onRemoveEntry,
  laneBanner,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const [projectFilter, setProjectFilter] = useState<string>('All');
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [openMilestoneId, setOpenMilestoneId] = useState<string | null>(null);

  const blankRun = (): KitEntry => ({
    id: newKitId('entry'),
    date: today,
    values: { project: 'Tessera', sampleRate: '48000', blockSize: '64' },
  });
  const blankMilestone = (): KitItem => ({
    id: newKitId('item'),
    collection: 'milestones',
    values: { status: 'Queued' },
    createdAt: new Date().toISOString(),
  });

  const [runDraft, setRunDraft] = useState<KitEntry>(blankRun);
  const [milestoneDraft, setMilestoneDraft] = useState<KitItem>(blankMilestone);

  const entries = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );
  const visibleRuns = useMemo(
    () => (projectFilter === 'All' ? entries : entries.filter((e) => e.values.project === projectFilter)),
    [entries, projectFilter],
  );

  const milestones = useMemo(
    () => data.items.filter((i) => i.collection === 'milestones'),
    [data.items],
  );

  const regressions = useMemo(
    () =>
      computeRegressions(kit, data, { field: 'cycles', groupBy: 'kernel', mode: 'min', threshold: 5 }).filter(
        (r) => r.regressed,
      ),
    [kit, data],
  );

  const bestByKernel = useMemo(
    () =>
      kit.records?.[0]
        ? computeRecords(kit, data, kit.records[0])
        : [],
    [kit, data],
  );

  const cpuTrend = useMemo(
    () =>
      [...visibleRuns]
        .reverse()
        .map((e) => ({ date: e.date, value: entryNumbers(kit, e).cpu }))
        .filter((p): p is { date: string; value: number } => p.value !== undefined && Number.isFinite(p.value))
        .slice(-30),
    [kit, visibleRuns],
  );

  const bestCyclesMetric = computeMetric(kit, data, kit.metrics[1], today);
  const latestCpuMetric = computeMetric(kit, data, kit.metrics[2], today);
  const runsThisMonth = computeMetric(kit, data, kit.metrics[0], today);

  const openRun = entries.find((e) => e.id === openRunId) ?? null;
  const openMilestone = milestones.find((m) => m.id === openMilestoneId) ?? null;

  const logRun = () => {
    if (!runDraft.date || !runDraft.values.kernel?.trim()) return;
    if (onLogEntry({ ...runDraft, values: cleanValues(runDraft.values) })) {
      setRunDraft(blankRun());
    }
  };

  const addMilestone = () => {
    const values = cleanValues(milestoneDraft.values);
    if (!values.title) return;
    if (persist((current) => ({ ...current, items: [...current.items, { ...milestoneDraft, values }] }))) {
      setMilestoneDraft(blankMilestone());
    }
  };

  const cycleMilestone = (m: KitItem) => {
    const idx = MILESTONE_STATUSES.indexOf((m.values.status ?? 'Queued') as (typeof MILESTONE_STATUSES)[number]);
    const next = MILESTONE_STATUSES[(idx + 1) % MILESTONE_STATUSES.length];
    persist((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === m.id ? { ...item, values: { ...item.values, status: next } } : item,
      ),
    }));
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Calm h-12 toolbar */}
      <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Filter benchmarks by project"
          className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {(['All', ...PROJECTS] as const).map((proj) => (
            <button
              key={proj}
              type="button"
              role="tab"
              aria-selected={projectFilter === proj}
              onClick={() => setProjectFilter(proj)}
              className={cn(
                'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                projectFilter === proj
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {proj}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <PopoverEditor title="Add milestone">
            <FieldGroup legend="DSP milestone" columns={2}>
              <Field label="Title" className="sm:col-span-2">
                <Input
                  value={milestoneDraft.values.title ?? ''}
                  onChange={(e) =>
                    setMilestoneDraft({
                      ...milestoneDraft,
                      values: { ...milestoneDraft.values, title: e.target.value },
                    })
                  }
                  placeholder="SIMD biquad cascade < 12 cyc/sample"
                />
              </Field>
              <Choice
                label="Status"
                value={milestoneDraft.values.status ?? 'Queued'}
                options={MILESTONE_STATUSES}
                onChange={(status) =>
                  setMilestoneDraft({ ...milestoneDraft, values: { ...milestoneDraft.values, status } })
                }
              />
              <Field label="Target">
                <Input
                  value={milestoneDraft.values.target ?? ''}
                  onChange={(e) =>
                    setMilestoneDraft({ ...milestoneDraft, values: { ...milestoneDraft.values, target: e.target.value } })
                  }
                  placeholder="STM32H7"
                />
              </Field>
            </FieldGroup>
            <Button onClick={addMilestone} disabled={!milestoneDraft.values.title?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Add milestone
            </Button>
          </PopoverEditor>

          <PopoverEditor title="Log benchmark">
            <FieldGroup legend="Benchmark run" columns={2}>
              <Field label="Date">
                <Input
                  type="date"
                  value={runDraft.date}
                  onChange={(e) => setRunDraft({ ...runDraft, date: e.target.value })}
                />
              </Field>
              <Choice
                label="Project"
                value={runDraft.values.project ?? 'Tessera'}
                options={PROJECTS}
                onChange={(project) => setRunDraft({ ...runDraft, values: { ...runDraft.values, project } })}
              />
              <Field label="Kernel">
                <Input
                  value={runDraft.values.kernel ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, kernel: e.target.value } })}
                  placeholder="biquad ×8, FDTD step…"
                />
              </Field>
              <Field label="Board / target">
                <Input
                  value={runDraft.values.board ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, board: e.target.value } })}
                  placeholder="STM32H7, Daisy Seed…"
                />
              </Field>
              <Field label="Block size (samples)">
                <Input
                  inputMode="numeric"
                  value={runDraft.values.blockSize ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, blockSize: e.target.value } })}
                />
              </Field>
              <Field label="Sample rate (Hz)">
                <Input
                  inputMode="numeric"
                  value={runDraft.values.sampleRate ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, sampleRate: e.target.value } })}
                />
              </Field>
              <Field label="Cycles / block">
                <Input
                  inputMode="decimal"
                  value={runDraft.values.cycles ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, cycles: e.target.value } })}
                />
              </Field>
              <Field label="CPU load (%)">
                <Input
                  inputMode="decimal"
                  value={runDraft.values.cpu ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, cpu: e.target.value } })}
                />
              </Field>
              <Field label="Latency (µs)">
                <Input
                  inputMode="decimal"
                  value={runDraft.values.latency ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, latency: e.target.value } })}
                />
              </Field>
              <Field label="Commit">
                <Input
                  value={runDraft.values.commit ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, values: { ...runDraft.values, commit: e.target.value } })}
                />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={runDraft.notes ?? ''}
                  onChange={(e) => setRunDraft({ ...runDraft, notes: e.target.value || undefined })}
                />
              </Field>
            </FieldGroup>
            <Button onClick={logRun} disabled={!runDraft.date || !runDraft.values.kernel?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Log benchmark
            </Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
          {laneBanner}

          {/* Clean Hero + 3 KPI cards */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Tessera · RADIAN / Courant
              </span>
              <h2 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">
                Audio DSP &amp; Synthesis
              </h2>
            </div>
            <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs tabular-nums text-muted-foreground">
              {runsThisMonth.value} runs this month
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Best cycles / sample
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {bestCyclesMetric.value}
              </div>
              {bestCyclesMetric.detail && (
                <div className="mt-0.5 text-xs text-muted-foreground">{bestCyclesMetric.detail}</div>
              )}
            </div>
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Latest CPU load
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {latestCpuMetric.value}
              </div>
              {latestCpuMetric.detail && (
                <div className="mt-0.5 text-xs text-muted-foreground">{latestCpuMetric.detail}</div>
              )}
            </div>
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Total benchmarks
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {visibleRuns.length}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {bestByKernel.length} kernel{bestByKernel.length === 1 ? '' : 's'} tracked
              </div>
            </div>
          </div>

          {regressions.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/5 p-3.5 text-xs">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <div className="space-y-1">
                <div className="font-medium text-warning">Performance regressions detected</div>
                <div className="text-muted-foreground">
                  {regressions.map((r) => `${r.group}: +${Math.round(r.change)}% cycles (best ${r.best} → ${r.latest})`).join(' · ')}
                </div>
              </div>
            </div>
          )}

          {/* 2-Column Workspace */}
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            {/* Left: Benchmark Runs Table + CPU Trend */}
            <div className="min-w-0 space-y-5">
              {cpuTrend.length > 1 && (
                <section className="space-y-2 rounded-xl border border-border bg-surface/50 p-4">
                  <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    CPU load per run (%)
                  </h3>
                  <TrendChart points={cpuTrend} label="CPU load" unit="%" higherIsBetter={false} />
                </section>
              )}

              <section className="overflow-hidden rounded-xl border border-border bg-surface/50">
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Benchmark runs
                  </h3>
                  <span className="text-xxs tabular-nums text-muted-foreground">
                    {visibleRuns.length} logged
                  </span>
                </div>
                {visibleRuns.length === 0 ? (
                  <div className="p-10 text-center">
                    <AudioWaveform className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
                    <p className="mt-2 text-sm font-medium text-foreground">No benchmark runs yet</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Log cycles, latency, and CPU load per DSP kernel and target board to catch regressions early.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-border text-left text-xxs uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2 font-medium">Kernel</th>
                          <th className="px-3 py-2 font-medium">Target</th>
                          <th className="px-3 py-2 text-right font-medium">Cyc / smp</th>
                          <th className="px-3 py-2 text-right font-medium">Latency</th>
                          <th className="px-3 py-2 text-right font-medium">CPU</th>
                          <th className="px-4 py-2 text-right font-medium">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {visibleRuns.slice(0, 30).map((run) => {
                          const nums = entryNumbers(kit, run);
                          return (
                            <tr
                              key={run.id}
                              onClick={() => setOpenRunId(run.id)}
                              className="cursor-pointer transition-colors hover:bg-surface"
                            >
                              <td className="px-4 py-2.5 font-medium text-foreground">
                                {run.values.kernel || 'Kernel'}
                                {run.values.commit && (
                                  <span className="ml-1.5 font-mono text-xxs text-muted-foreground">
                                    {run.values.commit.slice(0, 7)}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-muted-foreground">
                                {run.values.board || run.values.project || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-foreground">
                                {nums.cyclesPerSample !== undefined ? nums.cyclesPerSample : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                {run.values.latency ? `${run.values.latency} µs` : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-foreground">
                                {run.values.cpu ? `${run.values.cpu}%` : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono text-xxs text-muted-foreground">
                                {run.date}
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

            {/* Right: Best per Kernel + Milestones */}
            <aside className="space-y-5">
              {bestByKernel.length > 0 && (
                <section className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
                  <div className="flex items-center gap-1.5">
                    <Trophy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      Best per kernel
                    </h3>
                  </div>
                  <div className="divide-y divide-border/60">
                    {bestByKernel.map((row) => (
                      <div key={row.group} className="flex items-center justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{row.group}</div>
                          <div className="text-xxs text-muted-foreground">{row.date}</div>
                        </div>
                        <span className="shrink-0 font-mono font-semibold tabular-nums text-primary">
                          {row.formatted}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Milestones
                  </h3>
                  <span className="text-xxs tabular-nums text-muted-foreground">
                    {milestones.filter((m) => m.values.status === 'Done').length}/{milestones.length}
                  </span>
                </div>
                {milestones.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    No milestones yet.
                  </p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {milestones.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setOpenMilestoneId(m.id)}
                          className={cn(
                            'min-w-0 flex-1 truncate text-left font-medium hover:text-primary',
                            m.values.status === 'Done' ? 'line-through text-muted-foreground' : 'text-foreground',
                          )}
                        >
                          {m.values.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => cycleMilestone(m)}
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium',
                            m.values.status === 'Done'
                              ? 'bg-success/15 text-success'
                              : m.values.status === 'In progress'
                                ? 'bg-primary/15 text-primary'
                                : 'bg-surface-2 text-muted-foreground',
                          )}
                        >
                          {m.values.status ?? 'Queued'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </aside>
          </div>
        </div>
      </div>

      {/* Edit Run Sheet */}
      <RecordSheet
        record={openRun}
        onClose={() => setOpenRunId(null)}
        title={openRun ? `${openRun.values.kernel || 'Benchmark'} · ${openRun.date}` : ''}
        renderEdit={(current, setCurrent) => (
          <FieldGroup legend="Benchmark run" columns={2}>
            <Field label="Date">
              <Input type="date" value={current.date} onChange={(e) => setCurrent({ ...current, date: e.target.value })} />
            </Field>
            <Choice
              label="Project"
              value={current.values.project ?? 'Tessera'}
              options={PROJECTS}
              onChange={(project) => setCurrent({ ...current, values: { ...current.values, project } })}
            />
            <Field label="Kernel">
              <Input value={current.values.kernel ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, kernel: e.target.value } })} />
            </Field>
            <Field label="Board / target">
              <Input value={current.values.board ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, board: e.target.value } })} />
            </Field>
            <Field label="Cycles / block">
              <Input inputMode="decimal" value={current.values.cycles ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, cycles: e.target.value } })} />
            </Field>
            <Field label="CPU load (%)">
              <Input inputMode="decimal" value={current.values.cpu ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, cpu: e.target.value } })} />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <Textarea rows={2} value={current.notes ?? ''} onChange={(e) => setCurrent({ ...current, notes: e.target.value || undefined })} />
            </Field>
          </FieldGroup>
        )}
        onSave={onSaveEntry}
        actions={
          openRun && (
            <ConfirmDelete
              itemName={`benchmark of ${openRun.date}`}
              itemLabel="benchmark run"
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
            <Fact label="Project" value={openRun.values.project} />
            <Fact label="Target" value={openRun.values.board} />
            <Fact label="Cycles / block" value={openRun.values.cycles} />
            <Fact label="CPU load" value={openRun.values.cpu ? `${openRun.values.cpu}%` : undefined} />
            <Fact label="Latency" value={openRun.values.latency ? `${openRun.values.latency} µs` : undefined} />
            <Fact label="Commit" value={openRun.values.commit} />
            <Fact label="Notes" value={openRun.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>

      {/* Edit Milestone Sheet */}
      <RecordSheet
        record={openMilestone}
        onClose={() => setOpenMilestoneId(null)}
        title={openMilestone?.values.title ?? ''}
        renderEdit={(current, setCurrent) => (
          <FieldGroup legend="Milestone" columns={2}>
            <Field label="Title" className="sm:col-span-2">
              <Input value={current.values.title ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, title: e.target.value } })} />
            </Field>
            <Choice
              label="Status"
              value={current.values.status ?? 'Queued'}
              options={MILESTONE_STATUSES}
              onChange={(status) => setCurrent({ ...current, values: { ...current.values, status } })}
            />
            <Field label="Target">
              <Input value={current.values.target ?? ''} onChange={(e) => setCurrent({ ...current, values: { ...current.values, target: e.target.value } })} />
            </Field>
          </FieldGroup>
        )}
        onSave={(next) =>
          persist((current) => ({
            ...current,
            items: current.items.map((item) =>
              item.id === next.id ? { ...next, values: cleanValues(next.values) } : item,
            ),
          }))
        }
        actions={
          openMilestone && (
            <ConfirmDelete
              itemName={openMilestone.values.title ?? 'milestone'}
              itemLabel="milestone"
              onDelete={() => {
                persist((current) => ({
                  ...current,
                  items: current.items.filter((item) => item.id !== openMilestone.id),
                }));
                setOpenMilestoneId(null);
              }}
            />
          )
        }
      >
        {openMilestone && (
          <FactGrid>
            <Fact label="Status" value={openMilestone.values.status} />
            <Fact label="Target" value={openMilestone.values.target} />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}
