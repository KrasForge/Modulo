import { useMemo, useState } from 'react';
import { CircuitBoard, Cpu, Download, FileUp, GitBranch, Plus, ShoppingCart, Trash2, Truck, Wrench } from 'lucide-react';
import { Badge, Button, Checkbox, Input, Textarea, cn } from '@/ui';
import { Choice, ConfirmDelete, EmptyPanel, Fact, FactGrid, Field, FieldGroup, LinkOut, Panel, RecordSheet, Toolbar, ViewShell } from './viewkit';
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
  const carried = openErrata(data, board).filter((item) => !selected.errata.some((own) => own.id === item.id));
  const editing = data.boards.find((item) => item.id === editId) ?? null;
  const project = data.projects.find((item) => item.id === selected.projectId);
  return (
    <Panel
      title={board}
      icon={CircuitBoard}
      actions={
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="outline" onClick={() => { let created: BoardRevision | undefined; if (persist((current) => { const result = spinRevision(current, selected.id); created = result.revision; return result.data; }) && created) setSelectedId(created.id); }}><GitBranch className="size-4" aria-hidden="true" />Spin next revision</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditId(selected.id)}>Edit rev {selected.revision}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Revision timeline */}
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={`${board} revisions`}>
          {revisions.map((item, index) => (
            <span key={item.id} className="flex items-center gap-1">
              {index > 0 && <span className="h-px w-6 bg-border" aria-hidden="true" />}
              <button type="button" role="tab" aria-selected={item.id === selected.id} onClick={() => setSelectedId(item.id)} className={cn('flex flex-col items-center rounded-md border px-3 py-1.5 text-left transition-colors', item.id === selected.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/40')}>
                <span className="text-sm font-semibold">Rev {item.revision}</span>
                <span className={cn('text-xxs', item.status === 'Superseded' ? 'text-muted-foreground line-through' : 'text-muted-foreground')}>{item.status}</span>
              </button>
            </span>
          ))}
        </div>

        {/* Order status stepper */}
        <ol className="flex flex-wrap gap-1" aria-label="Order status">
          {BOARD_STATUSES.filter((status) => status !== 'Superseded').map((status, index) => (
            <li key={status}>
              <button type="button" onClick={() => patch({ status, ...(status === 'Ordered' && !selected.orderedOn ? { orderedOn: today } : {}), ...(status === 'Received' && !selected.receivedOn ? { receivedOn: today } : {}) })} aria-current={index === step ? 'step' : undefined} className={cn('rounded-full px-2.5 py-1 text-xs transition-colors', STEP_TONE(index, step))}>{index + 1}. {status}</button>
            </li>
          ))}
        </ol>

        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-label="Pre-order checklist" className="flex flex-col gap-1.5">
            <h4 className="flex items-center justify-between text-xs font-medium text-muted-foreground">Pre-order checklist <span className={cn('tabular-nums', checklistDone(selected) && 'text-success')}>{done}/{selected.checklist.length}</span></h4>
            <div className="h-1.5 overflow-hidden rounded-sm bg-muted"><span className={cn('block h-1.5', checklistDone(selected) ? 'bg-success' : 'bg-primary')} style={{ width: `${selected.checklist.length ? (done / selected.checklist.length) * 100 : 0}%` }} /></div>
            {selected.checklist.map((item) => (
              <label key={item.id} className="flex items-start gap-2 text-sm">
                <Checkbox checked={item.done} onCheckedChange={(checked) => patch({ checklist: selected.checklist.map((entry) => entry.id === item.id ? { ...entry, done: checked === true } : entry) })} />
                <span className={cn(item.done && 'text-muted-foreground line-through')}>{item.label}</span>
              </label>
            ))}
            {!checklistDone(selected) && step < BOARD_STATUSES.indexOf('Ordered') && <p className="text-xs text-warning">Finish the checklist before ordering.</p>}
          </section>

          <section aria-label="Errata" className="flex flex-col gap-1.5">
            <h4 className="text-xs font-medium text-muted-foreground">Errata & bodges on rev {selected.revision}</h4>
            {selected.errata.length === 0 && <p className="text-sm text-muted-foreground">None recorded.</p>}
            {selected.errata.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
                {item.bodge && <Badge variant="warning">Bodge</Badge>}
                <span className={cn('min-w-0 flex-1', item.fixedIn && 'text-muted-foreground line-through')}>{item.text}</span>
                <div className="w-32"><Choice label="Fixed in" layout="inspector" value={item.fixedIn} clearable clearLabel="Not fixed" placeholder="Not fixed" options={revisions.filter((rev) => rev.id !== selected.id).map((rev) => rev.revision)} onChange={(fixedIn) => patch({ errata: selected.errata.map((entry) => entry.id === item.id ? { ...entry, fixedIn: fixedIn || undefined } : entry) })} /></div>
                <button type="button" aria-label={`Remove erratum: ${item.text}`} className="text-muted-foreground hover:text-destructive" onClick={() => patch({ errata: selected.errata.filter((entry) => entry.id !== item.id) })}><Trash2 className="size-3.5" /></button>
              </div>
            ))}
            <div className="flex gap-1.5">
              <Input value={erratum} onChange={(event) => setErratum(event.target.value)} placeholder="Swapped BCLK/LRCK on J3" aria-label="New erratum" className="h-8" />
              <Button type="button" size="sm" variant="outline" disabled={!erratum.trim()} onClick={() => { if (patch({ errata: [...selected.errata, { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: false }] })) setErratum(''); }}>Add</Button>
              <Button type="button" size="sm" variant="outline" disabled={!erratum.trim()} onClick={() => { if (patch({ errata: [...selected.errata, { id: newElectronicsId('erratum'), text: erratum.trim(), bodge: true }] })) setErratum(''); }}>Add bodge</Button>
            </div>
            {carried.length > 0 && <p className="text-xs text-muted-foreground">Still open on earlier revisions: {carried.map((item) => item.text).join('; ')}</p>}
          </section>
        </div>

        <FactGrid>
          <Fact label="Project" value={project?.title} />
          <Fact label="Fab order" value={`${selected.quantity} pcs at ${selected.fab}${selected.cost !== undefined ? ` · ${money(selected.cost)}` : ''}`} />
          <Fact label="Ordered" value={[selected.orderedOn, selected.orderReference].filter(Boolean).join(' · ')} />
          <Fact label="Tracking" value={selected.tracking} />
          <Fact label="Received" value={selected.receivedOn} />
          <Fact label="KiCad commit" value={selected.commit} />
          <Fact label="Repository" value={selected.repository ? <LinkOut url={selected.repository} /> : undefined} />
          <Fact label="Gerbers" value={selected.gerbers && /^https?:/.test(selected.gerbers) ? <LinkOut url={selected.gerbers} /> : selected.gerbers} />
          <Fact label="Notes" value={selected.notes} wide />
        </FactGrid>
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
    </Panel>
  );
}

