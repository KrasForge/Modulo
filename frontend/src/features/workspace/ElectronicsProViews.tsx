import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircuitBoard,
  ClipboardPaste,
  Cpu,
  Download,
  ExternalLink,
  FileUp,
  GitBranch,
  Plus,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import { parseFpgaReport } from './engineering/engineeringParsers';
import { Badge, Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
import { Choice, EmptyPanel, Field, Panel, ViewShell } from './viewkit';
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

const STEP_TONE = (step: number, current: number) =>
  step < current
    ? 'bg-primary text-primary-foreground'
    : step === current
      ? 'bg-primary/20 text-foreground ring-2 ring-primary'
      : 'bg-muted text-muted-foreground hover:text-foreground';

function safeExternalLink(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function BoardStudioPanel({
  data,
  persist,
  board,
  today,
  onBoardRemoved,
}: {
  data: ElectronicsData;
  persist: Persist;
  board: string;
  today: string;
  onBoardRemoved: () => void;
}) {
  const revisions = boardRevisions(data, board);
  const [selectedId, setSelectedId] = useState(revisions.at(-1)?.id);
  const [erratum, setErratum] = useState('');
  const [newCheckLabel, setNewCheckLabel] = useState('');
  const [fabOpen, setFabOpen] = useState(false);
  const [confirmDeleteRevId, setConfirmDeleteRevId] = useState<string | null>(null);

  const selected = revisions.find((item) => item.id === selectedId) ?? revisions.at(-1)!;
  const step = BOARD_STATUSES.indexOf(selected.status);
  const patch = (update: Partial<BoardRevision>) =>
    persist((current) => ({
      ...current,
      boards: current.boards.map((item) => (item.id === selected.id ? { ...item, ...update } : item)),
    }));

  const done = selected.checklist.filter((item) => item.done).length;
  const checkPct = selected.checklist.length ? Math.round((done / selected.checklist.length) * 100) : 0;
  const carried = openErrata(data, board).filter((item) => !selected.errata.some((own) => own.id === item.id));
  const project = data.projects.find((item) => item.id === selected.projectId);
  const repoHref = safeExternalLink(selected.repository);
  const gerbersHref = safeExternalLink(selected.gerbers);

  const addCustomCheck = () => {
    const label = newCheckLabel.trim();
    if (!label) return;
    if (patch({ checklist: [...selected.checklist, { id: newElectronicsId('check'), label, done: false }] })) {
      setNewCheckLabel('');
    }
  };

  const deleteRevision = () => {
    const remainingForBoard = revisions.filter((r) => r.id !== selected.id);
    persist((current) => ({
      ...current,
      boards: current.boards.filter((item) => item.id !== selected.id),
    }));
    setConfirmDeleteRevId(null);
    if (remainingForBoard.length === 0) {
      onBoardRemoved();
    } else {
      setSelectedId(remainingForBoard.at(-1)?.id);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {/* CENTER WORKSPACE */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean Board & Revision Header */}
        <header className="shrink-0 space-y-3 border-b border-border bg-surface/30 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{project?.title ?? 'PCB board'}</span>
                <span>·</span>
                <span className="font-mono">
                  {selected.fab} · {selected.quantity} pcs
                  {selected.cost !== undefined ? ` · ${money(selected.cost)}` : ''}
                </span>
              </div>
              <h2 className="mt-0.5 truncate text-lg font-semibold tracking-tight text-foreground">{board}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex flex-wrap items-center gap-1"
                role="tablist"
                aria-label={`${board} revisions`}
              >
                {revisions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === selected.id}
                    onClick={() => {
                      setSelectedId(item.id);
                      setConfirmDeleteRevId(null);
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                      item.id === selected.id
                        ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-surface hover:text-foreground',
                    )}
                  >
                    <span className="font-semibold">Rev {item.revision}</span>
                    <span className={cn('text-[11px]', item.status === 'Superseded' && 'line-through')}>
                      {item.status}
                    </span>
                  </button>
                ))}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => {
                  let created: BoardRevision | undefined;
                  if (
                    persist((current) => {
                      const result = spinRevision(current, selected.id);
                      created = result.revision;
                      return result.data;
                    }) &&
                    created
                  ) {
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
                variant={fabOpen ? 'secondary' : 'ghost'}
                className="h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => setFabOpen((v) => !v)}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                <span>Fab &amp; order</span>
              </Button>
            </div>
          </div>

          {/* Bring-up & Fab Stepper */}
          <ol className="flex flex-wrap gap-1.5" aria-label="Order status">
            {BOARD_STATUSES.filter((status) => status !== 'Superseded').map((status, index) => (
              <li key={status}>
                <button
                  type="button"
                  onClick={() =>
                    patch({
                      status,
                      ...(status === 'Ordered' && !selected.orderedOn ? { orderedOn: today } : {}),
                      ...(status === 'Received' && !selected.receivedOn ? { receivedOn: today } : {}),
                    })
                  }
                  aria-current={index === step ? 'step' : undefined}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    STEP_TONE(index, step),
                  )}
                >
                  {index + 1}. {status}
                </button>
              </li>
            ))}
          </ol>
        </header>

        {/* Scrollable Center: Pre-order Checklist & Errata */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-5xl space-y-5">
          {/* Pre-order & Bring-up Checklist */}
          <section
            aria-label="Pre-order checklist"
            className="space-y-3 rounded-lg border border-border bg-surface/25 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium text-foreground">
                  Pre-order &amp; bring-up checklist
                </h3>
                {checklistDone(selected) && (
                  <span className="inline-flex items-center gap-1 rounded bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
                    <CheckCircle2 className="size-3" />
                    Fab ready
                  </span>
                )}
              </div>
              <span
                className={cn(
                  'font-mono text-xs font-semibold tabular-nums',
                  checklistDone(selected) ? 'text-success' : 'text-muted-foreground',
                )}
              >
                {done}/{selected.checklist.length}
              </span>
            </div>

            <Progress value={checkPct} className="h-1.5" />

            <div className="divide-y divide-border/60">
              {selected.checklist.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 py-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-xs sm:text-sm">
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
                    <span className={cn(item.done && 'text-muted-foreground line-through')}>{item.label}</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove check: ${item.label}`}
                    onClick={() =>
                      patch({ checklist: selected.checklist.filter((entry) => entry.id !== item.id) })
                    }
                    className="p-1 text-muted-foreground/50 hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              ))}
            </div>

            {/* Inline + Add checklist item */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addCustomCheck();
              }}
              className="flex items-center gap-1.5 pt-1"
            >
              <Input
                value={newCheckLabel}
                onChange={(e) => setNewCheckLabel(e.target.value)}
                placeholder="+ Add bring-up or DFM check…"
                aria-label="New checklist item"
                className="h-7 flex-1 bg-background text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={!newCheckLabel.trim()}
                className="h-7 px-2.5 text-xs"
              >
                Add check
              </Button>
            </form>

            {!checklistDone(selected) && step < BOARD_STATUSES.indexOf('Ordered') && (
              <p className="text-xs text-warning">Finish the checklist before placing the fab order.</p>
            )}
          </section>

          {/* Errata & Bodges */}
          <section aria-label="Errata" className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-foreground">
                Errata &amp; bodges on Rev {selected.revision}
              </h3>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {selected.errata.filter((e) => !e.fixedIn).length} open
              </span>
            </div>

            {selected.errata.length === 0 ? (
              <p className="text-xs text-muted-foreground">No errata or bodge wires recorded.</p>
            ) : (
              <div className="divide-y divide-border/60 rounded-lg border border-border bg-background/80">
                {selected.errata.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                    {item.bodge && (
                      <Badge variant="warning" className="text-[10px]">
                        Bodge
                      </Badge>
                    )}
                    <span className={cn('min-w-0 flex-1', item.fixedIn && 'text-muted-foreground line-through')}>
                      {item.text}
                    </span>
                    <select
                      aria-label={`Fixed in revision for ${item.text}`}
                      value={item.fixedIn ?? ''}
                      onChange={(e) =>
                        patch({
                          errata: selected.errata.map((entry) =>
                            entry.id === item.id ? { ...entry, fixedIn: e.target.value || undefined } : entry,
                          ),
                        })
                      }
                      className="h-6 rounded border border-border bg-surface/60 px-1.5 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="">Not fixed</option>
                      {revisions
                        .filter((rev) => rev.id !== selected.id)
                        .map((rev) => (
                          <option key={rev.id} value={rev.revision}>
                            Fixed in Rev {rev.revision}
                          </option>
                        ))}
                    </select>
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

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!erratum.trim()) return;
                if (
                  patch({
                    errata: [...selected.errata, { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: false }],
                  })
                ) {
                  setErratum('');
                }
              }}
              className="flex flex-wrap gap-1.5"
            >
              <Input
                value={erratum}
                onChange={(event) => setErratum(event.target.value)}
                placeholder="Swapped BCLK/LRCK on J3…"
                aria-label="New erratum"
                className="h-7 min-w-44 flex-1 bg-background text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!erratum.trim()}
              >
                Add erratum
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!erratum.trim()}
                onClick={() => {
                  if (
                    patch({
                      errata: [
                        ...selected.errata,
                        { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: true },
                      ],
                    })
                  ) {
                    setErratum('');
                  }
                }}
              >
                Add bodge
              </Button>
            </form>

            {carried.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Still open from earlier revisions: {carried.map((item) => item.text).join('; ')}
              </p>
            )}
          </section>
          </div>
        </div>
      </main>

      {/* ON-DEMAND FAB & ORDER DRAWER */}
      {fabOpen && (
      <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25 text-xs">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="font-medium text-foreground">
            Rev {selected.revision} · Fab &amp; order
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{money(selected.cost)}</span>
            <button
              type="button"
              aria-label="Close fab details"
              onClick={() => setFabOpen(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">Fab house</span>
            <select
              aria-label="Fab house"
              value={selected.fab}
              onChange={(e) => patch({ fab: e.target.value as BoardRevision['fab'] })}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
            >
              {FAB_HOUSES.map((fab) => (
                <option key={fab} value={fab}>
                  {fab}
                </option>
              ))}
            </select>
          </label>

          {/* Linked Project + Revision */}
          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-2 space-y-1">
              <span className="text-[11px] text-muted-foreground">Linked Project</span>
              <select
                aria-label="Linked project"
                value={selected.projectId ?? ''}
                onChange={(e) => patch({ projectId: e.target.value || undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="">None</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Rev</span>
              <Input
                value={selected.revision}
                onChange={(e) => patch({ revision: e.target.value || selected.revision })}
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
          </div>

          {/* Qty & Cost */}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Quantity (pcs)</span>
              <Input
                inputMode="numeric"
                value={String(selected.quantity)}
                onChange={(e) => patch({ quantity: Math.max(1, Math.round(num(e.target.value) ?? 1)) })}
                className="h-7 bg-background font-mono text-xs tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Cost incl. ship (€)</span>
              <Input
                inputMode="decimal"
                value={numText(selected.cost)}
                onChange={(e) => patch({ cost: num(e.target.value) })}
                placeholder="0.00"
                className="h-7 bg-background font-mono text-xs tabular-nums"
              />
            </label>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Ordered on</span>
              <Input
                type="date"
                value={selected.orderedOn ?? ''}
                onChange={(e) => patch({ orderedOn: e.target.value || undefined })}
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Received on</span>
              <Input
                type="date"
                value={selected.receivedOn ?? ''}
                onChange={(e) => patch({ receivedOn: e.target.value || undefined })}
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
          </div>

          {/* Order Ref & Tracking */}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Order Ref</span>
              <Input
                value={selected.orderReference ?? ''}
                onChange={(e) => patch({ orderReference: e.target.value || undefined })}
                placeholder="JLC-…"
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Tracking</span>
              <Input
                value={selected.tracking ?? ''}
                onChange={(e) => patch({ tracking: e.target.value || undefined })}
                placeholder="DHL / UPS…"
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
          </div>

          {/* KiCad Commit & Links */}
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">KiCad Commit</span>
            <Input
              value={selected.commit ?? ''}
              onChange={(e) => patch({ commit: e.target.value || undefined })}
              placeholder="git sha or tag…"
              className="h-7 bg-background font-mono text-xs"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Repository URL</span>
            <div className="flex items-center gap-1">
              <Input
                value={selected.repository ?? ''}
                onChange={(e) => patch({ repository: e.target.value || undefined })}
                placeholder="https://…"
                className="h-7 flex-1 bg-background font-mono text-[11px]"
              />
              {repoHref && (
                <a
                  href={repoHref}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open board repository"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Gerbers (URL or Path)</span>
            <div className="flex items-center gap-1">
              <Input
                value={selected.gerbers ?? ''}
                onChange={(e) => patch({ gerbers: e.target.value || undefined })}
                placeholder="fab/rev-a-gerbers.zip"
                className="h-7 flex-1 bg-background font-mono text-[11px]"
              />
              {gerbersHref && (
                <a
                  href={gerbersHref}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open gerbers link"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          </label>

          {/* Status override (incl. Superseded) */}
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Status</span>
            <select
              aria-label="Revision status"
              value={selected.status}
              onChange={(e) => patch({ status: e.target.value as BoardRevision['status'] })}
              className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {BOARD_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>

          {/* Notes */}
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Stackup &amp; Assembly Notes</span>
            <Textarea
              rows={4}
              value={selected.notes}
              onChange={(e) => patch({ notes: e.target.value })}
              placeholder="4-layer JLC04161H-7628, ENIG, impedance control, stencil notes…"
              className="resize-none bg-background text-xs"
            />
          </label>

          {/* Two-step inline delete */}
          <div className="border-t border-border pt-3">
            {confirmDeleteRevId === selected.id ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2">
                <span className="text-[11px] font-medium text-destructive">Delete Rev {selected.revision}?</span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-6 px-2 text-[11px]"
                    onClick={deleteRevision}
                  >
                    Confirm
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setConfirmDeleteRevId(null)}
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
                onClick={() => setConfirmDeleteRevId(selected.id)}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Delete rev {selected.revision}
              </Button>
            )}
          </div>
        </div>
      </aside>
      )}
    </div>
  );
}

export function PcbRevisionsView() {
  const [data, persist] = useElectronicsStore();
  const today = isoDate(new Date());
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardRev, setNewBoardRev] = useState('A');
  const boards = boardNames(data);
  const [activeBoard, setActiveBoard] = useState<string | null>(null);
  const shownBoard = boards.find((b) => b === activeBoard) ?? boards[0] ?? null;

  const createBoard = () => {
    const name = newBoardName.trim();
    if (!name) return;
    const rev = newBoardRev.trim() || 'A';
    if (persist((current) => ({ ...current, boards: [...current.boards, newBoardRevision(name, rev)] }))) {
      setNewBoardName('');
      setNewBoardRev('A');
      setActiveBoard(name);
    }
  };

  const inFlight = data.boards.filter((item) => ['Ordered', 'Shipped'].includes(item.status));

  return (
    <div
      data-testid="pcb-revisions-studio"
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-background"
    >
      {/* LEFT `w-64`: BOARD TREE + INLINE + NEW BOARD */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface/30">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <CircuitBoard className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-foreground">PCB Revisions</span>
          </div>
          <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
            {boards.length}
          </span>
        </div>

        {/* Inline + New board */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createBoard();
          }}
          className="space-y-1.5 border-b border-border/70 p-2.5"
        >
          <div className="flex items-center gap-1">
            <Input
              value={newBoardName}
              onChange={(e) => setNewBoardName(e.target.value)}
              placeholder="+ New board…"
              aria-label="New board name"
              className="h-7 flex-1 bg-background text-xs"
            />
            <Input
              value={newBoardRev}
              onChange={(e) => setNewBoardRev(e.target.value)}
              placeholder="A"
              aria-label="First revision"
              className="h-7 w-11 bg-background text-center font-mono text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newBoardName.trim()}
              aria-label="Add board"
              className="h-7 shrink-0 px-2"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          {inFlight.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-[11px] text-primary">
              <Truck className="size-3 shrink-0" aria-hidden="true" />
              <span>{inFlight.length} board{inFlight.length === 1 ? '' : 's'} in transit</span>
            </div>
          )}
        </form>

        {/* Board Tree List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {boards.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              Type a board name above to track revisions, pre-order checklists, and errata.
            </p>
          ) : (
            <div className="space-y-0.5">
              {boards.map((b) => {
                const revs = boardRevisions(data, b);
                const latest = revs.at(-1);
                const errCount = openErrata(data, b).length;
                const isSelected = b === shownBoard;
                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setActiveBoard(b)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                      isSelected
                        ? 'bg-primary/10 text-foreground ring-1 ring-primary/25'
                        : 'text-foreground/85 hover:bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-medium">{b}</span>
                      {latest && (
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          Rev {latest.revision}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {latest && (
                        <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] text-muted-foreground">
                          {latest.status}
                        </span>
                      )}
                      <span className="text-[10px] text-muted-foreground">
                        {revs.length} rev{revs.length === 1 ? '' : 's'}
                      </span>
                      {errCount > 0 && (
                        <span className="ml-auto rounded bg-warning/15 px-1 py-px font-mono text-[10px] font-medium text-warning">
                          {errCount} err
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

      {/* CENTER + RIGHT BOARD STUDIO */}
      {!shownBoard ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <CircuitBoard className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No PCB boards yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Create a board on the left to manage revisions, DFM checklists, fab orders, and errata.
          </p>
        </div>
      ) : (
        <BoardStudioPanel
          key={shownBoard}
          data={data}
          persist={persist}
          board={shownBoard}
          today={today}
          onBoardRemoved={() => setActiveBoard(null)}
        />
      )}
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

const blankBuild = (designId: string): FpgaBuild => ({
  id: newElectronicsId('build'),
  designId,
  date: isoDate(new Date()),
  simulation: 'Not run',
  notes: '',
});

function fpgaUtilColor(pct: number | undefined): { fill: string; text: string } {
  if (pct === undefined) return { fill: '#64748b', text: 'text-muted-foreground' };
  if (pct > 85) return { fill: '#ef4444', text: 'text-destructive' };
  if (pct >= 60) return { fill: '#f59e0b', text: 'text-warning' };
  return { fill: '#10b981', text: 'text-success' };
}

/** Crisp SVG horizontal bar gauge for FPGA LUT / FF / BRAM / DSP utilization. */
function FpgaResourceGaugeSvg({
  label,
  used,
  capacity,
  percent,
}: {
  label: string;
  used?: number;
  capacity?: number;
  percent?: number;
}) {
  const clamped = percent === undefined ? 0 : Math.max(0, Math.min(100, percent));
  const tone = fpgaUtilColor(percent);
  const w = 220;
  const h = 14;
  const barH = 8;
  const barY = (h - barH) / 2;

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">{label}</span>
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
            {used !== undefined ? used.toLocaleString() : '—'}
            {capacity !== undefined ? ` / ${capacity.toLocaleString()}` : ''}
          </span>
          <span className={cn('min-w-11 text-right font-mono text-xs font-semibold tabular-nums', tone.text)}>
            {percent === undefined ? (used ?? '—') : `${percent}%`}
          </span>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`${label} utilisation: ${percent !== undefined ? `${percent}%` : 'unknown'}`}
        className="block h-3.5 w-full"
      >
        <rect x={0} y={barY} width={w} height={barH} rx={barH / 2} className="fill-muted" />
        <rect x={w * 0.6} y={barY} width={w * 0.25} height={barH} fill="#f59e0b" fillOpacity={0.14} />
        <rect x={w * 0.85} y={barY} width={w * 0.15} height={barH} rx={2} fill="#ef4444" fillOpacity={0.18} />
        {percent !== undefined && clamped > 0 && (
          <rect
            x={0}
            y={barY}
            width={Math.max(3, (clamped / 100) * w)}
            height={barH}
            rx={barH / 2}
            fill={tone.fill}
          />
        )}
        <line x1={w * 0.6} x2={w * 0.6} y1={0} y2={h} stroke="currentColor" strokeOpacity={0.3} strokeWidth={1} />
        <line x1={w * 0.85} x2={w * 0.85} y1={0} y2={h} stroke="currentColor" strokeOpacity={0.45} strokeWidth={1} />
      </svg>
    </div>
  );
}

function DesignStudioPanel({
  data,
  persist,
  design,
  onDesignRemoved,
}: {
  data: ElectronicsData;
  persist: Persist;
  design: FpgaDesign;
  onDesignRemoved: () => void;
}) {
  const builds = designBuilds(data, design.id);
  const latest = builds.at(-1);
  const check = latestBuildCheck(data, design);
  const usage = latest ? utilisation(design, latest) : undefined;

  const [build, setBuild] = useState(() => blankBuild(design.id));
  const [chartTab, setChartTab] = useState<'fmax' | 'lut'>('fmax');
  const [specsOpen, setSpecsOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteNotice, setPasteNotice] = useState('');
  const [confirmDeleteBuildId, setConfirmDeleteBuildId] = useState<string | null>(null);
  const [confirmDeleteDesign, setConfirmDeleteDesign] = useState(false);

  const patchDesign = (update: Partial<FpgaDesign>) =>
    persist((current) => ({
      ...current,
      fpgaDesigns: current.fpgaDesigns.map((item) => (item.id === design.id ? { ...item, ...update } : item)),
    }));

  const logBuild = () => {
    if (!build.date) return;
    if (persist((current) => ({ ...current, fpgaBuilds: [...current.fpgaBuilds, build] }))) {
      setBuild(blankBuild(design.id));
      setPasteNotice('');
    }
  };

  const applyPastedReport = () => {
    const parsed = parseFpgaReport(pasteText);
    const found = Object.entries(parsed).filter(([, v]) => v !== undefined);
    if (found.length === 0) {
      setPasteNotice('No LUT, FF, BRAM, DSP, Fmax, or WNS metrics recognized in pasted text.');
      return;
    }
    setBuild((cur) => ({ ...cur, ...parsed }));
    setPasteNotice(`Extracted ${found.map(([k, v]) => `${k.toUpperCase()}=${v}`).join(', ')}. Review and click Log.`);
    setPasteText('');
    setPasteOpen(false);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {/* CENTER WORKSPACE */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean Top Design & Timing Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/30 px-5 py-3">
          <div className="min-w-0">
            <div className="font-mono text-xs text-muted-foreground">
              {[design.device, design.toolchain, design.targetMhz ? `Target ${design.targetMhz} MHz` : '']
                .filter(Boolean)
                .join(' · ') || 'FPGA RTL design'}
            </div>
            <h2 className="mt-0.5 truncate text-lg font-semibold tracking-tight text-foreground">{design.name}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {latest && (
              <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1 text-xs">
                <span className="text-muted-foreground">WNS</span>
                <span
                  className={cn(
                    'font-mono font-semibold tabular-nums',
                    check?.met === false
                      ? 'text-destructive'
                      : check?.met === true
                        ? 'text-success'
                        : 'text-foreground',
                  )}
                >
                  {latest.slack !== undefined ? `${latest.slack > 0 ? '+' : ''}${latest.slack} ns` : '—'}
                </span>
                <span className="text-border">|</span>
                <span className="text-muted-foreground">Fmax</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {latest.fmax !== undefined ? `${latest.fmax} MHz` : '—'}
                </span>
              </div>
            )}

            {check?.met !== undefined && (
              <Badge variant={check.met ? 'success' : 'destructive'}>
                {check.met ? 'Timing met' : 'Timing failed'}
              </Badge>
            )}
            {latest && (
              <Badge
                variant={
                  latest.simulation === 'Passing'
                    ? 'success'
                    : latest.simulation === 'Failing'
                      ? 'destructive'
                      : 'outline'
                }
              >
                Sim {latest.simulation.toLowerCase()}
              </Badge>
            )}

            <Button
              type="button"
              size="sm"
              variant={specsOpen ? 'secondary' : 'ghost'}
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={() => setSpecsOpen((v) => !v)}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>Device &amp; capacity</span>
            </Button>
          </div>
        </header>

        {/* Scrollable Studio Canvas */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-5xl space-y-5">
          {/* Breathable 2-Row Synthesis Log Composer + Paste Report Parser */}
          <section className="space-y-2.5 rounded-lg border border-border bg-surface/25 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">Log synthesis build</span>
              <Button
                type="button"
                size="sm"
                variant={pasteOpen ? 'secondary' : 'outline'}
                className="h-7 gap-1.5 text-xs"
                onClick={() => setPasteOpen((v) => !v)}
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" />
                <span>Paste Vivado / Yosys / nextpnr report</span>
              </Button>
            </div>

            {pasteOpen && (
              <div className="space-y-2 rounded-md border border-border bg-background p-2.5">
                <Textarea
                  rows={4}
                  aria-label="Synthesis report text"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste Vivado utilization/timing summary, Yosys stat, or nextpnr log (e.g. | Slice LUTs* | 11700 | ... Max frequency: 148.5 MHz WNS(ns): 0.84)"
                  className="font-mono text-xs"
                />
                <div className="flex items-center justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPasteOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" className="h-7 text-xs" disabled={!pasteText.trim()} onClick={applyPastedReport}>
                    Parse &amp; fill fields
                  </Button>
                </div>
              </div>
            )}

            {pasteNotice && (
              <p role="status" className="text-xs text-primary">
                {pasteNotice}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                logBuild();
              }}
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-9"
            >
              <Input
                type="date"
                aria-label="Build date"
                value={build.date}
                onChange={(e) => setBuild({ ...build, date: e.target.value })}
                className="h-8 bg-background font-mono text-xs sm:col-span-2 lg:col-span-2"
              />
              <Input
                aria-label="Build commit"
                placeholder="Commit"
                value={build.commit ?? ''}
                onChange={(e) => setBuild({ ...build, commit: e.target.value || undefined })}
                className="h-8 bg-background font-mono text-xs"
              />
              {RESOURCES.map((res) => (
                <Input
                  key={res.key}
                  inputMode="numeric"
                  aria-label={`${res.label} used`}
                  placeholder={res.label}
                  title={`${res.label} used`}
                  value={numText(build[res.key])}
                  onChange={(e) => setBuild({ ...build, [res.key]: num(e.target.value) })}
                  className="h-8 bg-background font-mono text-xs tabular-nums"
                />
              ))}
              <Input
                inputMode="decimal"
                aria-label="Fmax MHz"
                placeholder="Fmax MHz"
                title="Fmax (MHz)"
                value={numText(build.fmax)}
                onChange={(e) => setBuild({ ...build, fmax: num(e.target.value) })}
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <Input
                inputMode="decimal"
                aria-label="WNS slack ns"
                placeholder="WNS ns"
                title="Worst negative slack (ns)"
                value={build.slack === undefined ? '' : String(build.slack)}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  const parsed = Number(raw.replace(',', '.'));
                  setBuild({ ...build, slack: raw === '' || !Number.isFinite(parsed) ? undefined : parsed });
                }}
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <select
                aria-label="Simulation status"
                value={build.simulation}
                onChange={(e) => setBuild({ ...build, simulation: e.target.value as FpgaBuild['simulation'] })}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary sm:col-span-2 lg:col-span-2"
              >
                {SIMULATION_STATES.map((st) => (
                  <option key={st} value={st}>
                    Sim: {st}
                  </option>
                ))}
              </select>
              <Button type="submit" size="sm" disabled={!build.date} className="h-8 gap-1 text-xs">
                <Plus className="size-3.5" aria-hidden="true" />
                Log
              </Button>
            </form>
          </section>

          {(check?.fmaxDrop !== undefined || (check?.lutGrowth ?? 0) > 10) && (
            <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3.5 py-2.5 text-xs text-foreground">
              <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span>
                Latest build:{' '}
                {[
                  check?.fmaxDrop !== undefined ? `Fmax down ${check.fmaxDrop}%` : '',
                  (check?.lutGrowth ?? 0) > 10 ? `LUTs up ${check!.lutGrowth}%` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                compared with the build before.
              </span>
            </div>
          )}

          {latest ? (
            <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
              <section
                aria-label="Utilisation"
                className="space-y-3 rounded-lg border border-border bg-surface/25 p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-foreground">Resource utilisation</h3>
                  <span className="font-mono text-xs text-muted-foreground">{latest.date}</span>
                </div>
                <div className="space-y-2.5">
                  {RESOURCES.map((resource) => (
                    <FpgaResourceGaugeSvg
                      key={resource.key}
                      label={resource.label}
                      used={latest[resource.key]}
                      capacity={design.capacity[resource.key]}
                      percent={usage?.[resource.key]}
                    />
                  ))}
                </div>
                <div className="border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                  Fmax <strong className="font-mono text-foreground">{latest.fmax ?? '—'} MHz</strong> · WNS{' '}
                  <strong className={cn('font-mono', check?.met === false ? 'text-destructive' : 'text-foreground')}>
                    {latest.slack ?? '—'} ns
                  </strong>
                  {latest.commit ? ` · ${latest.commit}` : ''}
                </div>
              </section>

              <section className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-foreground">Build trend</h3>
                  <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setChartTab('fmax')}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        chartTab === 'fmax'
                          ? 'bg-surface-2 text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      Fmax (MHz)
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartTab('lut')}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        chartTab === 'lut'
                          ? 'bg-surface-2 text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      LUT (%)
                    </button>
                  </div>
                </div>
                {chartTab === 'fmax' ? (
                  <TrendChart
                    points={builds
                      .filter((item) => item.fmax !== undefined)
                      .map((item) => ({ date: item.date, value: item.fmax! }))}
                    label={`${design.name} Fmax`}
                    unit="MHz"
                  />
                ) : (
                  <TrendChart
                    points={builds
                      .map((item) => ({ date: item.date, value: utilisation(design, item).lut }))
                      .filter((point): point is { date: string; value: number } => point.value !== undefined)}
                    label={`${design.name} LUT use`}
                    unit="%"
                  />
                )}
              </section>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-surface/30 p-8 text-center text-xs text-muted-foreground">
              No synthesis builds logged yet. Use the <strong>Log build</strong> bar above to record LUT/FF/BRAM/DSP usage and WNS timing slack.
            </div>
          )}

          {/* Build History Table */}
          {builds.length > 0 && (
            <section className="overflow-hidden rounded-lg border border-border bg-surface/25">
              <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                <h3 className="text-sm font-medium text-foreground">
                  Synthesis &amp; timing history
                </h3>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {builds.length} build{builds.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">{design.name} builds</caption>
                  <thead className="border-b border-border bg-surface/40 text-left text-xs text-muted-foreground">
                    <tr>
                      {['Date', 'Commit', 'LUT', 'FF', 'BRAM', 'DSP', 'Fmax', 'WNS', 'Sim', ''].map((head) => (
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
                        <tr key={item.id} className="hover:bg-surface/60">
                          <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{item.date}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{item.commit || '—'}</td>
                          {RESOURCES.map((resource) => (
                            <td key={resource.key} className="px-3 py-2 font-mono tabular-nums">
                              {item[resource.key] ?? '—'}
                            </td>
                          ))}
                          <td className="px-3 py-2 font-mono font-medium tabular-nums">{item.fmax ?? '—'}</td>
                          <td
                            className={cn(
                              'px-3 py-2 font-mono tabular-nums',
                              met === false && 'font-semibold text-destructive',
                              met === true && 'text-success',
                            )}
                          >
                            {item.slack ?? '—'}
                          </td>
                          <td className="px-3 py-2">{item.simulation}</td>
                          <td className="px-3 py-2 text-right">
                            {confirmDeleteBuildId === item.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    persist((current) => ({
                                      ...current,
                                      fpgaBuilds: current.fpgaBuilds.filter((entry) => entry.id !== item.id),
                                    }));
                                    setConfirmDeleteBuildId(null);
                                  }}
                                  className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteBuildId(null)}
                                  className="text-[10px] text-muted-foreground hover:text-foreground"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Delete build of ${item.date}`}
                                onClick={() => setConfirmDeleteBuildId(item.id)}
                                className="text-muted-foreground/70 hover:text-destructive"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          </div>
        </div>
      </main>

      {/* ON-DEMAND FPGA DESIGN & CAPACITY DRAWER */}
      {specsOpen && (
      <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25 text-xs">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="font-medium text-foreground">
            Device &amp; capacity
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{design.toolchain}</span>
            <button
              type="button"
              aria-label="Close device specs"
              onClick={() => setSpecsOpen(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Design Name</span>
            <Input
              value={design.name}
              onChange={(e) => patchDesign({ name: e.target.value })}
              className="h-7 bg-background text-xs font-medium"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">FPGA Device</span>
              <Input
                value={design.device}
                onChange={(e) => patchDesign({ device: e.target.value })}
                placeholder="XC7A35T"
                className="h-7 bg-background font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Target MHz</span>
              <Input
                inputMode="decimal"
                value={numText(design.targetMhz)}
                onChange={(e) => patchDesign({ targetMhz: num(e.target.value) })}
                placeholder="100"
                className="h-7 bg-background font-mono text-xs tabular-nums"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">Toolchain</span>
            <select
              aria-label="FPGA toolchain"
              value={design.toolchain}
              onChange={(e) => patchDesign({ toolchain: e.target.value as FpgaDesign['toolchain'] })}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
            >
              {FPGA_TOOLCHAINS.map((tc) => (
                <option key={tc} value={tc}>
                  {tc}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">Linked Project</span>
            <select
              aria-label="Linked project"
              value={design.projectId ?? ''}
              onChange={(e) => patchDesign({ projectId: e.target.value || undefined })}
              className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">None</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>

          {/* Device Capacity (live updates SVG gauges!) */}
          <div className="space-y-2 rounded-lg border border-border bg-background/70 p-2.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Device Capacity
            </span>
            <div className="grid grid-cols-2 gap-2">
              {RESOURCES.map((resource) => (
                <label key={resource.key} className="space-y-1">
                  <span className="text-[10px] text-muted-foreground">{resource.label}</span>
                  <Input
                    inputMode="numeric"
                    value={numText(design.capacity[resource.key])}
                    onChange={(e) =>
                      patchDesign({
                        capacity: { ...design.capacity, [resource.key]: num(e.target.value) },
                      })
                    }
                    className="h-7 bg-background font-mono text-xs tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">RTL &amp; Constraint Notes</span>
            <Textarea
              rows={4}
              value={design.notes}
              onChange={(e) => patchDesign({ notes: e.target.value })}
              placeholder="Clock domains, CDC FIFOs, timing exceptions, pinout constraints…"
              className="resize-none bg-background text-xs"
            />
          </label>

          {/* Two-step inline delete */}
          <div className="border-t border-border pt-3">
            {confirmDeleteDesign ? (
              <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5">
                <p className="text-[11px] font-medium text-destructive">
                  Delete &ldquo;{design.name}&rdquo; and its {builds.length} builds?
                </p>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-6 flex-1 text-[11px]"
                    onClick={() => {
                      persist((current) => removeDesign(current, design.id));
                      setConfirmDeleteDesign(false);
                      onDesignRemoved();
                    }}
                  >
                    Confirm delete
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 text-[11px]"
                    onClick={() => setConfirmDeleteDesign(false)}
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
                onClick={() => setConfirmDeleteDesign(true)}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Delete FPGA design
              </Button>
            )}
          </div>
        </div>
      </aside>
      )}
    </div>
  );
}

export function FpgaBuildsView() {
  const [data, persist] = useElectronicsStore();
  const [newName, setNewName] = useState('');
  const [newDevice, setNewDevice] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const shown = data.fpgaDesigns.find((d) => d.id === activeId) ?? data.fpgaDesigns[0] ?? null;

  const createDesign = () => {
    const name = newName.trim();
    if (!name) return;
    const created: FpgaDesign = {
      id: newElectronicsId('fpga'),
      name,
      device: newDevice.trim(),
      toolchain: 'Vivado',
      capacity: {},
      notes: '',
    };
    if (persist((current) => ({ ...current, fpgaDesigns: [...current.fpgaDesigns, created] }))) {
      setNewName('');
      setNewDevice('');
      setActiveId(created.id);
    }
  };

  return (
    <div
      data-testid="fpga-builds-studio"
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-background"
    >
      {/* LEFT `w-64`: FPGA DESIGN TREE + INLINE + NEW FPGA DESIGN */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface/30">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Cpu className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-foreground">FPGA Builds</span>
          </div>
          <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
            {data.fpgaDesigns.length}
          </span>
        </div>

        {/* Inline + New FPGA design */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createDesign();
          }}
          className="space-y-1.5 border-b border-border/70 p-2.5"
        >
          <div className="flex items-center gap-1">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="+ New FPGA design…"
              aria-label="New FPGA design name"
              className="h-7 flex-1 bg-background text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newName.trim()}
              aria-label="Add FPGA design"
              className="h-7 shrink-0 px-2"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <Input
            value={newDevice}
            onChange={(e) => setNewDevice(e.target.value)}
            placeholder="Device (e.g. XC7A35T, ICE40UP5K)"
            aria-label="New FPGA device"
            className="h-7 bg-background font-mono text-[11px]"
          />
        </form>

        {/* Design List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {data.fpgaDesigns.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              Add an FPGA design above to track LUT/FF/BRAM/DSP utilisation and timing closure.
            </p>
          ) : (
            <div className="space-y-0.5">
              {data.fpgaDesigns.map((d) => {
                const isSelected = d.id === shown?.id;
                const check = latestBuildCheck(data, d);
                const count = designBuilds(data, d.id).length;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setActiveId(d.id)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                      isSelected
                        ? 'bg-primary/10 text-foreground ring-1 ring-primary/25'
                        : 'text-foreground/85 hover:bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-medium">{d.name}</span>
                      {check?.met !== undefined && (
                        <span
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            check.met ? 'bg-success' : 'bg-destructive',
                          )}
                          title={check.met ? 'Timing met' : 'Timing failed'}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                      <span className="truncate font-mono">{d.device || d.toolchain}</span>
                      <span className="ml-auto font-mono tabular-nums">
                        {count} build{count === 1 ? '' : 's'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER + RIGHT FPGA STUDIO */}
      {!shown ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <Cpu className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No FPGA designs yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Create an FPGA design on the left, set its device capacity, and log synthesis builds to monitor timing closure.
          </p>
        </div>
      ) : (
        <DesignStudioPanel
          key={shown.id}
          data={data}
          persist={persist}
          design={shown}
          onDesignRemoved={() => setActiveId(null)}
        />
      )}
    </div>
  );
}
