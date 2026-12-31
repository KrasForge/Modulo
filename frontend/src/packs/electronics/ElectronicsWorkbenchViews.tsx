import { lazy, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  CircuitBoard,
  ExternalLink,
  FileUp,
  FlaskConical,
  Minus,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { Badge, Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  DashboardEmpty,
  DashboardGrid,
  HealthSummary,
  LinkOut,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  RecordSheet,
  SearchInput,
  StatusBadge,
  ViewShell,
} from '../../features/workspace/viewkit';
import { ViewSwitch } from '../../features/chora/ViewSwitch';
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import { DAY_BLOCKS } from '../../features/workspace/dayBlocks';
import {
  BOM_STATUSES,
  ELECTRONICS_PROJECT_STATUSES,
  ELECTRONICS_PROJECT_TYPES,
  LAB_ENTRY_TYPES,
  LAB_STATUSES,
  PART_CATEGORIES,
  blockedBom,
  lowStockParts,
  newElectronicsId,
  type BomItem,
  type ElectronicsPart,
  type ElectronicsProject,
  type LabEntry,
} from '../../features/workspace/electronicsWorkbench';
import { importKicadBom, parseKicadBom } from '../../features/workspace/electronicsOps';
import { isoDay } from '../../features/workspace/para';
import type { WorkspaceViewProps } from '../../features/workspace/plugins/types';
import { useElectronicsStore } from '../../features/workspace/useElectronicsStore';

const PROJECT_TONE: Record<string, 'success' | 'warning' | 'info' | 'outline'> = {
  idea: 'outline',
  specification: 'info',
  research: 'info',
  prototype: 'info',
  schematic: 'info',
  pcb: 'info',
  assembly: 'info',
  'bring-up': 'info',
  testing: 'info',
  enclosure: 'info',
  done: 'success',
  archived: 'outline',
};

const BOM_TONE: Record<string, 'success' | 'warning' | 'info' | 'outline'> = {
  need: 'warning',
  ordered: 'info',
  'in stock': 'success',
  placed: 'success',
  substituted: 'outline',
};

/** Procurement moves in one direction; `Substituted` is a side branch, not a step. */
const BOM_FLOW = ['Need', 'Ordered', 'In stock', 'Placed'] as const;

const nextBomStatus = (status: BomItem['status']): BomItem['status'] | undefined => {
  const index = BOM_FLOW.indexOf(status as (typeof BOM_FLOW)[number]);
  return index >= 0 && index < BOM_FLOW.length - 1 ? BOM_FLOW[index + 1] : undefined;
};

const bomOrder = (status: BomItem['status']) => {
  const index = BOM_STATUSES.indexOf(status);
  return index < 0 ? BOM_STATUSES.length : index;
};

const blankPart = (): ElectronicsPart => ({
  id: newElectronicsId('part'),
  name: '',
  category: 'Other',
  quantity: 0,
  reorderAt: 0,
  location: '',
  notes: '',
});

const blankBom = (): BomItem => ({
  id: newElectronicsId('bom'),
  projectId: '',
  description: '',
  quantity: 1,
  status: 'Need',
});

const HARDWARE_PIPELINE_STAGES = [
  'Idea',
  'Specification',
  'Prototype',
  'Schematic',
  'PCB',
  'Assembly',
  'Bring-up',
  'Testing',
  'Enclosure',
  'Done',
] as const satisfies readonly ElectronicsProject['status'][];

function safeUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function ElectronicsProjectsView() {
  const [data, setData] = useElectronicsStore();
  const [newTitle, setNewTitle] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'active' | 'done' | 'all'>('active');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [bomImportNote, setBomImportNote] = useState('');

  // Inline BOM quick-add state
  const [bomDesc, setBomDesc] = useState('');
  const [bomQty, setBomQty] = useState('1');
  const [bomMpn, setBomMpn] = useState('');
  const [bomVendor, setBomVendor] = useState('');

  // Inline linked lab quick-log state
  const [quickLabTitle, setQuickLabTitle] = useState('');

  const handleKicadCsv = (file?: File) => {
    if (!file || !selected) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseKicadBom(String(reader.result ?? ''));
      if (parsed.errors.length > 0 || parsed.lines.length === 0) {
        setBomImportNote(parsed.errors[0] || 'No BOM rows found in CSV.');
        return;
      }
      let summary = '';
      setData((current) => {
        const res = importKicadBom(current, selected.id, parsed.lines, 1);
        summary = `Imported ${res.lines} KiCad BOM line${res.lines === 1 ? '' : 's'} (${res.matched} in stock, ${res.short} short).`;
        return res.data;
      });
      setBomImportNote(summary);
    };
    reader.readAsText(file);
  };

  const createProject = (rawTitle?: string) => {
    const title = (rawTitle ?? newTitle).trim();
    if (!title) return;
    const created: ElectronicsProject = {
      id: newElectronicsId('project'),
      title,
      type: 'Circuit',
      status: 'Idea',
      revision: 'A',
      nextAction: '',
      definitionOfDone: '',
    };
    setData((current) => ({ ...current, projects: [created, ...current.projects] }));
    setSelectedId(created.id);
    setNewTitle('');
    setConfirmDeleteId(null);
  };

  const patchProject = (id: string, patch: Partial<ElectronicsProject>) =>
    setData((current) => ({
      ...current,
      projects: current.projects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));

  const removeProject = (id: string) => {
    setData((current) => ({
      ...current,
      projects: current.projects.filter((item) => item.id !== id),
      bom: current.bom.filter((line) => line.projectId !== id),
      lab: current.lab.filter((entry) => entry.projectId !== id),
    }));
    if (selectedId === id) setSelectedId(null);
    setConfirmDeleteId(null);
  };

  const blockedFor = (id: string) =>
    data.bom.filter((line) => line.projectId === id && ['Need', 'Ordered'].includes(line.status)).length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.projects.filter((item) => {
      if (scope === 'active' && (item.status === 'Done' || item.status === 'Archived')) return false;
      if (scope === 'done' && item.status !== 'Done' && item.status !== 'Archived') return false;
      if (!needle) return true;
      return [item.title, item.type, item.status, item.revision, item.nextAction, item.definitionOfDone, item.repository]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [data.projects, query, scope]);

  const selected = useMemo(() => {
    if (selectedId) {
      const exact = data.projects.find((p) => p.id === selectedId);
      if (exact) return exact;
    }
    return filtered[0] ?? data.projects[0] ?? null;
  }, [data.projects, filtered, selectedId]);

  const projectBom = useMemo(() => {
    if (!selected) return [];
    return data.bom
      .filter((line) => line.projectId === selected.id)
      .sort((a, b) => bomOrder(a.status) - bomOrder(b.status) || a.description.localeCompare(b.description));
  }, [data.bom, selected]);

  const projectLab = useMemo(() => {
    if (!selected) return [];
    return data.lab
      .filter((entry) => entry.projectId === selected.id)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [data.lab, selected]);

  const addBomItem = () => {
    if (!selected || !bomDesc.trim()) return;
    const qty = Math.max(1, Math.round(Number(bomQty) || 1));
    const line: BomItem = {
      id: newElectronicsId('bom'),
      projectId: selected.id,
      description: bomDesc.trim(),
      quantity: qty,
      status: 'Need',
      mpn: bomMpn.trim() || undefined,
      vendor: bomVendor.trim() || undefined,
    };
    setData((current) => ({ ...current, bom: [...current.bom, line] }));
    setBomDesc('');
    setBomQty('1');
    setBomMpn('');
    setBomVendor('');
  };

  const patchBom = (id: string, patch: Partial<BomItem>) =>
    setData((current) => ({
      ...current,
      bom: current.bom.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    }));

  const removeBom = (id: string) =>
    setData((current) => ({ ...current, bom: current.bom.filter((line) => line.id !== id) }));

  const addQuickLab = () => {
    if (!selected || !quickLabTitle.trim()) return;
    const entry: LabEntry = {
      id: newElectronicsId('lab'),
      projectId: selected.id,
      type: 'Test',
      title: quickLabTitle.trim(),
      date: isoDay(),
      status: 'Planned',
      minutes: 60,
      expected: '',
      observed: '',
      notes: '',
    };
    setData((current) => ({ ...current, lab: [entry, ...current.lab] }));
    setQuickLabTitle('');
  };

  const pipelineIndex = selected
    ? HARDWARE_PIPELINE_STAGES.indexOf(selected.status as (typeof HARDWARE_PIPELINE_STAGES)[number])
    : -1;
  const pipelinePct =
    pipelineIndex >= 0
      ? Math.round((pipelineIndex / (HARDWARE_PIPELINE_STAGES.length - 1)) * 100)
      : selected?.status === 'Research'
        ? 20
        : 100;

  const readyBomCount = projectBom.filter((l) => l.status === 'In stock' || l.status === 'Placed').length;
  const bomReadyPct = projectBom.length > 0 ? Math.round((readyBomCount / projectBom.length) * 100) : 0;
  const repoHref = safeUrl(selected?.repository);

  return (
    <div
      data-testid="electronics-projects-studio"
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-background"
    >
      {/* LEFT `w-60`: Slim Project List */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-surface/25">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
          <div className="flex min-w-0 items-center gap-2">
            <CircuitBoard className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-foreground">Electronics Projects</span>
          </div>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {data.projects.length}
          </span>
        </div>

        <div className="space-y-2 border-b border-border/70 p-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createProject();
            }}
            className="flex items-center gap-1.5"
          >
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="+ New project…"
              aria-label="New project title"
              className="h-8 bg-background text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newTitle.trim()}
              aria-label="Create project"
              className="h-8 shrink-0 px-2"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          </form>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search…"
                aria-label="Search projects"
                className="h-7 bg-background pl-7 text-xs"
              />
            </div>
            <select
              aria-label="Project status scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'active' | 'done' | 'all')}
              className="h-7 rounded-md border border-border bg-background px-1.5 text-xs text-foreground outline-none focus:border-primary"
            >
              <option value="active">Active</option>
              <option value="done">Done</option>
              <option value="all">All</option>
            </select>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              {data.projects.length === 0
                ? 'Create a project above to start your hardware pipeline.'
                : 'No projects match this filter.'}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((item) => {
                const isSelected = selected?.id === item.id;
                const blocked = blockedFor(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setConfirmDeleteId(null);
                      setBomImportNote('');
                    }}
                    className={cn(
                      'flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                      isSelected
                        ? 'bg-primary/10 text-foreground'
                        : 'text-foreground/85 hover:bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-medium">{item.title}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        r{item.revision}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="truncate">{item.status}</span>
                      <span>·</span>
                      <span className="truncate">{item.type}</span>
                      {blocked > 0 && (
                        <span className="ml-auto font-mono text-[11px] text-warning">
                          {blocked} BOM
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* MAIN STUDIO CANVAS + ON-DEMAND DETAILS DRAWER */}
      {!selected ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <CircuitBoard className="size-7 text-muted-foreground/70" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">Electronics Projects</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            Create a project on the left to manage its build stage, KiCad BOM procurement, and bench bring-up runs.
          </p>
        </div>
      ) : (
        <>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Clean Top Header Bar */}
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/30 px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Input
                  value={selected.title}
                  onChange={(e) => patchProject(selected.id, { title: e.target.value })}
                  aria-label="Project title"
                  placeholder="Untitled project"
                  className="h-8 max-w-sm border-transparent bg-transparent px-1.5 text-base font-semibold shadow-none hover:border-border focus-visible:border-primary focus-visible:bg-background"
                />
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  Rev {selected.revision}
                </span>
                <StatusBadge status={selected.status} overrides={PROJECT_TONE} />
                <span className="hidden text-xs text-muted-foreground md:inline">
                  {selected.type}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {pipelineIndex >= 0 && pipelineIndex < HARDWARE_PIPELINE_STAGES.length - 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() =>
                      patchProject(selected.id, { status: HARDWARE_PIPELINE_STAGES[pipelineIndex + 1] })
                    }
                  >
                    <span>Advance to {HARDWARE_PIPELINE_STAGES[pipelineIndex + 1]}</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant={detailsOpen ? 'secondary' : 'ghost'}
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() => setDetailsOpen((v) => !v)}
                >
                  <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                  <span>Details</span>
                </Button>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-5xl space-y-6">
                {/* Compact Single-Row Stage Stepper + Next Action */}
                <section className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <span>Build stage</span>
                      <span className="font-mono text-xs text-muted-foreground">{pipelinePct}%</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums">{blockedFor(selected.id)} BOM open</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {projectLab.length} bench run{projectLab.length === 1 ? '' : 's'}
                      </span>
                      {repoHref && (
                        <>
                          <span>·</span>
                          <a
                            href={repoHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <span>Repo</span>
                            <ExternalLink className="size-3" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  <Progress value={pipelinePct} className="h-1.5" />

                  <ol
                    aria-label="Hardware stage pipeline"
                    className="flex items-center gap-1 overflow-x-auto pb-0.5"
                  >
                    {HARDWARE_PIPELINE_STAGES.map((stage, idx) => {
                      const isCurrent = selected.status === stage;
                      const isPast = pipelineIndex > idx;
                      return (
                        <li key={stage} className="shrink-0">
                          <button
                            type="button"
                            onClick={() => patchProject(selected.id, { status: stage })}
                            aria-current={isCurrent ? 'step' : undefined}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                              isCurrent
                                ? 'border-primary bg-primary/15 text-foreground'
                                : isPast
                                  ? 'border-success/30 bg-success/10 text-success hover:bg-success/15'
                                  : 'border-transparent bg-background/60 text-muted-foreground hover:border-border hover:text-foreground',
                            )}
                          >
                            {isPast ? (
                              <Check className="size-3" />
                            ) : (
                              <span className="font-mono text-[11px] opacity-70">{idx + 1}</span>
                            )}
                            <span>{stage}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>

                  <div className="flex items-center gap-2 border-t border-border/60 pt-2.5 text-xs">
                    <span className="shrink-0 text-muted-foreground">Next bench action:</span>
                    <input
                      value={selected.nextAction}
                      onChange={(e) => patchProject(selected.id, { nextAction: e.target.value })}
                      placeholder="e.g. Probe +3V3 rail & verify I2S clock…"
                      aria-label="Next bench action"
                      className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                    />
                  </div>
                </section>

                {/* Inline Project BOM Procurement + KiCad CSV Import */}
                <section className="overflow-hidden rounded-lg border border-border bg-surface/25">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <PackagePlus className="size-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-medium text-foreground">BOM &amp; procurement</h3>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {readyBomCount}/{projectBom.length} ready
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {projectBom.length > 0 && (
                        <div className="flex items-center gap-2">
                          <Progress value={bomReadyPct} className="h-1.5 w-20" />
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">
                            {bomReadyPct}%
                          </span>
                        </div>
                      )}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface">
                        <FileUp className="size-3.5" aria-hidden="true" />
                        <span>Import KiCad CSV</span>
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          aria-label="Import KiCad BOM CSV"
                          className="sr-only"
                          onChange={(e) => {
                            handleKicadCsv(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {bomImportNote && (
                    <div role="status" className="border-b border-border/70 bg-primary/5 px-4 py-2 text-xs text-foreground">
                      {bomImportNote}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addBomItem();
                    }}
                    className="flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-surface/15 px-3.5 py-2 text-xs"
                  >
                    <Input
                      value={bomDesc}
                      onChange={(e) => setBomDesc(e.target.value)}
                      placeholder="+ Add BOM item (e.g. 10k 0603, OPA1656)…"
                      aria-label="BOM item description"
                      className="h-8 min-w-44 flex-1 bg-background text-xs"
                    />
                    <Input
                      type="number"
                      min={1}
                      value={bomQty}
                      onChange={(e) => setBomQty(e.target.value)}
                      placeholder="Qty"
                      aria-label="BOM quantity"
                      className="h-8 w-16 bg-background font-mono text-xs tabular-nums"
                    />
                    <Input
                      value={bomMpn}
                      onChange={(e) => setBomMpn(e.target.value)}
                      placeholder="Part # / MPN"
                      aria-label="BOM part number"
                      className="h-8 w-32 bg-background font-mono text-xs"
                    />
                    <Input
                      value={bomVendor}
                      onChange={(e) => setBomVendor(e.target.value)}
                      placeholder="Supplier"
                      aria-label="BOM supplier"
                      className="h-8 w-28 bg-background text-xs"
                    />
                    <Button type="submit" size="sm" disabled={!bomDesc.trim()} className="h-8 gap-1 px-2.5 text-xs">
                      <Plus className="size-3.5" />
                      Add
                    </Button>
                  </form>

                  {projectBom.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                      No BOM lines yet. Add components above or import a KiCad BOM CSV.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="border-b border-border bg-surface/40 text-left text-xs text-muted-foreground">
                          <tr>
                            <th className="px-3.5 py-2 font-medium">Qty</th>
                            <th className="px-2.5 py-2 font-medium">Part / description</th>
                            <th className="px-2.5 py-2 font-medium">Part #</th>
                            <th className="px-2.5 py-2 font-medium">Supplier</th>
                            <th className="px-2.5 py-2 font-medium">Status</th>
                            <th className="px-3.5 py-2 text-right font-medium">Advance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {projectBom.map((line) => {
                            const next = nextBomStatus(line.status);
                            return (
                              <tr key={line.id} className="hover:bg-surface/50">
                                <td className="px-3.5 py-2">
                                  <input
                                    type="number"
                                    min={1}
                                    value={line.quantity}
                                    aria-label={`Quantity for ${line.description}`}
                                    onChange={(e) =>
                                      patchBom(line.id, { quantity: Math.max(1, Number(e.target.value) || 1) })
                                    }
                                    className="w-12 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono tabular-nums text-foreground hover:border-border focus:border-primary focus:bg-background focus:outline-none"
                                  />
                                </td>
                                <td className="px-2.5 py-2 font-medium text-foreground">
                                  <input
                                    type="text"
                                    value={line.description}
                                    aria-label={`Description for ${line.description}`}
                                    onChange={(e) => patchBom(line.id, { description: e.target.value })}
                                    className="w-full min-w-32 bg-transparent font-medium text-foreground focus:outline-none"
                                  />
                                </td>
                                <td className="px-2.5 py-2">
                                  <input
                                    type="text"
                                    value={line.mpn ?? ''}
                                    placeholder="—"
                                    aria-label={`Part number for ${line.description}`}
                                    onChange={(e) => patchBom(line.id, { mpn: e.target.value || undefined })}
                                    className="w-28 bg-transparent font-mono text-xs text-muted-foreground focus:text-foreground focus:outline-none"
                                  />
                                </td>
                                <td className="px-2.5 py-2">
                                  <input
                                    type="text"
                                    value={line.vendor ?? ''}
                                    placeholder="—"
                                    aria-label={`Supplier for ${line.description}`}
                                    onChange={(e) => patchBom(line.id, { vendor: e.target.value || undefined })}
                                    className="w-24 bg-transparent text-xs text-muted-foreground focus:text-foreground focus:outline-none"
                                  />
                                </td>
                                <td className="px-2.5 py-2">
                                  <StatusBadge status={line.status} overrides={BOM_TONE} />
                                </td>
                                <td className="px-3.5 py-2 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {next ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-6 gap-1 px-2 text-xs"
                                        onClick={() => patchBom(line.id, { status: next })}
                                      >
                                        <span>{next}</span>
                                        <ArrowRight className="size-3" aria-hidden="true" />
                                      </Button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                        Done
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      aria-label={`Remove BOM item ${line.description}`}
                                      onClick={() => removeBom(line.id)}
                                      className="p-1 text-muted-foreground/70 hover:text-destructive"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Linked Bench Log */}
                <section className="overflow-hidden rounded-lg border border-border bg-surface/25">
                  <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <FlaskConical className="size-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-medium text-foreground">Bench log</h3>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {projectLab.length} logged · {(projectLab.reduce((s, e) => s + e.minutes, 0) / 60).toFixed(1)}h
                    </span>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addQuickLab();
                    }}
                    className="flex items-center gap-1.5 border-b border-border/70 bg-surface/15 px-3.5 py-2"
                  >
                    <Input
                      value={quickLabTitle}
                      onChange={(e) => setQuickLabTitle(e.target.value)}
                      placeholder="+ Quick-log bench test for this project…"
                      aria-label="Quick log bench test"
                      className="h-8 flex-1 bg-background text-xs"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={!quickLabTitle.trim()} className="h-8 px-3 text-xs">
                      Log test
                    </Button>
                  </form>

                  {projectLab.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                      No bench tests or bring-up notes logged for {selected.title} yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {projectLab.slice(0, 8).map((entry) => (
                        <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium text-foreground">{entry.title}</span>
                              <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                {entry.type}
                              </span>
                            </div>
                            {(entry.observed || entry.expected) && (
                              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                {entry.observed || entry.expected}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-xs text-muted-foreground">
                              {entry.date} · {entry.minutes}m
                            </span>
                            <StatusBadge
                              status={entry.status}
                              overrides={{ passed: 'success', failed: 'destructive' }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </main>

          {/* COLLAPSIBLE DETAILS DRAWER */}
          {detailsOpen && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25 text-xs">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
              <span className="font-medium text-foreground">Project details</span>
              <button
                type="button"
                aria-label="Close project details"
                onClick={() => setDetailsOpen(false)}
                className="rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Type</span>
                  <select
                    aria-label="Project type"
                    value={selected.type}
                    onChange={(e) =>
                      patchProject(selected.id, { type: e.target.value as ElectronicsProject['type'] })
                    }
                    className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    {ELECTRONICS_PROJECT_TYPES.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Stage</span>
                  <select
                    aria-label="Project stage"
                    value={selected.status}
                    onChange={(e) =>
                      patchProject(selected.id, { status: e.target.value as ElectronicsProject['status'] })
                    }
                    className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    {ELECTRONICS_PROJECT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Revision</span>
                  <Input
                    value={selected.revision}
                    onChange={(e) => patchProject(selected.id, { revision: e.target.value })}
                    placeholder="A"
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Target date</span>
                  <Input
                    type="date"
                    value={selected.targetDate ?? ''}
                    onChange={(e) => patchProject(selected.id, { targetDate: e.target.value || undefined })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Definition of done</span>
                <Textarea
                  rows={4}
                  value={selected.definitionOfDone}
                  onChange={(e) => patchProject(selected.id, { definitionOfDone: e.target.value })}
                  placeholder="Acceptance criteria, target THD+N, enclosure fit, thermal limits…"
                  className="resize-none bg-background text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Schematic / repo URL</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="url"
                    value={selected.repository ?? ''}
                    onChange={(e) => patchProject(selected.id, { repository: e.target.value || undefined })}
                    placeholder="https://…"
                    className="h-8 flex-1 bg-background font-mono text-xs"
                  />
                  {repoHref && (
                    <a
                      href={repoHref}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open repository link"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLink className="size-3.5" />
                    </a>
                  )}
                </div>
              </label>

              <div className="border-t border-border pt-3">
                {confirmDeleteId === selected.id ? (
                  <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
                    <p className="text-xs font-medium text-destructive">
                      Delete &ldquo;{selected.title}&rdquo; along with its BOM &amp; lab entries?
                    </p>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="h-7 flex-1 text-xs"
                        onClick={() => removeProject(selected.id)}
                      >
                        Confirm delete
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full gap-1.5 text-xs text-destructive hover:text-destructive"
                    onClick={() => setConfirmDeleteId(selected.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Delete project
                  </Button>
                )}
              </div>
            </div>
          </aside>
          )}
        </>
      )}
    </div>
  );
}

/** Component fields shared by the create form and the edit sheet. */
function PartFields({ draft, setDraft }: { draft: ElectronicsPart; setDraft: (next: ElectronicsPart) => void }) {
  return (
    <>
      <FieldGroup legend="Component" columns={2}>
        <Field label="Name" className="sm:col-span-2">
          <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Choice
          label="Category"
          value={draft.category}
          options={PART_CATEGORIES}
          onChange={(category) => setDraft({ ...draft, category: category as ElectronicsPart['category'] })}
        />
        <Field label="MPN" hint="Manufacturer part number.">
          <Input
            value={draft.manufacturerPart ?? ''}
            onChange={(event) => setDraft({ ...draft, manufacturerPart: event.target.value || undefined })}
          />
        </Field>
        <Field label="Footprint">
          <Input
            value={draft.footprint ?? ''}
            onChange={(event) => setDraft({ ...draft, footprint: event.target.value || undefined })}
          />
        </Field>
        <Field label="Location">
          <Input value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} />
        </Field>
      </FieldGroup>
      <FieldGroup legend="Stock" columns={2}>
        <Field label="Quantity in stock">
          <Input
            type="number"
            min={0}
            value={draft.quantity}
            onChange={(event) => setDraft({ ...draft, quantity: Math.max(0, Number(event.target.value)) })}
          />
        </Field>
        <Field label="Reorder at" hint="At or below this level the part counts as low stock.">
          <Input
            type="number"
            min={0}
            value={draft.reorderAt}
            onChange={(event) => setDraft({ ...draft, reorderAt: Math.max(0, Number(event.target.value)) })}
          />
        </Field>
        <Field label="Unit cost">
          <Input
            type="number"
            min={0}
            step="0.01"
            value={draft.unitCost ?? ''}
            onChange={(event) =>
              setDraft({ ...draft, unitCost: event.target.value ? Number(event.target.value) : undefined })
            }
          />
        </Field>
        <Field label="Datasheet" hint="Rendered as a link on the component.">
          <Input
            type="url"
            placeholder="https://"
            value={draft.datasheet ?? ''}
            onChange={(event) => setDraft({ ...draft, datasheet: event.target.value || undefined })}
          />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea rows={2} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </Field>
      </FieldGroup>
    </>
  );
}

/** BOM fields shared by the create form and the edit sheet. */
function BomFields({
  draft,
  setDraft,
  projects,
  parts,
}: {
  draft: BomItem;
  setDraft: (next: BomItem) => void;
  projects: ElectronicsProject[];
  parts: ElectronicsPart[];
}) {
  return (
    <FieldGroup legend="BOM line" columns={2}>
      <Choice
        label="Project"
        value={draft.projectId}
        placeholder="Select project"
        options={projects.map((item) => ({ value: item.id, label: item.title || 'Untitled project' }))}
        onChange={(projectId) => setDraft({ ...draft, projectId })}
        className="sm:col-span-2"
      />
      <Choice
        label="Known component"
        value={draft.partId ?? ''}
        clearable
        clearLabel="Not from the library"
        placeholder="Not from the library"
        options={parts.map((item) => ({ value: item.id, label: item.name }))}
        onChange={(partId) => {
          const selected = parts.find((item) => item.id === partId);
          setDraft({ ...draft, partId: partId || undefined, description: selected?.name ?? draft.description });
        }}
        className="sm:col-span-2"
      />
      <Field label="Description" className="sm:col-span-2">
        <Input value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </Field>
      <Field label="Quantity">
        <Input
          type="number"
          min={1}
          value={draft.quantity}
          onChange={(event) => setDraft({ ...draft, quantity: Math.max(1, Number(event.target.value)) })}
        />
      </Field>
      <Choice
        label="Status"
        value={draft.status}
        options={BOM_STATUSES}
        onChange={(status) => setDraft({ ...draft, status: status as BomItem['status'] })}
      />
      <Field label="Vendor">
        <Input
          value={draft.vendor ?? ''}
          onChange={(event) => setDraft({ ...draft, vendor: event.target.value || undefined })}
        />
      </Field>
      <Field label="Order reference">
        <Input
          value={draft.orderReference ?? ''}
          onChange={(event) => setDraft({ ...draft, orderReference: event.target.value || undefined })}
        />
      </Field>
    </FieldGroup>
  );
}

const PlacesCanvas = lazy(() => import('../../features/chora/PlacesCanvas'));
export function ElectronicsPartsView() {
  const [data, setData] = useElectronicsStore();
  const [part, setPart] = useState(blankPart);
  const [bom, setBom] = useState(blankBom);
  const [partQuery, setPartQuery] = useState('');
  const [stock, setStock] = useState<'all' | 'low'>('all');
  const [bomQuery, setBomQuery] = useState('');
  const [bomStatus, setBomStatus] = useState<string>('all');
  const [openPartId, setOpenPartId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [openBomId, setOpenBomId] = useState<string | null>(null);

  const addPart = () => {
    if (!part.name.trim()) return;
    setData((current) => ({ ...current, parts: [...current.parts, { ...part, name: part.name.trim() }] }));
    setPart(blankPart());
  };

  const addBom = () => {
    if (!bom.projectId || !bom.description.trim()) return;
    setData((current) => ({ ...current, bom: [...current.bom, { ...bom, description: bom.description.trim() }] }));
    setBom(blankBom());
  };

  const adjustStock = (id: string, delta: number) =>
    setData((current) => ({
      ...current,
      parts: current.parts.map((item) =>
        item.id === id ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item,
      ),
    }));

  const removePart = (id: string) =>
    setData((current) => ({
      ...current,
      parts: current.parts.filter((item) => item.id !== id),
      bom: current.bom.map((line) => (line.partId === id ? { ...line, partId: undefined } : line)),
    }));

  const projectTitle = (id: string) => data.projects.find((item) => item.id === id)?.title ?? 'Missing project';

  const lowCount = data.parts.filter((item) => item.quantity <= item.reorderAt).length;

  const parts = useMemo(() => {
    const needle = partQuery.trim().toLowerCase();
    return [...data.parts]
      .filter((item) => {
        if (stock === 'low' && item.quantity > item.reorderAt) return false;
        if (!needle) return true;
        return [item.name, item.category, item.manufacturerPart, item.footprint, item.location, item.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.parts, partQuery, stock]);

  /** BOM lines were an unsorted flat list; group them by the build that needs them. */
  const bomGroups = useMemo(() => {
    const needle = bomQuery.trim().toLowerCase();
    const matching = data.bom.filter((item) => {
      if (bomStatus !== 'all' && item.status !== bomStatus) return false;
      if (!needle) return true;
      return [item.description, item.vendor, item.orderReference, projectTitle(item.projectId)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
    const buckets = new Map<string, BomItem[]>();
    matching.forEach((item) => buckets.set(item.projectId, [...(buckets.get(item.projectId) ?? []), item]));
    return [...buckets.entries()]
      .map(([projectId, lines]) => ({
        projectId,
        title: projectTitle(projectId),
        lines: [...lines].sort(
          (a, b) => bomOrder(a.status) - bomOrder(b.status) || a.description.localeCompare(b.description),
        ),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.bom, data.projects, bomQuery, bomStatus]);

  const openPart = data.parts.find((item) => item.id === openPartId) ?? null;
  const openBom = data.bom.find((item) => item.id === openBomId) ?? null;

  return (
    <ViewShell
      title="Components & Procurement"
      icon={PackagePlus}
      subtitle="Parts, footprints, storage, datasheets, stock thresholds, BOM revisions, vendors, orders, and substitutions."
      actions={
        <>
          <PopoverEditor title="Add component">
            <PartFields draft={part} setDraft={setPart} />
            <Button onClick={addPart} disabled={!part.name.trim()}>
              <PackagePlus className="size-4" aria-hidden="true" />
              Add component
            </Button>
          </PopoverEditor>
          <PopoverEditor title="Add BOM line">
            <BomFields draft={bom} setDraft={setBom} projects={data.projects} parts={data.parts} />
            <Button onClick={addBom} disabled={!bom.projectId || !bom.description.trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Add BOM line
            </Button>
          </PopoverEditor>
        </>
      }
      bodyClassName="space-y-4 p-4"
    >
      <Panel
        title="Component library"
        icon={PackagePlus}
        description="Stock levels, reorder thresholds, storage locations and datasheets."
        bodyClassName="p-0"
        actions={
          <SearchInput
            value={partQuery}
            onChange={setPartQuery}
            placeholder="Search components…"
            label="Search components"
            className="w-40 flex-none sm:max-w-none"
          />
        }
      >
        <div className="border-b border-border px-3 py-2">
          <FilterChips
            label="Filter components by stock level"
            value={stock}
            onChange={setStock}
            options={[
              { value: 'all', label: 'All', count: data.parts.length },
              { value: 'low', label: 'Low stock only', count: lowCount },
            ]}
          />
        </div>
        <ViewSwitch label="Components" list={<>
        {parts.length === 0 ? (
          <EmptyPanel
            icon={PackagePlus}
            title={data.parts.length === 0 ? 'No components yet' : 'No component matches'}
            description={
              data.parts.length === 0
                ? 'Record components and bench equipment with a reorder threshold so low stock surfaces itself.'
                : 'Try another search, or clear the low-stock filter.'
            }
          />
        ) : (
          <ListRows>
            {parts.map((item) => {
              const low = item.quantity <= item.reorderAt;
              return (
                <ListRow
                  key={item.id}
                  title={item.name}
                  current={item.id === chosen}
                  onOpen={() => { setChosen(item.id); setOpenPartId(item.id); }}
                  detail={
                    <>
                      {[item.category, item.manufacturerPart, item.footprint, item.location].filter(Boolean).join(' · ')}
                      {item.datasheet ? (
                        <>
                          {' · '}
                          <LinkOut url={item.datasheet} label="Datasheet" />
                        </>
                      ) : null}
                    </>
                  }
                  meta={
                    low ? (
                      <Badge variant="warning">
                        <AlertTriangle className="size-3" aria-hidden="true" />
                        Low stock · {item.quantity} of {item.reorderAt}
                      </Badge>
                    ) : (
                      <Badge variant="outline">{item.quantity} in stock</Badge>
                    )
                  }
                  actions={
                    <>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove one ${item.name} from stock`}
                        disabled={item.quantity === 0}
                        onClick={() => adjustStock(item.id, -1)}
                      >
                        <Minus className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Add one ${item.name} to stock`}
                        onClick={() => adjustStock(item.id, 1)}
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                      </Button>
                      <ConfirmDelete
                        itemName={item.name}
                        itemLabel="component"
                        onDelete={() => removePart(item.id)}
                        consequence="BOM lines that referenced it keep their description but lose the library link."
                      />
                    </>
                  }
                />
              );
            })}
          </ListRows>
        )}
        </>} canvas={() => <PlacesCanvas things={data.parts.map((item) => ({ id: item.id, name: item.name, path: item.location.split(/\s*[/>]\s*/) }))}
          shown={parts.map((item) => item.id)} selected={chosen} onSelect={setChosen} onOpen={setOpenPartId} />} />
      </Panel>

      <Panel
        title="Project BOM"
        icon={CircuitBoard}
        description="Grouped by build, ordered by procurement stage."
        bodyClassName="p-0"
        actions={
          <SearchInput
            value={bomQuery}
            onChange={setBomQuery}
            placeholder="Search BOM…"
            label="Search BOM lines"
            className="w-40 flex-none sm:max-w-none"
          />
        }
      >
        <div className="border-b border-border px-3 py-2">
          <FilterChips
            label="Filter BOM lines by status"
            value={bomStatus}
            onChange={setBomStatus}
            options={[
              { value: 'all', label: 'All', count: data.bom.length },
              ...BOM_STATUSES.map((value) => ({
                value,
                label: value,
                count: data.bom.filter((item) => item.status === value).length,
              })),
            ]}
          />
        </div>
        {bomGroups.length === 0 ? (
          <EmptyPanel
            icon={CircuitBoard}
            title={data.bom.length === 0 ? 'No BOM lines' : 'Nothing matches'}
            description={
              data.bom.length === 0
                ? 'Add the parts a build needs so procurement blockers become visible.'
                : 'Try another search or status filter.'
            }
          />
        ) : (
          bomGroups.map((group) => (
            <section key={group.projectId} className="border-b border-border last:border-b-0">
              <h4 className="border-b border-border px-3 py-1.5 text-xs font-medium text-muted-foreground">
                {group.title} · {group.lines.length} line{group.lines.length === 1 ? '' : 's'}
              </h4>
              <ListRows>
                {group.lines.map((item) => {
                  const next = nextBomStatus(item.status);
                  return (
                    <ListRow
                      key={item.id}
                      title={`${item.quantity}× ${item.description}`}
                      onOpen={() => setOpenBomId(item.id)}
                      detail={
                        [item.vendor, item.orderReference].filter(Boolean).join(' · ') || 'No vendor or order reference'
                      }
                      meta={<StatusBadge status={item.status} overrides={BOM_TONE} />}
                      actions={
                        <>
                          {next && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setData((current) => ({
                                  ...current,
                                  bom: current.bom.map((line) =>
                                    line.id === item.id ? { ...line, status: next } : line,
                                  ),
                                }))
                              }
                            >
                              Mark {next.toLowerCase()}
                            </Button>
                          )}
                          <ConfirmDelete
                            itemName={item.description}
                            itemLabel="BOM line"
                            onDelete={() =>
                              setData((current) => ({
                                ...current,
                                bom: current.bom.filter((line) => line.id !== item.id),
                              }))
                            }
                          />
                        </>
                      }
                    />
                  );
                })}
              </ListRows>
            </section>
          ))
        )}
      </Panel>

      <RecordSheet
        record={openPart}
        onClose={() => setOpenPartId(null)}
        title={openPart?.name ?? ''}
        subtitle={openPart?.category}
        badges={
          openPart &&
          (openPart.quantity <= openPart.reorderAt ? (
            <Badge variant="warning">
              <AlertTriangle className="size-3" aria-hidden="true" />
              Low stock
            </Badge>
          ) : (
            <Badge variant="outline">{openPart.quantity} in stock</Badge>
          ))
        }
        renderEdit={(current, setCurrent) => <PartFields draft={current} setDraft={setCurrent} />}
        onSave={(next) =>
          setData((current) => ({
            ...current,
            parts: current.parts.map((item) => (item.id === next.id ? next : item)),
          }))
        }
        actions={
          openPart && (
            <ConfirmDelete
              itemName={openPart.name}
              itemLabel="component"
              onDelete={() => {
                removePart(openPart.id);
                setOpenPartId(null);
              }}
              consequence="BOM lines that referenced it keep their description but lose the library link."
            />
          )
        }
      >
        {openPart && (
          <FactGrid>
            <Fact label="In stock" value={openPart.quantity} emphasis />
            <Fact label="Reorder at" value={openPart.reorderAt} />
            <Fact label="MPN" value={openPart.manufacturerPart} />
            <Fact label="Footprint" value={openPart.footprint} />
            <Fact label="Location" value={openPart.location} />
            <Fact label="Unit cost" value={openPart.unitCost === undefined ? '' : openPart.unitCost} />
            <Fact
              label="Datasheet"
              value={openPart.datasheet ? <LinkOut url={openPart.datasheet} /> : ''}
              placeholder="Not linked"
              wide
            />
            <Fact label="Notes" value={openPart.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>

      <RecordSheet
        record={openBom}
        onClose={() => setOpenBomId(null)}
        title={openBom ? `${openBom.quantity}× ${openBom.description}` : ''}
        subtitle={openBom ? projectTitle(openBom.projectId) : undefined}
        badges={openBom && <StatusBadge status={openBom.status} overrides={BOM_TONE} />}
        renderEdit={(current, setCurrent) => (
          <BomFields draft={current} setDraft={setCurrent} projects={data.projects} parts={data.parts} />
        )}
        onSave={(next) =>
          setData((current) => ({
            ...current,
            bom: current.bom.map((item) => (item.id === next.id ? next : item)),
          }))
        }
        actions={
          openBom && (
            <ConfirmDelete
              itemName={openBom.description}
              itemLabel="BOM line"
              onDelete={() => {
                setData((current) => ({ ...current, bom: current.bom.filter((item) => item.id !== openBom.id) }));
                setOpenBomId(null);
              }}
            />
          )
        }
      >
        {openBom && (
          <FactGrid>
            <Fact label="Quantity" value={openBom.quantity} />
            <Fact
              label="Library component"
              value={data.parts.find((item) => item.id === openBom.partId)?.name}
              placeholder="Not from the library"
            />
            <Fact label="Vendor" value={openBom.vendor} />
            <Fact label="Order reference" value={openBom.orderReference} />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

export function ElectronicsLabView() {
  const [data, setData] = useElectronicsStore();
  const [qlTitle, setQlTitle] = useState('');
  const [qlType, setQlType] = useState<LabEntry['type']>('Test');
  const [qlProjectId, setQlProjectId] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const effectiveQuickProjectId =
    data.projects.some((p) => p.id === qlProjectId) ? qlProjectId : (data.projects[0]?.id ?? '');

  const projectTitle = (id: string) => data.projects.find((item) => item.id === id)?.title ?? 'Missing project';

  const quickLog = () => {
    const title = qlTitle.trim();
    if (!title || !effectiveQuickProjectId) return;
    const entry: LabEntry = {
      id: newElectronicsId('lab'),
      projectId: effectiveQuickProjectId,
      type: qlType,
      title,
      date: isoDay(),
      status: 'Planned',
      minutes: 60,
      expected: '',
      observed: '',
      notes: '',
    };
    setData((current) => ({ ...current, lab: [entry, ...current.lab] }));
    setSelectedId(entry.id);
    setInspectorOpen(true);
    setQlTitle('');
    setConfirmDeleteId(null);
  };

  const patchEntry = (id: string, patch: Partial<LabEntry>) =>
    setData((current) => ({
      ...current,
      lab: current.lab.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));

  const removeEntry = (id: string) => {
    setData((current) => ({ ...current, lab: current.lab.filter((item) => item.id !== id) }));
    if (selectedId === id) setSelectedId(null);
    setConfirmDeleteId(null);
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...data.lab]
      .filter((item) => {
        if (statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (projectFilter && item.projectId !== projectFilter) return false;
        if (!needle) return true;
        return [item.title, item.type, item.expected, item.observed, item.notes, projectTitle(item.projectId)]
          .join(' ')
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.lab, data.projects, query, statusFilter, projectFilter]);

  const selected = useMemo(() => {
    if (selectedId) {
      const exact = data.lab.find((e) => e.id === selectedId);
      if (exact) return exact;
    }
    return filtered[0] ?? data.lab[0] ?? null;
  }, [data.lab, filtered, selectedId]);

  const linkedProject = selected ? data.projects.find((p) => p.id === selected.projectId) ?? null : null;

  const totalMinutes = useMemo(() => data.lab.reduce((sum, e) => sum + e.minutes, 0), [data.lab]);
  const passedCount = data.lab.filter((e) => e.status === 'Passed' || e.status === 'Done').length;
  const failedCount = data.lab.filter((e) => e.status === 'Failed').length;
  const passPct = data.lab.length > 0 ? Math.round((passedCount / data.lab.length) * 100) : 0;

  return (
    <div
      data-testid="electronics-lab-notebook"
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-background"
    >
      {/* LEFT MAIN PANE: QUICK-LOG + FILTERS + BENCH LOG LIST */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean Notebook Header with Underline Tabs */}
        <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/30 px-5">
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" aria-hidden="true" />
              <h1 className="text-sm font-semibold text-foreground">Build &amp; Test</h1>
            </div>

            <div
              role="tablist"
              aria-label="Filter bench entries by status"
              className="flex h-12 items-stretch gap-1"
            >
              {(['all', ...LAB_STATUSES] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === s}
                  onClick={() => setStatusFilter(s)}
                  className={cn(
                    'relative flex items-center px-2 text-xs font-medium capitalize transition-colors',
                    statusFilter === s
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {s === 'all' ? 'All' : s}
                  {statusFilter === s && (
                    <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary" />
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono tabular-nums text-muted-foreground">
              Pass <strong className="text-foreground">{passPct}%</strong>
            </span>
            {failedCount > 0 && (
              <span className="font-mono font-medium text-destructive">{failedCount} failed</span>
            )}
            <span className="hidden font-mono tabular-nums text-muted-foreground sm:inline">
              {(totalMinutes / 60).toFixed(1)}h bench
            </span>
          </div>
        </header>

        {/* Inline Quick-Log Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            quickLog();
          }}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/20 px-5 py-2.5 text-xs"
        >
          <Input
            value={qlTitle}
            onChange={(e) => setQlTitle(e.target.value)}
            placeholder={
              data.projects.length === 0
                ? 'Create an electronics project first to log bench runs…'
                : 'Log test or bring-up measurement (e.g. +3V3 rail ripple check)…'
            }
            aria-label="Bench entry title"
            disabled={data.projects.length === 0}
            className="h-8 min-w-48 flex-1 bg-background text-xs"
          />
          <select
            aria-label="Bench entry type"
            value={qlType}
            disabled={data.projects.length === 0}
            onChange={(e) => setQlType(e.target.value as LabEntry['type'])}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
          >
            {LAB_ENTRY_TYPES.map((tp) => (
              <option key={tp} value={tp}>
                {tp}
              </option>
            ))}
          </select>
          <select
            aria-label="Bench entry project"
            value={effectiveQuickProjectId}
            disabled={data.projects.length === 0}
            onChange={(e) => setQlProjectId(e.target.value)}
            className="h-8 max-w-44 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
          >
            {data.projects.length === 0 ? (
              <option value="">No projects</option>
            ) : (
              data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))
            )}
          </select>
          <Button
            type="submit"
            size="sm"
            disabled={!qlTitle.trim() || !effectiveQuickProjectId}
            className="h-8 gap-1 px-3 text-xs"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Log
          </Button>
        </form>

        {/* Search & Project Filter Row */}
        <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-5 py-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search measurements, expected/observed, notes…"
              aria-label="Search bench entries"
              className="h-8 bg-background pl-8 text-xs"
            />
          </div>
          {data.projects.length > 0 && (
            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="h-8 max-w-48 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
            >
              <option value="">All projects</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {filtered.length} run{filtered.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Bench Log List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="mx-auto max-w-5xl">
          {data.projects.length === 0 ? (
            <div className="mx-auto mt-10 max-w-md rounded-lg border border-dashed border-border p-8 text-center">
              <CircuitBoard className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">Add an electronics project first</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Bench runs link to a hardware project so bring-up measurements stay tied to the right revision.
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="mx-auto mt-10 max-w-md rounded-lg border border-dashed border-border p-8 text-center">
              <FlaskConical className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">
                {data.lab.length === 0 ? 'No bench entries yet' : 'No matching bench entries'}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Log bring-up checks, scope measurements, and pass/fail verdicts above.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface/20">
              {filtered.map((item) => {
                const isSelected = inspectorOpen && selected?.id === item.id;
                const completed = item.status === 'Done' || item.status === 'Passed';
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setSelectedId(item.id);
                      setInspectorOpen(true);
                      setConfirmDeleteId(null);
                    }}
                    className={cn(
                      'cursor-pointer transition-colors',
                      isSelected ? 'bg-primary/8' : 'hover:bg-surface/60',
                    )}
                  >
                    <div className="flex items-start gap-3 px-4 py-3">
                      <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={completed}
                          aria-label={`Mark ${item.title} complete`}
                          onCheckedChange={(checked) =>
                            patchEntry(item.id, { status: checked === true ? 'Done' : 'In progress' })
                          }
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'truncate text-sm font-medium',
                              completed ? 'text-muted-foreground line-through' : 'text-foreground',
                            )}
                          >
                            {item.title}
                          </span>
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {item.type}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{projectTitle(item.projectId)}</span>
                          <span>·</span>
                          <span className="font-mono">{item.date}</span>
                          <span>·</span>
                          <span className="font-mono tabular-nums">{item.minutes}m</span>
                        </div>
                        {(item.expected.trim() || item.observed.trim()) && (
                          <div className="mt-2 grid gap-2 rounded-md border border-border/60 bg-background/70 px-3 py-1.5 text-xs sm:grid-cols-2">
                            <div className="min-w-0 truncate">
                              <span className="text-muted-foreground">Expected: </span>
                              <span className="font-mono text-foreground">{item.expected || '—'}</span>
                            </div>
                            <div className="min-w-0 truncate">
                              <span className="text-muted-foreground">Observed: </span>
                              <span
                                className={cn(
                                  'font-mono',
                                  item.status === 'Failed'
                                    ? 'font-medium text-destructive'
                                    : item.status === 'Passed'
                                      ? 'font-medium text-success'
                                      : 'text-foreground',
                                )}
                              >
                                {item.observed || '—'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => patchEntry(item.id, { status: 'Passed' })}
                          className={cn(
                            'rounded border px-2 py-0.5 text-xs font-medium transition-colors',
                            item.status === 'Passed'
                              ? 'border-success/50 bg-success/15 text-success'
                              : 'border-border bg-background text-muted-foreground hover:text-success',
                          )}
                        >
                          Pass
                        </button>
                        <button
                          type="button"
                          onClick={() => patchEntry(item.id, { status: 'Failed' })}
                          className={cn(
                            'rounded border px-2 py-0.5 text-xs font-medium transition-colors',
                            item.status === 'Failed'
                              ? 'border-destructive/50 bg-destructive/15 text-destructive'
                              : 'border-border bg-background text-muted-foreground hover:text-destructive',
                          )}
                        >
                          Fail
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
      </main>

      {/* ON-DEMAND BENCH ENTRY INSPECTOR */}
      {inspectorOpen && selected && (
      <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25 text-xs xl:w-96">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="font-medium text-foreground">Bench run details</span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{selected.date}</span>
            <button
              type="button"
              aria-label="Close bench inspector"
              onClick={() => setInspectorOpen(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="space-y-3.5">
              {/* Inline Title */}
              <label className="block space-y-1">
                <span className="text-[11px] text-muted-foreground">Title</span>
                <Input
                  value={selected.title}
                  onChange={(e) => patchEntry(selected.id, { title: e.target.value })}
                  className="h-8 bg-background text-xs font-semibold"
                />
              </label>

              {/* Status Pills */}
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Status</span>
                <div className="flex flex-wrap gap-1">
                  {LAB_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchEntry(selected.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                        selected.status === st
                          ? st === 'Failed'
                            ? 'border-destructive bg-destructive/15 text-destructive'
                            : st === 'Passed' || st === 'Done'
                              ? 'border-success bg-success/15 text-success'
                              : 'border-primary bg-primary/15 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Type & Project */}
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Type</span>
                  <select
                    aria-label="Entry type"
                    value={selected.type}
                    onChange={(e) => patchEntry(selected.id, { type: e.target.value as LabEntry['type'] })}
                    className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {LAB_ENTRY_TYPES.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Project</span>
                  <select
                    aria-label="Entry project"
                    value={selected.projectId}
                    onChange={(e) => patchEntry(selected.id, { projectId: e.target.value })}
                    className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Date, Minutes, Day block */}
              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 space-y-1">
                  <span className="text-[11px] text-muted-foreground">Date</span>
                  <Input
                    type="date"
                    value={selected.date}
                    onChange={(e) => patchEntry(selected.id, { date: e.target.value })}
                    className="h-7 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Minutes</span>
                  <Input
                    type="number"
                    min={0}
                    value={selected.minutes}
                    onChange={(e) => patchEntry(selected.id, { minutes: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-7 bg-background font-mono text-xs tabular-nums"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-muted-foreground">Day block</span>
                <select
                  aria-label="Day block"
                  value={selected.blockId ?? ''}
                  onChange={(e) =>
                    patchEntry(selected.id, { blockId: (e.target.value || undefined) as LabEntry['blockId'] })
                  }
                  className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">Unblocked</option>
                  {DAY_BLOCKS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>

              {/* Expected vs Observed */}
              <div className="space-y-2 rounded-lg border border-border bg-background/70 p-2.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Expected vs. Observed
                </span>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">Expected</span>
                  <Input
                    value={selected.expected}
                    onChange={(e) => patchEntry(selected.id, { expected: e.target.value })}
                    placeholder="e.g. 3.30V ±1%, <15mVpp ripple"
                    className="h-7 bg-background text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">Observed</span>
                  <Input
                    value={selected.observed}
                    onChange={(e) => patchEntry(selected.id, { observed: e.target.value })}
                    placeholder="Measured value on scope / DMM…"
                    className={cn(
                      'h-7 bg-background text-xs',
                      selected.status === 'Failed' && 'border-destructive/50',
                      selected.status === 'Passed' && 'border-success/50',
                    )}
                  />
                </label>
              </div>

              {/* Findings / Measurements */}
              <label className="block space-y-1">
                <span className="text-[11px] text-muted-foreground">Findings / Measurements</span>
                <Textarea
                  rows={5}
                  value={selected.notes}
                  onChange={(e) => patchEntry(selected.id, { notes: e.target.value })}
                  placeholder="Scope captures, probe points, thermal readings, root cause, bodge details…"
                  className="resize-none bg-background text-xs"
                />
              </label>

              {/* Linked Project Next Action */}
              {linkedProject && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">
                    Next Action ({linkedProject.title})
                  </span>
                  <Input
                    value={linkedProject.nextAction}
                    onChange={(e) =>
                      setData((current) => ({
                        ...current,
                        projects: current.projects.map((p) =>
                          p.id === linkedProject.id ? { ...p, nextAction: e.target.value } : p,
                        ),
                      }))
                    }
                    placeholder="Next step on the bench…"
                    className="h-7 bg-background text-xs"
                  />
                </label>
              )}

              {/* Two-step inline delete */}
              <div className="border-t border-border pt-3">
                {confirmDeleteId === selected.id ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2">
                    <span className="text-[11px] font-medium text-destructive">Delete this bench entry?</span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => removeEntry(selected.id)}
                      >
                        Confirm
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-full gap-1.5 text-[11px] text-destructive hover:text-destructive"
                    onClick={() => setConfirmDeleteId(selected.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Delete bench entry
                  </Button>
                )}
              </div>
            </div>
        </div>
      </aside>
      )}
    </div>
  );
}

export function ElectronicsDashboardView({ navigateView }: WorkspaceViewProps) {
  const [data] = useElectronicsStore();
  const active = data.projects.filter((item) => !['Done', 'Archived'].includes(item.status));
  const missingNext = active.filter((item) => !item.nextAction.trim());
  const blocked = blockedBom(data);
  const low = lowStockParts(data);
  const failed = data.lab.filter((item) => item.status === 'Failed');
  const passed = data.lab.filter((item) => item.status === 'Passed').length;

  const goTo = (view: string, label: string) => (
    <Button size="sm" variant="ghost" onClick={() => navigateView(view)}>
      {label}
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Button>
  );

  if (data.projects.length === 0 && data.parts.length === 0) {
    return (
      <ViewShell
        title="Electronics overview"
        icon={Wrench}
        subtitle="Active builds, blocked parts, low stock, failed tests, open revisions, and finished artifacts."
      >
        <DashboardEmpty
          icon={CircuitBoard}
          title="The bench is empty"
          description="Add a project or a component and this overview will track builds, stock and test results."
          action={
            <Button size="sm" onClick={() => navigateView('electronics-projects')}>
              Start a project
            </Button>
          }
        />
      </ViewShell>
    );
  }

  /** Only the stages that actually hold work: an all-zero ladder is noise. */
  const pipeline = ELECTRONICS_PROJECT_STATUSES.filter((status) => status !== 'Archived')
    .map((status) => ({ status, count: data.projects.filter((item) => item.status === status).length }))
    .filter((stage) => stage.count > 0);

  const recentLab = [...data.lab].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const projectTitle = (id?: string) => data.projects.find((item) => item.id === id)?.title;

  return (
    <ViewShell
      title="Electronics overview"
      icon={Wrench}
      subtitle="Active builds, blocked parts, low stock, failed tests, open revisions, and finished artifacts."
      actions={goTo('electronics-projects', 'Projects')}
      bodyClassName="space-y-4 p-4"
    >
      <MetricRow className="xl:grid-cols-6">
        <Metric
          label="Active builds"
          value={active.length}
          detail={missingNext.length ? `${missingNext.length} without a next action` : 'all have a next action'}
          tone={missingNext.length ? 'warning' : 'default'}
          onOpen={() => navigateView('electronics-projects')}
        />
        <Metric
          label="Blocked BOM"
          value={blocked.length}
          tone={blocked.length ? 'warning' : 'success'}
          detail={blocked.length ? 'waiting on parts' : 'nothing blocked'}
          onOpen={() => navigateView('electronics-parts')}
        />
        <Metric
          label="Low stock"
          value={low.length}
          tone={low.length ? 'warning' : 'success'}
          detail={low.length ? low.map((item) => item.name).join(', ') : 'stock is healthy'}
          onOpen={() => navigateView('electronics-parts')}
        />
        <Metric
          label="Failed tests"
          value={failed.length}
          tone={failed.length ? 'danger' : 'success'}
          detail={failed.length ? 'need diagnosis' : 'none open'}
          onOpen={() => navigateView('electronics-lab')}
        />
        <Metric label="Passed tests" value={passed} detail="verified on the bench" />
        <Metric
          label="Finished"
          value={data.projects.filter((item) => item.status === 'Done').length}
          detail="shipped builds"
        />
      </MetricRow>

      <DashboardGrid>
        <Panel
          title="Build pipeline"
          icon={CircuitBoard}
          description={pipeline.length ? undefined : 'No projects in flight.'}
          actions={goTo('electronics-projects', 'Projects')}
          className="xl:col-span-2"
        >
          {pipeline.length === 0 ? (
            <EmptyPanel
              icon={CircuitBoard}
              title="Nothing in the pipeline"
              description="Projects appear here as they move from idea to done."
            />
          ) : (
            <ul className="space-y-2.5">
              {pipeline.map(({ status, count }) => (
                <li key={status}>
                  <div className="mb-1 flex items-baseline gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-medium">{status}</span>
                    <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">{count}</span>
                  </div>
                  <Progress
                    value={data.projects.length ? (count / data.projects.length) * 100 : 0}
                    aria-label={`${status}: ${count} project${count === 1 ? '' : 's'}`}
                    className="h-1.5"
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Bench health" icon={Wrench}>
          <HealthSummary
            allClear="Every build has a next action, nothing is blocked, and stock is healthy."
            checks={[
              {
                okay: missingNext.length === 0,
                message: `${missingNext.length} active project${missingNext.length === 1 ? '' : 's'} need a next action.`,
                action: goTo('electronics-projects', 'Open'),
              },
              {
                okay: blocked.length === 0,
                message: `${blocked.length} BOM line${blocked.length === 1 ? '' : 's'} still need parts.`,
                action: goTo('electronics-parts', 'Order'),
              },
              {
                okay: failed.length === 0,
                message: `${failed.length} failed test${failed.length === 1 ? '' : 's'} need diagnosis.`,
                action: goTo('electronics-lab', 'Lab'),
              },
              {
                okay: low.length === 0,
                message: `${low.length} component${low.length === 1 ? '' : 's'} at or below the reorder threshold.`,
                action: goTo('electronics-parts', 'Restock'),
              },
            ]}
          />
        </Panel>

        <Panel
          title="Recent bench work"
          icon={FlaskConical}
          actions={goTo('electronics-lab', 'Build & test')}
          bodyClassName="p-0"
          className="xl:col-span-3"
        >
          {recentLab.length === 0 ? (
            <EmptyPanel
              icon={FlaskConical}
              title="Nothing tested yet"
              description="Log a bring-up or a test and the result shows up here."
            />
          ) : (
            <ListRows>
              {recentLab.map((entry) => (
                <ListRow
                  key={entry.id}
                  title={entry.title}
                  detail={[projectTitle(entry.projectId), entry.observed || entry.expected].filter(Boolean).join(' · ')}
                  meta={
                    <>
                      <span className="font-mono">{entry.date}</span>
                      <StatusBadge status={entry.status} overrides={{ passed: 'success', failed: 'destructive' }} />
                    </>
                  }
                  onOpen={() => navigateView('electronics-lab')}
                />
              ))}
            </ListRows>
          )}
        </Panel>
      </DashboardGrid>
    </ViewShell>
  );
}