export function PcbRevisionsView() {
  const [data, persist] = useElectronicsStore();
  const today = isoDate(new Date());
  const [draft, setDraft] = useState({ board: '', revision: 'A', projectId: '' });
  const boards = boardNames(data);
  const add = () => {
    if (!draft.board.trim()) return;
    if (persist((current) => ({ ...current, boards: [...current.boards, newBoardRevision(draft.board.trim(), draft.revision.trim() || 'A', draft.projectId || undefined)] }))) setDraft({ board: '', revision: 'A', projectId: '' });
  };
  const inFlight = data.boards.filter((item) => ['Ordered', 'Shipped'].includes(item.status));
  return (
    <ViewShell
      title="PCB revisions"
      icon={CircuitBoard}
      subtitle="Every board revision from KiCad to bring-up: pre-order checklist, fab order and tracking, errata and bodges carried to the next spin."
      actions={
        <PopoverEditor title="New board">
          <Field label="Board name"><Input value={draft.board} onChange={(event) => setDraft({ ...draft, board: event.target.value })} placeholder="Courant DAC" /></Field>
          <Field label="First revision"><Input value={draft.revision} onChange={(event) => setDraft({ ...draft, revision: event.target.value })} /></Field>
          <Choice label="Project" value={draft.projectId} clearable clearLabel="None" placeholder="None" options={data.projects.map((project) => ({ value: project.id, label: project.title }))} onChange={(projectId) => setDraft({ ...draft, projectId })} />
          <Button onClick={add} disabled={!draft.board.trim()}><Plus className="size-4" aria-hidden="true" />Add board</Button>
        </PopoverEditor>
      }
    >
      <div className="flex flex-col gap-4">
        {inFlight.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <Truck className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">At the fab or on the way:</span>
            {inFlight.map((item) => <Badge key={item.id} variant="info">{item.board} rev {item.revision} · {item.status}{item.orderedOn ? ` since ${item.orderedOn}` : ''}</Badge>)}
          </div>
        )}
        {boards.length === 0 ? <EmptyPanel icon={CircuitBoard} size="page" title="No boards yet" description="Add a board to track its revisions, pre-order checks, fab orders and errata." /> : boards.map((board) => <BoardPanel key={board} data={data} persist={persist} board={board} today={today} />)}
      </div>
    </ViewShell>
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
  const log = () => { if (persist((current) => ({ ...current, fpgaBuilds: [...current.fpgaBuilds, build] }))) setBuild(blankBuild(design.id)); };
  return (
    <Panel
      title={design.name}
      icon={Cpu}
      actions={
        <div className="flex items-center gap-1">
          {check?.met !== undefined && <Badge variant={check.met ? 'success' : 'destructive'}>{check.met ? 'Timing met' : 'Timing failed'}</Badge>}
          {latest && <Badge variant={latest.simulation === 'Passing' ? 'success' : latest.simulation === 'Failing' ? 'destructive' : 'outline'}>Sim {latest.simulation.toLowerCase()}</Badge>}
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
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(design)}>Edit</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs text-muted-foreground">{[design.device, design.toolchain, design.targetMhz ? `target ${design.targetMhz} MHz` : ''].filter(Boolean).join(' · ')}</p>
        {(check?.fmaxDrop !== undefined || (check?.lutGrowth ?? 0) > 10) && (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
            Latest build: {[check?.fmaxDrop !== undefined ? `Fmax down ${check.fmaxDrop}%` : '', (check?.lutGrowth ?? 0) > 10 ? `LUTs up ${check!.lutGrowth}%` : ''].filter(Boolean).join(' · ')} compared with the build before.
          </p>
        )}
        {latest ? (
          <div className="flex flex-col gap-4">
            <section aria-label="Utilisation" className="flex max-w-xl flex-col gap-2">
              <h4 className="text-xs font-medium text-muted-foreground">Utilisation · {latest.date}</h4>
              {RESOURCES.map((resource) => {
                const percent = usage?.[resource.key];
                return (
                  <div key={resource.key} className="grid grid-cols-[3rem_1fr_4.5rem] items-center gap-2 text-sm">
                    <span>{resource.label}</span>
                    <span className="h-3 overflow-hidden rounded-sm bg-muted"><span className={cn('block h-3', percent === undefined ? '' : percent >= 95 ? 'bg-destructive' : percent >= 80 ? 'bg-warning' : 'bg-primary')} style={{ width: `${Math.min(100, percent ?? 0)}%` }} /></span>
                    <span className="text-right tabular-nums text-muted-foreground">{percent === undefined ? (latest[resource.key] ?? '—') : `${percent}%`}</span>
                  </div>
                );
              })}
              <p className="text-xxs text-muted-foreground">Fmax {latest.fmax ?? '—'} MHz · slack {latest.slack ?? '—'} ns{latest.commit ? ` · ${latest.commit}` : ''}</p>
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
            <section aria-label="Fmax per build"><h4 className="mb-1 text-xs font-medium text-muted-foreground">Fmax per build (MHz)</h4><TrendChart points={builds.filter((item) => item.fmax !== undefined).map((item) => ({ date: item.date, value: item.fmax! }))} label={`${design.name} Fmax`} unit="MHz" /></section>
            <section aria-label="LUT use per build"><h4 className="mb-1 text-xs font-medium text-muted-foreground">LUT use per build (%)</h4><TrendChart points={builds.map((item) => ({ date: item.date, value: utilisation(design, item).lut })).filter((point): point is { date: string; value: number } => point.value !== undefined)} label={`${design.name} LUT use`} unit="%" /></section>
            </div>
          </div>
        ) : <EmptyPanel title="No builds yet" description="Log a build with the numbers from the utilisation and timing reports." />}
        {builds.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{design.name} builds</caption>
              <thead className="text-left text-xs text-muted-foreground"><tr className="border-b border-border">{['Date', 'Commit', 'LUT', 'FF', 'BRAM', 'DSP', 'Fmax', 'Slack', 'Sim', ''].map((head) => <th key={head} scope="col" className="px-2 py-1 font-medium">{head || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                {[...builds].reverse().map((item) => {
                  const met = timingMet(design, item);
                  return (
                    <tr key={item.id}>
                      <td className="px-2 py-1 font-mono text-xs">{item.date}</td>
                      <td className="px-2 py-1 font-mono text-xs">{item.commit}</td>
                      {RESOURCES.map((resource) => <td key={resource.key} className="px-2 py-1 tabular-nums">{item[resource.key] ?? '—'}</td>)}
                      <td className="px-2 py-1 tabular-nums">{item.fmax ?? '—'}</td>
                      <td className={cn('px-2 py-1 tabular-nums', met === false && 'font-medium text-destructive')}>{item.slack ?? '—'}</td>
                      <td className="px-2 py-1">{item.simulation}</td>
                      <td className="px-2 py-1 text-right"><ConfirmDelete itemName={`build of ${item.date}`} itemLabel="build" onDelete={() => persist((current) => ({ ...current, fpgaBuilds: current.fpgaBuilds.filter((entry) => entry.id !== item.id) }))} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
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
    </Panel>
  );
}

export function FpgaBuildsView() {
  const [data, persist] = useElectronicsStore();
  const [draft, setDraft] = useState(blankDesign);
  const add = () => {
    if (!draft.name.trim()) return;
    if (persist((current) => ({ ...current, fpgaDesigns: [...current.fpgaDesigns, { ...draft, name: draft.name.trim() }] }))) setDraft(blankDesign());
  };
  return (
    <ViewShell
      title="FPGA builds"
      icon={Cpu}
      subtitle="Per design: device, toolchain and target clock; per build: utilisation, Fmax, slack and simulation — with trends and regressions."
      actions={
        <Toolbar>
          <PopoverEditor title="Add design">
            <DesignFields data={data} draft={draft} setDraft={setDraft} />
            <Button onClick={add} disabled={!draft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add design</Button>
          </PopoverEditor>
        </Toolbar>
      }
    >
      <div className="flex flex-col gap-4">
        {data.fpgaDesigns.length === 0 ? <EmptyPanel icon={Cpu} size="page" title="No FPGA designs yet" description="Add a design (e.g. the RADIAN/Courant wave core) with its device capacity, then log each build’s utilisation and timing." /> : data.fpgaDesigns.map((design) => <DesignPanel key={design.id} data={data} persist={persist} design={design} />)}
      </div>
    </ViewShell>
  );
}
