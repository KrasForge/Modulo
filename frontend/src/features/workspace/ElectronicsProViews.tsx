import { useMemo, useState } from 'react';
import { CircuitBoard, Cpu, Download, FileUp, GitBranch, Plus, ShoppingCart, Trash2, Truck, Wrench } from 'lucide-react';
import { Badge, Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
import { Choice, ConfirmDelete, EmptyPanel, Field, FieldGroup, LinkOut, Panel, RecordSheet, ViewShell } from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { isoDate } from './planner';
import { useSearchParams } from 'react-router-dom';
import { StockPanel } from './stock/StockPanel';
import { useElectronicsStore } from './useElectronicsStore';
import { TrendChart } from './KitWidgets';
import {
  BOARD_STATUSES,
  FAB_HOUSES,
  FPGA_TOOLCHAINS,
  SIMULATION_STATES,
  newElectronicsId,
  type BoardRevision,
  type ElectronicsData,
  type FpgaBuild,
  type FpgaDesign,
} from './electronicsWorkbench';
import {
  RESOURCES,
  boardNames,
  boardRevisions,
  cartCsv,
  checklistDone,
  designBuilds,
  importKicadBom,
  latestBuildCheck,
  markCartOrdered,
  newBoardRevision,
  openErrata,
  parseKicadBom,
  projectCost,
  removeDesign,
  shortages,
  spinRevision,
  timingMet,
  utilisation,
  vendorCarts,
  type KicadBomLine,
} from './electronicsOps';

type Persist = (update: (current: ElectronicsData) => ElectronicsData) => boolean;
const money = (value: number | undefined): string => value === undefined ? '—' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(value);
const num = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
const numText = (value: number | undefined): string => value === undefined ? '' : String(value);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

// ── PCB revisions ──────────────────────────────────────────────────────────

const STEP_TONE = (step: number, current: number) => step < current ? 'bg-primary text-primary-foreground' : step === current ? 'bg-primary/20 text-foreground ring-2 ring-primary' : 'bg-muted text-muted-foreground';

function BoardFields({ data, draft, setDraft }: { data: ElectronicsData; draft: BoardRevision; setDraft: (next: BoardRevision) => void }) {
  return (
    <>
      <FieldGroup legend="Board" columns={2}>
        <Field label="Board"><Input value={draft.board} onChange={(event) => setDraft({ ...draft, board: event.target.value })} placeholder="Courant DAC" /></Field>
        <Field label="Revision"><Input value={draft.revision} onChange={(event) => setDraft({ ...draft, revision: event.target.value })} /></Field>
        <Choice label="Project" value={draft.projectId} clearable clearLabel="None" placeholder="None" options={data.projects.map((project) => ({ value: project.id, label: project.title }))} onChange={(projectId) => setDraft({ ...draft, projectId: projectId || undefined })} />
        <Choice label="Status" value={draft.status} options={BOARD_STATUSES} onChange={(status) => setDraft({ ...draft, status: status as BoardRevision['status'] })} />
        <Field label="Repository"><Input value={draft.repository ?? ''} onChange={(event) => setDraft({ ...draft, repository: event.target.value || undefined })} /></Field>
        <Field label="KiCad commit"><Input value={draft.commit ?? ''} onChange={(event) => setDraft({ ...draft, commit: event.target.value || undefined })} /></Field>
        <Field label="Gerbers (link or path)" className="sm:col-span-2"><Input value={draft.gerbers ?? ''} onChange={(event) => setDraft({ ...draft, gerbers: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Fab order" columns={2}>
        <Choice label="Fab" value={draft.fab} options={FAB_HOUSES} onChange={(fab) => setDraft({ ...draft, fab: fab as BoardRevision['fab'] })} />
        <Field label="Quantity"><Input inputMode="numeric" value={String(draft.quantity)} onChange={(event) => setDraft({ ...draft, quantity: Math.max(1, Math.round(num(event.target.value) ?? 1)) })} /></Field>
        <Field label="Cost incl. shipping"><Input inputMode="decimal" value={numText(draft.cost)} onChange={(event) => setDraft({ ...draft, cost: num(event.target.value) })} /></Field>
        <Field label="Ordered on"><Input type="date" value={draft.orderedOn ?? ''} onChange={(event) => setDraft({ ...draft, orderedOn: event.target.value || undefined })} /></Field>
        <Field label="Order reference"><Input value={draft.orderReference ?? ''} onChange={(event) => setDraft({ ...draft, orderReference: event.target.value || undefined })} /></Field>
        <Field label="Tracking"><Input value={draft.tracking ?? ''} onChange={(event) => setDraft({ ...draft, tracking: event.target.value || undefined })} /></Field>
        <Field label="Received on"><Input type="date" value={draft.receivedOn ?? ''} onChange={(event) => setDraft({ ...draft, receivedOn: event.target.value || undefined })} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></Field>
      </FieldGroup>
    </>
  );
}

function BoardPanel({ data, persist, board, today }: { data: ElectronicsData; persist: Persist; board: string; today: string }) {
  const revisions = boardRevisions(data, board);
  const [selectedId, setSelectedId] = useState(revisions.at(-1)?.id);
  const [editId, setEditId] = useState<string | null>(null);
  const [erratum, setErratum] = useState('');
  const selected = revisions.find((item) => item.id === selectedId) ?? revisions.at(-1)!;
  const step = BOARD_STATUSES.indexOf(selected.status);
  const patch = (update: Partial<BoardRevision>) => persist((current) => ({ ...current, boards: current.boards.map((item) => item.id === selected.id ? { ...item, ...update } : item) }));
  const done = selected.checklist.filter((item) => item.done).length;
  const checkPct = selected.checklist.length ? Math.round((done / selected.checklist.length) * 100) : 0;
  const carried = openErrata(data, board).filter((item) => !selected.errata.some((own) => own.id === item.id));
  const editing = data.boards.find((item) => item.id === editId) ?? null;
  const project = data.projects.find((item) => item.id === selected.projectId);

  return (
    <div className="space-y-5">
      {/* Board Hero + Revision Switcher + Order Stepper */}
      <section className="space-y-4 rounded-xl border border-border bg-surface/50 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                {project?.title ?? 'PCB Board'}
              </span>
              <span className="rounded-full bg-surface-2 px-2 py-px text-xxs font-medium text-muted-foreground">
                {selected.fab} · {selected.quantity} pcs
              </span>
            </div>
            <h2 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">{board}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 text-xs shadow-none"
              onClick={() => {
                let created: BoardRevision | undefined;
                if (persist((current) => { const result = spinRevision(current, selected.id); created = result.revision; return result.data; }) && created) {
                  setSelectedId(created.id);
                }
              }}
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
              Spin next revision
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={() => setEditId(selected.id)}
            >
              Edit rev {selected.revision}
            </Button>
          </div>
        </div>

        {/* Revision pills */}
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={`${board} revisions`}>
          {revisions.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === selected.id}
              onClick={() => setSelectedId(item.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors',
                item.id === selected.id
                  ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                  : 'border-border bg-background/70 text-muted-foreground hover:bg-surface hover:text-foreground',
              )}
            >
              <span className="font-semibold">Rev {item.revision}</span>
              <span className={cn('text-xxs', item.status === 'Superseded' && 'line-through')}>{item.status}</span>
            </button>
          ))}
        </div>

        {/* Bring-up Stepper */}
        <ol className="flex flex-wrap gap-1.5" aria-label="Order status">
          {BOARD_STATUSES.filter((status) => status !== 'Superseded').map((status, index) => (
            <li key={status}>
              <button
                type="button"
                onClick={() => patch({
                  status,
                  ...(status === 'Ordered' && !selected.orderedOn ? { orderedOn: today } : {}),
                  ...(status === 'Received' && !selected.receivedOn ? { receivedOn: today } : {}),
                })}
                aria-current={index === step ? 'step' : undefined}
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                  STEP_TONE(index, step),
                )}
              >
                {index + 1}. {status}
              </button>
            </li>
          ))}
        </ol>
      </section>

      {/* 2-Column Workspace: Checklist & Errata | Fab & Order Details */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-5">
          {/* Pre-order Checklist */}
          <section aria-label="Pre-order checklist" className="space-y-3 rounded-xl border border-border bg-surface/50 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Pre-order checklist
              </h3>
              <span className={cn('text-xs font-medium tabular-nums', checklistDone(selected) ? 'text-success' : 'text-muted-foreground')}>
                {done}/{selected.checklist.length}
              </span>
            </div>
            <Progress value={checkPct} className="h-1.5" />
            <div className="divide-y divide-border/60">
              {selected.checklist.map((item) => (
                <label key={item.id} className="flex cursor-pointer items-center gap-3 py-2 text-sm">
                  <Checkbox
                    checked={item.done}
                    onCheckedChange={(checked) =>
                      patch({
                        checklist: selected.checklist.map((entry) =>
                          entry.id === item.id ? { ...entry, done: checked === true } : entry,
                        ),
                      })
                    }
                  />
                  <span className={cn('text-xs sm:text-sm', item.done && 'text-muted-foreground line-through')}>
                    {item.label}
                  </span>
                </label>
              ))}
            </div>
            {!checklistDone(selected) && step < BOARD_STATUSES.indexOf('Ordered') && (
              <p className="text-xs text-warning">Finish the checklist before placing the fab order.</p>
            )}
          </section>

          {/* Errata & Bodges */}
          <section aria-label="Errata" className="space-y-3 rounded-xl border border-border bg-surface/50 p-4">
            <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Errata &amp; bodges on rev {selected.revision}
            </h3>
            {selected.errata.length === 0 ? (
              <p className="text-xs text-muted-foreground">No errata or bodge wires recorded.</p>
            ) : (
              <div className="divide-y divide-border/60 rounded-lg border border-border bg-background">
                {selected.errata.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                    {item.bodge && <Badge variant="warning" className="text-xxs">Bodge</Badge>}
                    <span className={cn('min-w-0 flex-1', item.fixedIn && 'text-muted-foreground line-through')}>
                      {item.text}
                    </span>
                    <div className="w-28">
                      <Choice
                        label="Fixed in"
                        layout="inspector"
                        value={item.fixedIn}
                        clearable
                        clearLabel="Not fixed"
                        placeholder="Not fixed"
                        options={revisions.filter((rev) => rev.id !== selected.id).map((rev) => rev.revision)}
                        onChange={(fixedIn) =>
                          patch({
                            errata: selected.errata.map((entry) =>
                              entry.id === item.id ? { ...entry, fixedIn: fixedIn || undefined } : entry,
                            ),
                          })
                        }
                      />
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove erratum: ${item.text}`}
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => patch({ errata: selected.errata.filter((entry) => entry.id !== item.id) })}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Input
                value={erratum}
                onChange={(event) => setErratum(event.target.value)}
                placeholder="Swapped BCLK/LRCK on J3…"
                aria-label="New erratum"
                className="h-8 min-w-44 flex-1 bg-background text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={!erratum.trim()}
                onClick={() => {
                  if (patch({ errata: [...selected.errata, { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: false }] })) setErratum('');
                }}
              >
                Add erratum
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={!erratum.trim()}
                onClick={() => {
                  if (patch({ errata: [...selected.errata, { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: true }] })) setErratum('');
                }}
              >
                Add bodge
              </Button>
            </div>
            {carried.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Still open from earlier revisions: {carried.map((item) => item.text).join('; ')}
              </p>
            )}
          </section>
        </div>

        {/* Right: Scannable Fab & Order Summary */}
        <aside className="space-y-4">
          <section className="space-y-3 rounded-xl border border-border bg-surface/50 p-4 text-xs">
            <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Fab &amp; order details
            </h3>
            <dl className="divide-y divide-border/60">
              <div className="flex justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Fab</dt>
                <dd className="font-medium text-foreground">{selected.fab} · {selected.quantity} pcs</dd>
              </div>
              <div className="flex justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Cost</dt>
                <dd className="font-medium tabular-nums text-foreground">{money(selected.cost)}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Ordered</dt>
                <dd className="tabular-nums text-foreground">{selected.orderedOn || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Received</dt>
                <dd className="tabular-nums text-foreground">{selected.receivedOn || '—'}</dd>
              </div>
              {selected.orderReference && (
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Order ref</dt>
                  <dd className="font-mono text-foreground">{selected.orderReference}</dd>
                </div>
              )}
              {selected.tracking && (
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Tracking</dt>
                  <dd className="font-mono text-foreground">{selected.tracking}</dd>
                </div>
              )}
              {selected.commit && (
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">KiCad commit</dt>
                  <dd className="font-mono text-foreground">{selected.commit}</dd>
                </div>
              )}
              {selected.repository && (
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Repository</dt>
                  <dd><LinkOut url={selected.repository} /></dd>
                </div>
              )}
              {selected.gerbers && (
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Gerbers</dt>
                  <dd className="truncate">
                    {/^https?:/.test(selected.gerbers) ? <LinkOut url={selected.gerbers} /> : selected.gerbers}
                  </dd>
                </div>
              )}
            </dl>
            {selected.notes && (
              <p className="border-t border-border/60 pt-2.5 leading-relaxed text-muted-foreground">
                {selected.notes}
              </p>
            )}
          </section>
        </aside>
      </div>

      <RecordSheet
        record={editing}
        onClose={() => setEditId(null)}
        title={editing ? `${editing.board} rev ${editing.revision}` : ''}
        renderEdit={(current, setCurrent) => <BoardFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, boards: current.boards.map((item) => item.id === next.id ? { ...next, board: next.board.trim() || item.board, revision: next.revision.trim() || item.revision } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={editing && <ConfirmDelete itemName={`${editing.board} rev ${editing.revision}`} itemLabel="board revision" onDelete={() => { persist((current) => ({ ...current, boards: current.boards.filter((item) => item.id !== editing.id) })); setEditId(null); setSelectedId(undefined); }} />}
      >
        <p className="text-sm text-muted-foreground">Choose Edit to change order details, links and status.</p>
      </RecordSheet>
    </div>
  );
}

export function PcbRevisionsView() {
  const [data, persist] = useElectronicsStore();
  const today = isoDate(new Date());
  const [draft, setDraft] = useState({ board: '', revision: 'A', projectId: '' });
  const boards = boardNames(data);
  const [activeBoard, setActiveBoard] = useState<string | null>(null);
  const shownBoard = boards.find((b) => b === activeBoard) ?? boards[0] ?? null;

  const add = () => {
    if (!draft.board.trim()) return;
    const name = draft.board.trim();
    if (persist((current) => ({ ...current, boards: [...current.boards, newBoardRevision(name, draft.revision.trim() || 'A', draft.projectId || undefined)] }))) {
      setDraft({ board: '', revision: 'A', projectId: '' });
      setActiveBoard(name);
    }
  };
  const inFlight = data.boards.filter((item) => ['Ordered', 'Shipped'].includes(item.status));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4">
        {boards.length > 0 ? (
          <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5">
            {boards.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setActiveBoard(b)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                  b === shownBoard ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {b}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-semibold text-foreground">PCB Revisions</span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {inFlight.length > 0 && (
            <span className="hidden items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs text-muted-foreground sm:inline-flex">
              <Truck className="size-3.5" aria-hidden="true" />
              {inFlight.length} in transit
            </span>
          )}
          <PopoverEditor title="New board">
            <Field label="Board name"><Input value={draft.board} onChange={(event) => setDraft({ ...draft, board: event.target.value })} placeholder="Courant DAC" /></Field>
            <Field label="First revision"><Input value={draft.revision} onChange={(event) => setDraft({ ...draft, revision: event.target.value })} /></Field>
            <Choice label="Project" value={draft.projectId} clearable clearLabel="None" placeholder="None" options={data.projects.map((project) => ({ value: project.id, label: project.title }))} onChange={(projectId) => setDraft({ ...draft, projectId })} />
            <Button onClick={add} disabled={!draft.board.trim()}><Plus className="size-4" aria-hidden="true" />Add board</Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-4 lg:p-6">
          {!shownBoard ? (
            <div className="rounded-xl border border-border bg-surface/40 p-10 text-center">
              <CircuitBoard className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">No boards yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a board to track revisions, pre-order checklists, fab orders, and errata.
              </p>
            </div>
          ) : (
            <BoardPanel key={shownBoard} data={data} persist={persist} board={shownBoard} today={today} />
          )}
        </div>
      </div>
    </div>
  );
}

// ── BOM & orders ───────────────────────────────────────────────────────────

export function BomOrdersView() {
  const [query] = useSearchParams();
  const [data, persist] = useElectronicsStore();
  const [projectId, setProjectId] = useState('');
  const [boards, setBoards] = useState('1');
  const [file, setFile] = useState<{ name: string; lines: KicadBomLine[]; errors: string[] } | null>(null);
  const [notice, setNotice] = useState('');
  const [orderRefs, setOrderRefs] = useState<Record<string, string>>({});
  const [vendorDraft, setVendorDraft] = useState('');
  const carts = useMemo(() => vendorCarts(data), [data]);
  const missing = useMemo(() => shortages(data), [data]);
  const projectsWithBom = data.projects.filter((project) => data.bom.some((item) => item.projectId === project.id));

  const read = (selected: File | undefined) => {
    if (!selected) return;
    const reader = new FileReader();
    reader.onload = () => setFile({ name: selected.name, ...parseKicadBom(String(reader.result ?? '')) });
    reader.readAsText(selected);
  };
  const runImport = () => {
    if (!file || !projectId) return;
    let message = '';
    if (persist((current) => { const result = importKicadBom(current, projectId, file.lines, Math.max(1, Math.round(num(boards) ?? 1))); message = `Imported ${plural(result.lines, 'line')}: ${result.matched} matched to stock, ${result.short} short.`; return result.data; })) { setNotice(message); setFile(null); }
  };
  const setVendor = (bomIds: string[], vendor: string) => persist((current) => ({ ...current, bom: current.bom.map((item) => bomIds.includes(item.id) ? { ...item, vendor: vendor || undefined } : item) }));

  return (
    <ViewShell title="BOM & orders" icon={ShoppingCart} subtitle="Import KiCad BOMs, see what stock covers, what each build costs, and one cart per vendor for what is missing.">
      <div className="flex flex-col gap-4">
        <Panel title="Import a KiCad BOM" icon={FileUp}>
          {data.projects.length === 0 ? <p className="text-sm text-muted-foreground">Add a project on the Projects tab first.</p> : (
            <div className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Choice label="Project" value={projectId} options={data.projects.map((project) => ({ value: project.id, label: project.title }))} onChange={setProjectId} />
                <Field label="Boards to build"><Input inputMode="numeric" value={boards} onChange={(event) => setBoards(event.target.value)} /></Field>
                <Field label="BOM CSV" hint="KiCad: Tools → Generate BOM, or the BOM table export."><Input type="file" accept=".csv,text/csv" onChange={(event) => read(event.target.files?.[0])} /></Field>
              </div>
              {file && (
                <p className="text-sm">{file.errors.length ? <span className="text-destructive">{file.errors[0]}</span> : `${plural(file.lines.length, 'line')} (${file.lines.reduce((sum, line) => sum + line.quantity, 0)} parts per board) in ${file.name}. Re-importing replaces this project's earlier import.`}</p>
              )}
              <div><Button type="button" disabled={!file?.lines.length || !projectId} onClick={runImport}>Import into project</Button></div>
              {notice && <p role="status" className="text-sm">{notice}</p>}
            </div>
          )}
        </Panel>

        <StockPanel data={data} wanted={query.get('check') ?? ''} />

        {projectsWithBom.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {projectsWithBom.map((project) => {
              const cost = projectCost(data, project.id);
              return (
                <div key={project.id} className="rounded-md border border-border p-3">
                  <p className="truncate text-xs text-muted-foreground">{project.title}</p>
                  <p className="text-2xl font-semibold tabular-nums">{money(cost.total)}</p>
                  <p className="text-xxs text-muted-foreground">{plural(cost.lines, 'BOM line')}{cost.unpriced ? ` · ${cost.unpriced} without a price` : ''}</p>
                </div>
              );
            })}
          </div>
        )}

        <Panel title="Short on stock" icon={Wrench} bodyClassName="p-0">
          {missing.length === 0 ? <EmptyPanel title="Stock covers every open BOM line" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Parts short across open BOMs</caption>
                <thead className="text-left text-xs text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">Part</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Needed</th><th scope="col" className="px-3 py-1.5 text-right font-medium">In stock</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Missing</th><th scope="col" className="px-3 py-1.5 font-medium">For</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {missing.map((item) => (
                    <tr key={`${item.description}-${item.mpn}`}>
                      <td className="px-3 py-1.5">{item.description}{item.mpn && <span className="block font-mono text-xxs text-muted-foreground">{item.mpn}</span>}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{item.needed}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{item.inStock}</td>
                      <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-destructive">{item.missing}</td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">{item.projects.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <section aria-label="Vendor carts" className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium"><ShoppingCart className="size-4 text-muted-foreground" aria-hidden="true" />Carts by vendor</h3>
          {carts.length === 0 ? <EmptyPanel title="Nothing to order" description="BOM lines marked Need show up here, one cart per vendor." /> : (
            <div className="grid gap-3 lg:grid-cols-2">
              {carts.map((cart) => (
                <div key={cart.vendor} className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="text-base font-semibold">{cart.vendor}</h4>
                    <span className="text-lg font-semibold tabular-nums">{money(cart.subtotal)}</span>
                  </div>
                  {cart.freeShippingAt !== undefined && (
                    <div className="flex flex-col gap-1">
                      <div className="h-2 overflow-hidden rounded-sm bg-muted"><span className={cn('block h-2', cart.toFreeShipping === 0 ? 'bg-success' : 'bg-primary')} style={{ width: `${Math.min(100, (cart.subtotal / cart.freeShippingAt) * 100)}%` }} /></div>
                      <p className="text-xxs text-muted-foreground">{cart.toFreeShipping === 0 ? 'Free shipping reached' : `${money(cart.toFreeShipping)} more for free shipping (${money(cart.freeShippingAt)})`}</p>
                    </div>
                  )}
                  <ul className="flex flex-col divide-y divide-border text-sm">
                    {cart.lines.map((line) => (
                      <li key={`${line.mpn}-${line.description}`} className="flex flex-wrap items-center gap-2 py-1">
                        <span className="w-10 text-right font-semibold tabular-nums">{line.quantity}×</span>
                        <span className="min-w-0 flex-1 truncate">{line.description}{line.mpn && <span className="ml-1 font-mono text-xxs text-muted-foreground">{line.mpn}</span>}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{line.unitPrice !== undefined ? money(line.unitPrice * line.quantity) : 'no price'}</span>
                        {cart.vendor === 'Unassigned' && <div className="w-32"><Choice label={`Vendor for ${line.description}`} layout="inspector" value="" placeholder="Assign vendor" options={data.vendors.map((vendor) => vendor.name)} onChange={(vendor) => setVendor(line.bomIds, vendor)} /></div>}
                      </li>
                    ))}
                  </ul>
                  {cart.vendor !== 'Unassigned' && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => download(`${cart.vendor.toLowerCase()}-cart-${isoDate(new Date())}.csv`, cartCsv(cart))}><Download className="size-4" aria-hidden="true" />CSV for {cart.vendor}</Button>
                      <Input value={orderRefs[cart.vendor] ?? ''} onChange={(event) => setOrderRefs({ ...orderRefs, [cart.vendor]: event.target.value })} placeholder="Order number" aria-label={`${cart.vendor} order number`} className="h-8 w-36" />
                      <Button type="button" size="sm" onClick={() => persist((current) => markCartOrdered(current, cart, orderRefs[cart.vendor]))}>Mark ordered</Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="text-xxs text-muted-foreground">The CSV has the manufacturer part number and quantity first — the two columns Mouser’s, DigiKey’s, Reichelt’s and LCSC’s BOM upload ask you to map.</p>
        </section>

        <Panel title="Vendors & free shipping" icon={Truck}>
          <div className="flex flex-col gap-2">
            {data.vendors.map((vendor, index) => (
              <div key={vendor.name} className="flex items-center gap-2 text-sm">
                <span className="w-28">{vendor.name}</span>
                <Input inputMode="decimal" value={numText(vendor.freeShippingAt)} placeholder="Free shipping from…" aria-label={`${vendor.name} free shipping threshold`} className="h-8 w-44" onChange={(event) => persist((current) => ({ ...current, vendors: current.vendors.map((item, position) => position === index ? { ...item, freeShippingAt: num(event.target.value) } : item) }))} />
                <button type="button" aria-label={`Remove ${vendor.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => persist((current) => ({ ...current, vendors: current.vendors.filter((_, position) => position !== index) }))}><Trash2 className="size-3.5" /></button>
              </div>
            ))}
            <div className="flex gap-1.5">
              <Input value={vendorDraft} onChange={(event) => setVendorDraft(event.target.value)} placeholder="Add vendor" aria-label="New vendor" className="h-8 w-44" />
              <Button type="button" size="sm" variant="outline" disabled={!vendorDraft.trim() || data.vendors.some((vendor) => vendor.name.toLowerCase() === vendorDraft.trim().toLowerCase())} onClick={() => { if (persist((current) => ({ ...current, vendors: [...current.vendors, { name: vendorDraft.trim() }] }))) setVendorDraft(''); }}>Add</Button>
            </div>
            <p className="text-xxs text-muted-foreground">Thresholds change; enter the current one from the vendor’s site.</p>
          </div>
        </Panel>
      </div>
    </ViewShell>
  );
}

// ── FPGA builds ────────────────────────────────────────────────────────────

const blankDesign = (): FpgaDesign => ({ id: newElectronicsId('fpga'), name: '', device: '', toolchain: 'Vivado', capacity: {}, notes: '' });
const blankBuild = (designId: string): FpgaBuild => ({ id: newElectronicsId('build'), designId, date: isoDate(new Date()), simulation: 'Not run', notes: '' });

function DesignFields({ data, draft, setDraft }: { data: ElectronicsData; draft: FpgaDesign; setDraft: (next: FpgaDesign) => void }) {
  return (
    <>
      <FieldGroup legend="Design" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Courant wave core" /></Field>
        <Field label="Device"><Input value={draft.device} onChange={(event) => setDraft({ ...draft, device: event.target.value })} placeholder="XC7A35T-1CPG236C" /></Field>
        <Choice label="Toolchain" value={draft.toolchain} options={FPGA_TOOLCHAINS} onChange={(toolchain) => setDraft({ ...draft, toolchain: toolchain as FpgaDesign['toolchain'] })} />
        <Field label="Target clock (MHz)"><Input inputMode="decimal" value={numText(draft.targetMhz)} onChange={(event) => setDraft({ ...draft, targetMhz: num(event.target.value) })} /></Field>
        <Choice label="Project" value={draft.projectId} clearable clearLabel="None" placeholder="None" options={data.projects.map((project) => ({ value: project.id, label: project.title }))} onChange={(projectId) => setDraft({ ...draft, projectId: projectId || undefined })} />
      </FieldGroup>
      <FieldGroup legend="Device capacity" columns={2}>
        {RESOURCES.map((resource) => <Field key={resource.key} label={resource.label}><Input inputMode="numeric" value={numText(draft.capacity[resource.key])} onChange={(event) => setDraft({ ...draft, capacity: { ...draft.capacity, [resource.key]: num(event.target.value) } })} /></Field>)}
      </FieldGroup>
    </>
  );
}

function DesignPanel({ data, persist, design }: { data: ElectronicsData; persist: Persist; design: FpgaDesign }) {
  const builds = designBuilds(data, design.id);
  const latest = builds.at(-1);
  const check = latestBuildCheck(data, design);
  const usage = latest ? utilisation(design, latest) : undefined;
  const [build, setBuild] = useState(() => blankBuild(design.id));
  const [editing, setEditing] = useState<FpgaDesign | null>(null);
  const [chartTab, setChartTab] = useState<'fmax' | 'lut'>('fmax');
  const log = () => { if (persist((current) => ({ ...current, fpgaBuilds: [...current.fpgaBuilds, build] }))) setBuild(blankBuild(design.id)); };

  return (
    <div className="space-y-5">
      {/* Design Hero */}
      <section className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-surface/50 p-5">
        <div>
          <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
            {[design.device, design.toolchain, design.targetMhz ? `Target ${design.targetMhz} MHz` : ''].filter(Boolean).join(' · ')}
          </span>
          <h2 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">{design.name}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {check?.met !== undefined && (
            <Badge variant={check.met ? 'success' : 'destructive'}>
              {check.met ? 'Timing met' : 'Timing failed'}
            </Badge>
          )}
          {latest && (
            <Badge variant={latest.simulation === 'Passing' ? 'success' : latest.simulation === 'Failing' ? 'destructive' : 'outline'}>
              Sim {latest.simulation.toLowerCase()}
            </Badge>
          )}
          <PopoverEditor title="Log build">
            <FieldGroup legend="Build" columns={2}>
              <Field label="Date"><Input type="date" value={build.date} onChange={(event) => setBuild({ ...build, date: event.target.value })} /></Field>
              <Field label="Commit"><Input value={build.commit ?? ''} onChange={(event) => setBuild({ ...build, commit: event.target.value || undefined })} /></Field>
              {RESOURCES.map((resource) => <Field key={resource.key} label={`${resource.label} used`}><Input inputMode="numeric" value={numText(build[resource.key])} onChange={(event) => setBuild({ ...build, [resource.key]: num(event.target.value) })} /></Field>)}
              <Field label="Fmax (MHz)"><Input inputMode="decimal" value={numText(build.fmax)} onChange={(event) => setBuild({ ...build, fmax: num(event.target.value) })} /></Field>
              <Field label="Worst slack (ns)" hint="WNS; negative fails timing."><Input inputMode="decimal" value={build.slack === undefined ? '' : String(build.slack)} onChange={(event) => { const value = event.target.value.trim(); const parsed = Number(value.replace(',', '.')); setBuild({ ...build, slack: value === '' || !Number.isFinite(parsed) ? undefined : parsed }); }} /></Field>
              <Choice label="Simulation" value={build.simulation} options={SIMULATION_STATES} onChange={(simulation) => setBuild({ ...build, simulation: simulation as FpgaBuild['simulation'] })} />
              <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={build.notes} onChange={(event) => setBuild({ ...build, notes: event.target.value })} placeholder="Pipelined the multiplier, retimed…" /></Field>
            </FieldGroup>
            <Button onClick={log} disabled={!build.date}><Plus className="size-4" aria-hidden="true" />Log build</Button>
          </PopoverEditor>
          <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setEditing(design)}>
            Edit
          </Button>
        </div>
      </section>

      {(check?.fmaxDrop !== undefined || (check?.lutGrowth ?? 0) > 10) && (
        <div className="rounded-xl border border-warning/40 bg-warning/5 px-4 py-3 text-xs text-foreground">
          Latest build: {[check?.fmaxDrop !== undefined ? `Fmax down ${check.fmaxDrop}%` : '', (check?.lutGrowth ?? 0) > 10 ? `LUTs up ${check!.lutGrowth}%` : ''].filter(Boolean).join(' · ')} compared with the build before.
        </div>
      )}

      {latest ? (
        <div className="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
          {/* Resource Utilisation Card */}
          <section aria-label="Utilisation" className="space-y-3 rounded-xl border border-border bg-surface/50 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Utilisation
              </h3>
              <span className="font-mono text-xxs text-muted-foreground">{latest.date}</span>
            </div>
            <div className="space-y-2.5">
              {RESOURCES.map((resource) => {
                const percent = usage?.[resource.key];
                return (
                  <div key={resource.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">{resource.label}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {percent === undefined ? (latest[resource.key] ?? '—') : `${percent}%`}
                      </span>
                    </div>
                    <Progress value={Math.min(100, percent ?? 0)} className="h-1.5" />
                  </div>
                );
              })}
            </div>
            <div className="border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
              Fmax <strong className="text-foreground">{latest.fmax ?? '—'} MHz</strong> · WNS{' '}
              <strong className={cn(check?.met === false ? 'text-destructive' : 'text-foreground')}>
                {latest.slack ?? '—'} ns
              </strong>
              {latest.commit ? ` · ${latest.commit}` : ''}
            </div>
          </section>

          {/* Single Spacious Trend Chart with Toggle */}
          <section className="space-y-3 rounded-xl border border-border bg-surface/50 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Build trend
              </h3>
              <div className="inline-flex rounded-lg border border-border/80 bg-background/70 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setChartTab('fmax')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-xs font-medium',
                    chartTab === 'fmax' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground',
                  )}
                >
                  Fmax (MHz)
                </button>
                <button
                  type="button"
                  onClick={() => setChartTab('lut')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-xs font-medium',
                    chartTab === 'lut' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground',
                  )}
                >
                  LUT (%)
                </button>
              </div>
            </div>
            {chartTab === 'fmax' ? (
              <TrendChart
                points={builds.filter((item) => item.fmax !== undefined).map((item) => ({ date: item.date, value: item.fmax! }))}
                label={`${design.name} Fmax`}
                unit="MHz"
              />
            ) : (
              <TrendChart
                points={builds.map((item) => ({ date: item.date, value: utilisation(design, item).lut })).filter((point): point is { date: string; value: number } => point.value !== undefined)}
                label={`${design.name} LUT use`}
                unit="%"
              />
            )}
          </section>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-surface/40 p-8 text-center text-xs text-muted-foreground">
          No builds logged yet. Use <strong>Log build</strong> above to record utilisation and timing.
        </div>
      )}

      {builds.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-border bg-surface/50">
          <div className="border-b border-border px-4 py-2.5 text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Build history ({builds.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">{design.name} builds</caption>
              <thead className="border-b border-border text-left text-xxs uppercase tracking-wider text-muted-foreground">
                <tr>
                  {['Date', 'Commit', 'LUT', 'FF', 'BRAM', 'DSP', 'Fmax', 'Slack', 'Sim', ''].map((head) => (
                    <th key={head} scope="col" className="px-3 py-2 font-medium">
                      {head || <span className="sr-only">Actions</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {[...builds].reverse().map((item) => {
                  const met = timingMet(design, item);
                  return (
                    <tr key={item.id} className="hover:bg-surface">
                      <td className="px-3 py-2 font-mono text-xxs text-muted-foreground">{item.date}</td>
                      <td className="px-3 py-2 font-mono text-xxs">{item.commit || '—'}</td>
                      {RESOURCES.map((resource) => (
                        <td key={resource.key} className="px-3 py-2 tabular-nums">
                          {item[resource.key] ?? '—'}
                        </td>
                      ))}
                      <td className="px-3 py-2 tabular-nums font-medium">{item.fmax ?? '—'}</td>
                      <td className={cn('px-3 py-2 tabular-nums', met === false && 'font-semibold text-destructive')}>
                        {item.slack ?? '—'}
                      </td>
                      <td className="px-3 py-2">{item.simulation}</td>
                      <td className="px-3 py-2 text-right">
                        <ConfirmDelete
                          itemName={`build of ${item.date}`}
                          itemLabel="build"
                          onDelete={() =>
                            persist((current) => ({
                              ...current,
                              fpgaBuilds: current.fpgaBuilds.filter((entry) => entry.id !== item.id),
                            }))
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <RecordSheet
        record={editing}
        onClose={() => setEditing(null)}
        title={editing?.name ?? ''}
        renderEdit={(current, setCurrent) => <DesignFields data={data} draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, fpgaDesigns: current.fpgaDesigns.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={editing && <ConfirmDelete itemName={editing.name} itemLabel="FPGA design" consequence="Its build history is deleted with it." onDelete={() => { persist((current) => removeDesign(current, editing.id)); setEditing(null); }} />}
      >
        <p className="text-sm text-muted-foreground">Choose Edit to change the device, toolchain, target clock or capacity.</p>
      </RecordSheet>
    </div>
  );
}

export function FpgaBuildsView() {
  const [data, persist] = useElectronicsStore();
  const [draft, setDraft] = useState(blankDesign);
  const [activeId, setActiveId] = useState<string | null>(null);
  const shown = data.fpgaDesigns.find((d) => d.id === activeId) ?? data.fpgaDesigns[0] ?? null;

  const add = () => {
    if (!draft.name.trim()) return;
    const created = { ...draft, name: draft.name.trim() };
    if (persist((current) => ({ ...current, fpgaDesigns: [...current.fpgaDesigns, created] }))) {
      setDraft(blankDesign());
      setActiveId(created.id);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4">
        {data.fpgaDesigns.length > 0 ? (
          <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60 p-0.5">
            {data.fpgaDesigns.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setActiveId(d.id)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                  d.id === shown?.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {d.name}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-semibold text-foreground">FPGA Builds</span>
        )}
        <div className="ml-auto">
          <PopoverEditor title="Add design">
            <DesignFields data={data} draft={draft} setDraft={setDraft} />
            <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add design</Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-4 lg:p-6">
          {!shown ? (
            <div className="rounded-xl border border-border bg-surface/40 p-10 text-center">
              <Cpu className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">No FPGA designs yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a design with its target clock and device capacity, then log build utilisation and timing.
              </p>
            </div>
          ) : (
            <DesignPanel key={shown.id} data={data} persist={persist} design={shown} />
          )}
        </div>
      </div>
    </div>
  );
}
