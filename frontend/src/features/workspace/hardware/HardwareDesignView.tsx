import { useMemo, useState } from 'react';
import { CircuitBoard, Clock, Plus } from 'lucide-react';
import { Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  LinkOut,
  RecordSheet,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { isoDate } from '../planner';
import {
  computeMetric,
  newKitId,
  type KitEntry,
  type KitItem,
} from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

const TOOLS = ['VHDL / FPGA', 'KiCad', 'Simulation', 'Bring-up'] as const;
const DESIGN_TYPES = ['FPGA', 'PCB', 'Module'] as const;
const DESIGN_STAGES = ['Idea', 'Design', 'Simulated', 'Fabricated', 'Working'] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

function stageTone(stage?: string): string {
  switch (stage) {
    case 'Working':
      return 'bg-success/15 text-success';
    case 'Fabricated':
    case 'Simulated':
      return 'bg-primary/15 text-primary';
    default:
      return 'bg-surface-2 text-muted-foreground';
  }
}

export function HardwareDesignView({
  kit,
  data,
  persist,
  onLogEntry,
  onSaveEntry,
  onRemoveEntry,
  laneBanner,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const [toolFilter, setToolFilter] = useState<string>('All');
  const [stageFilter, setStageFilter] = useState<string>('All');

  const blankEntry = (): KitEntry => ({ id: newKitId('entry'), date: today, values: { tool: 'KiCad' } });
  const blankDesign = (): KitItem => ({
    id: newKitId('item'),
    collection: 'designs',
    values: { type: 'PCB', status: 'Design' },
    createdAt: new Date().toISOString(),
  });

  const [entryDraft, setEntryDraft] = useState<KitEntry>(blankEntry);
  const [designDraft, setDesignDraft] = useState<KitItem>(blankDesign);
  const [openDesignId, setOpenDesignId] = useState<string | null>(null);
  const [openEntryId, setOpenEntryId] = useState<string | null>(null);

  const designs = useMemo(
    () => data.items.filter((item) => item.collection === 'designs'),
    [data.items],
  );
  const visibleDesigns = useMemo(
    () => (stageFilter === 'All' ? designs : designs.filter((d) => d.values.status === stageFilter)),
    [designs, stageFilter],
  );

  const entries = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );
  const visibleEntries = useMemo(
    () => (toolFilter === 'All' ? entries : entries.filter((e) => e.values.tool === toolFilter)),
    [entries, toolFilter],
  );

  const toolCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      const t = entry.values.tool;
      if (t) map.set(t, (map.get(t) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [entries]);

  const workingCount = designs.filter((d) => d.values.status === 'Working').length;
  const monthMinutes = computeMetric(kit, data, kit.metrics[1], today).value;
  const openDesign = designs.find((d) => d.id === openDesignId) ?? null;
  const openEntry = entries.find((e) => e.id === openEntryId) ?? null;

  const addDesign = () => {
    const values = cleanValues(designDraft.values);
    if (!values.name) return;
    if (persist((current) => ({ ...current, items: [...current.items, { ...designDraft, values }] }))) {
      setDesignDraft(blankDesign());
    }
  };

  const advanceStage = (design: KitItem) => {
    const idx = DESIGN_STAGES.indexOf((design.values.status ?? 'Idea') as (typeof DESIGN_STAGES)[number]);
    const nextStage = DESIGN_STAGES[(idx + 1) % DESIGN_STAGES.length];
    persist((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === design.id ? { ...item, values: { ...item.values, status: nextStage } } : item,
      ),
    }));
  };

  const logSession = () => {
    if (!entryDraft.date) return;
    if (onLogEntry({ ...entryDraft, values: cleanValues(entryDraft.values) })) {
      setEntryDraft(blankEntry());
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Calm h-12 toolbar */}
      <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Filter designs by stage"
          className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {(['All', ...DESIGN_STAGES] as const).map((stage) => (
            <button
              key={stage}
              type="button"
              role="tab"
              aria-selected={stageFilter === stage}
              onClick={() => setStageFilter(stage)}
              className={cn(
                'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                stageFilter === stage
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {stage}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <PopoverEditor title="Add design">
            <FieldGroup legend="Hardware design" columns={2}>
              <Field label="Name" className="sm:col-span-2">
                <Input
                  value={designDraft.values.name ?? ''}
                  onChange={(e) =>
                    setDesignDraft({ ...designDraft, values: { ...designDraft.values, name: e.target.value } })
                  }
                  placeholder="Courant DAC Rev B"
                />
              </Field>
              <Choice
                label="Type"
                value={designDraft.values.type ?? 'PCB'}
                options={DESIGN_TYPES}
                onChange={(type) => setDesignDraft({ ...designDraft, values: { ...designDraft.values, type } })}
              />
              <Choice
                label="Status"
                value={designDraft.values.status ?? 'Design'}
                options={DESIGN_STAGES}
                onChange={(status) => setDesignDraft({ ...designDraft, values: { ...designDraft.values, status } })}
              />
              <Field label="Project">
                <Input
                  value={designDraft.values.project ?? ''}
                  onChange={(e) =>
                    setDesignDraft({ ...designDraft, values: { ...designDraft.values, project: e.target.value } })
                  }
                  placeholder="Courant"
                />
              </Field>
              <Field label="Link">
                <Input
                  type="url"
                  value={designDraft.values.url ?? ''}
                  onChange={(e) =>
                    setDesignDraft({ ...designDraft, values: { ...designDraft.values, url: e.target.value } })
                  }
                  placeholder="https://"
                />
              </Field>
            </FieldGroup>
            <Button onClick={addDesign} disabled={!designDraft.values.name?.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Add design
            </Button>
          </PopoverEditor>

          <PopoverEditor title="Log session">
            <FieldGroup legend="Design session" columns={2}>
              <Field label="Date">
                <Input
                  type="date"
                  value={entryDraft.date}
                  onChange={(e) => setEntryDraft({ ...entryDraft, date: e.target.value })}
                />
              </Field>
              <Field label="Minutes">
                <Input
                  inputMode="numeric"
                  value={entryDraft.minutes === undefined ? '' : String(entryDraft.minutes)}
                  onChange={(e) => {
                    const m = Math.round(Number(e.target.value));
                    setEntryDraft({ ...entryDraft, minutes: Number.isFinite(m) && m > 0 ? m : undefined });
                  }}
                  placeholder="60"
                />
              </Field>
              <Choice
                label="Tool"
                value={entryDraft.values.tool ?? ''}
                options={TOOLS}
                onChange={(tool) => setEntryDraft({ ...entryDraft, values: { ...entryDraft.values, tool } })}
              />
              <Field label="Design">
                <Input
                  value={entryDraft.values.design ?? ''}
                  onChange={(e) =>
                    setEntryDraft({ ...entryDraft, values: { ...entryDraft.values, design: e.target.value } })
                  }
                  placeholder="Wave core, power rail…"
                />
              </Field>
              <Field label="Result" className="sm:col-span-2">
                <Input
                  value={entryDraft.values.result ?? ''}
                  onChange={(e) =>
                    setEntryDraft({ ...entryDraft, values: { ...entryDraft.values, result: e.target.value } })
                  }
                  placeholder="Timing met at 150 MHz, 62% LUTs…"
                />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={entryDraft.notes ?? ''}
                  onChange={(e) => setEntryDraft({ ...entryDraft, notes: e.target.value || undefined })}
                />
              </Field>
            </FieldGroup>
            <Button onClick={logSession} disabled={!entryDraft.date}>
              <Plus className="size-4" aria-hidden="true" />
              Log session
            </Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Left: Designs list & stage pipeline */}
          <main className="min-w-0 space-y-5">
            {laneBanner}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  VHDL · FPGA · KiCad
                </span>
                <h2 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">
                  Hardware Design
                </h2>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 font-medium tabular-nums">
                  {workingCount}/{designs.length} working
                </span>
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 tabular-nums">
                  {monthMinutes} this month
                </span>
              </div>
            </div>

            {visibleDesigns.length === 0 ? (
              <div className="rounded-xl border border-border bg-surface/40 p-10 text-center">
                <CircuitBoard className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-foreground">
                  {designs.length === 0 ? 'No hardware designs yet' : `No designs in ${stageFilter}`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Track FPGA cores, PCBs, and modules from initial concept through bring-up.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                {visibleDesigns.map((design) => {
                  const stageIdx = Math.max(
                    0,
                    DESIGN_STAGES.indexOf((design.values.status ?? 'Idea') as (typeof DESIGN_STAGES)[number]),
                  );
                  return (
                    <div
                      key={design.id}
                      onClick={() => setOpenDesignId(design.id)}
                      className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {design.values.name}
                          </span>
                          {design.values.type && (
                            <Badge variant="outline" className="text-xxs">
                              {design.values.type}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-3">
                          <div className="flex items-center gap-1" aria-hidden="true">
                            {DESIGN_STAGES.map((st, idx) => (
                              <span
                                key={st}
                                className={cn(
                                  'h-1.5 w-6 rounded-full',
                                  idx <= stageIdx ? 'bg-primary' : 'bg-surface-2',
                                )}
                              />
                            ))}
                          </div>
                          {design.values.project && (
                            <span className="truncate text-xs text-muted-foreground">
                              {design.values.project}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          advanceStage(design);
                        }}
                        title="Click to advance stage"
                        className={cn(
                          'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-80',
                          stageTone(design.values.status),
                        )}
                      >
                        {design.values.status ?? 'Idea'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </main>

          {/* Right: Recent sessions + tool breakdown */}
          <aside className="space-y-5">
            {toolCounts.length > 0 && (
              <section className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
                <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  By tool
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setToolFilter('All')}
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs transition-colors',
                      toolFilter === 'All'
                        ? 'bg-primary/15 font-medium text-primary'
                        : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    All ({entries.length})
                  </button>
                  {toolCounts.map(([tool, count]) => (
                    <button
                      key={tool}
                      type="button"
                      onClick={() => setToolFilter(toolFilter === tool ? 'All' : tool)}
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-xs transition-colors',
                        toolFilter === tool
                          ? 'bg-primary/15 font-medium text-primary'
                          : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {tool} ({count})
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Design sessions
                </h3>
                <span className="text-xxs tabular-nums text-muted-foreground">
                  {visibleEntries.length}
                </span>
              </div>
              {visibleEntries.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No sessions logged yet.
                </p>
              ) : (
                <div className="divide-y divide-border/60">
                  {visibleEntries.slice(0, 15).map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => setOpenEntryId(entry.id)}
                      className="flex w-full flex-col gap-0.5 py-2.5 text-left transition-colors hover:text-primary"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-foreground">
                          {entry.values.design || entry.values.tool || 'Session'}
                        </span>
                        <span className="shrink-0 font-mono text-xxs text-muted-foreground">
                          {entry.date}
                        </span>
                      </div>
                      {entry.values.result && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {entry.values.result}
                        </p>
                      )}
                      <div className="flex items-center gap-2 text-xxs text-muted-foreground">
                        {entry.values.tool && <span>{entry.values.tool}</span>}
                        {entry.minutes && (
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <Clock className="size-2.5" aria-hidden="true" />
                            {entry.minutes}m
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>

      {/* Edit Design Sheet */}
      <RecordSheet
        record={openDesign}
        onClose={() => setOpenDesignId(null)}
        title={openDesign?.values.name ?? ''}
        subtitle={openDesign?.values.type}
        renderEdit={(current, setCurrent) => (
          <FieldGroup legend="Design" columns={2}>
            <Field label="Name" className="sm:col-span-2">
              <Input
                value={current.values.name ?? ''}
                onChange={(e) => setCurrent({ ...current, values: { ...current.values, name: e.target.value } })}
              />
            </Field>
            <Choice
              label="Type"
              value={current.values.type ?? 'PCB'}
              options={DESIGN_TYPES}
              onChange={(type) => setCurrent({ ...current, values: { ...current.values, type } })}
            />
            <Choice
              label="Status"
              value={current.values.status ?? 'Idea'}
              options={DESIGN_STAGES}
              onChange={(status) => setCurrent({ ...current, values: { ...current.values, status } })}
            />
            <Field label="Project">
              <Input
                value={current.values.project ?? ''}
                onChange={(e) => setCurrent({ ...current, values: { ...current.values, project: e.target.value } })}
              />
            </Field>
            <Field label="Link">
              <Input
                type="url"
                value={current.values.url ?? ''}
                onChange={(e) => setCurrent({ ...current, values: { ...current.values, url: e.target.value } })}
              />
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
          openDesign && (
            <ConfirmDelete
              itemName={openDesign.values.name ?? 'design'}
              itemLabel="design"
              onDelete={() => {
                persist((current) => ({
                  ...current,
                  items: current.items.filter((item) => item.id !== openDesign.id),
                }));
                setOpenDesignId(null);
              }}
            />
          )
        }
      >
        {openDesign && (
          <FactGrid>
            <Fact label="Type" value={openDesign.values.type} />
            <Fact label="Status" value={openDesign.values.status} />
            <Fact label="Project" value={openDesign.values.project} />
            <Fact
              label="Link"
              value={openDesign.values.url ? <LinkOut url={openDesign.values.url} /> : undefined}
            />
          </FactGrid>
        )}
      </RecordSheet>

      {/* Edit Session Sheet */}
      <RecordSheet
        record={openEntry}
        onClose={() => setOpenEntryId(null)}
        title={openEntry ? `Session · ${openEntry.date}` : ''}
        renderEdit={(current, setCurrent) => (
          <FieldGroup legend="Session" columns={2}>
            <Field label="Date">
              <Input
                type="date"
                value={current.date}
                onChange={(e) => setCurrent({ ...current, date: e.target.value })}
              />
            </Field>
            <Field label="Minutes">
              <Input
                inputMode="numeric"
                value={current.minutes === undefined ? '' : String(current.minutes)}
                onChange={(e) => {
                  const m = Math.round(Number(e.target.value));
                  setCurrent({ ...current, minutes: Number.isFinite(m) && m > 0 ? m : undefined });
                }}
              />
            </Field>
            <Choice
              label="Tool"
              value={current.values.tool ?? ''}
              options={TOOLS}
              onChange={(tool) => setCurrent({ ...current, values: { ...current.values, tool } })}
            />
            <Field label="Design">
              <Input
                value={current.values.design ?? ''}
                onChange={(e) => setCurrent({ ...current, values: { ...current.values, design: e.target.value } })}
              />
            </Field>
            <Field label="Result" className="sm:col-span-2">
              <Input
                value={current.values.result ?? ''}
                onChange={(e) => setCurrent({ ...current, values: { ...current.values, result: e.target.value } })}
              />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <Textarea
                rows={2}
                value={current.notes ?? ''}
                onChange={(e) => setCurrent({ ...current, notes: e.target.value || undefined })}
              />
            </Field>
          </FieldGroup>
        )}
        onSave={onSaveEntry}
        actions={
          openEntry && (
            <ConfirmDelete
              itemName={`session of ${openEntry.date}`}
              itemLabel="session"
              onDelete={() => {
                onRemoveEntry(openEntry);
                setOpenEntryId(null);
              }}
            />
          )
        }
      >
        {openEntry && (
          <FactGrid>
            <Fact label="Tool" value={openEntry.values.tool} />
            <Fact label="Design" value={openEntry.values.design} />
            <Fact label="Minutes" value={openEntry.minutes ? `${openEntry.minutes} min` : undefined} />
            <Fact label="Result" value={openEntry.values.result} wide />
            <Fact label="Notes" value={openEntry.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}
