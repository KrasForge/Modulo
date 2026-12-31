import { useRef, useState, type ReactNode } from 'react';
import { CircuitBoard, Plus, Settings2, ShieldAlert, Upload } from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, Input, Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import { ENCLAVES } from '../../praxis/enclaves';
import type { TaskEnclave } from '../../praxis/praxisApi';
import { ConfirmDelete, EmptyPanel, Field } from '../viewkit';
import { randomUuid } from '../swe/ids';
import { NoSource, WorkbenchView } from '../workbench/Workbench';
import { HwError, hwApi, type EvidenceKind, type HwSystem } from './hwApi';
import { useHw, type Hw } from './useHw';

function SystemForm({ system, onSave, onDelete }: { system?: HwSystem; onSave: (body: Partial<HwSystem>) => void; onDelete?: () => void }) {
  const [body, setBody] = useState({ name: system?.name ?? '', repo: system?.repo ?? '', revision: system?.revision ?? 'A', target: system?.target ?? '' });
  const field = (name: keyof typeof body) => ({ value: body[name], onChange: (event: { target: { value: string } }) => setBody({ ...body, [name]: event.target.value }) });
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (body.name.trim() && body.revision.trim()) onSave(body); }}>
      <Field layout="stacked" label="Name"><Input {...field('name')} placeholder="Radian" /></Field>
      <div className="grid grid-cols-2 gap-2"><Field layout="stacked" label="Current revision"><Input {...field('revision')} /></Field><Field layout="stacked" label="Target"><Input {...field('target')} placeholder="ECP5-25F, Sky130…" /></Field></div>
      <Field layout="stacked" label="Public repository" hint="Read only for internal engineering. Leave it empty for anything else."><Input {...field('repo')} placeholder="owner/name" /></Field>
      <div className="flex items-center justify-between"><Button type="submit" size="sm" disabled={!body.name.trim()}>{system ? 'Save' : 'Add system'}</Button>{onDelete && <ConfirmDelete itemName={system!.name} itemLabel="system" onDelete={onDelete} />}</div>
    </form>
  );
}

const pick = 'h-8 w-auto max-w-56 gap-1 text-xs';

export function HwFrame({ title, lenses, actions, children, inspector, full }: {
  title: string; lenses?: ReactNode; actions?: (hw: Hw) => ReactNode; children: (hw: Hw) => ReactNode; inspector?: (hw: Hw) => ReactNode;
  /** A view that brings its own page and its own records. */
  full?: ReactNode;
}) {
  const { choice, choose, board, hw, error, setError, run } = useHw();
  const [open, setOpen] = useState<'new' | 'edit' | null>(null);
  const [revising, setRevising] = useState(false);
  if (full) return <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"><div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">{lenses}</div><div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">{full}</div></div>;
  const save = async (id: string, body: Partial<HwSystem>) => { if (await run(() => hwApi.saveSystem(choice.enclave, id, body))) { choose({ system: id, revision: body.revision ?? '' }); setOpen(null); } };
  const adding = <Popover open={open === 'new'} onOpenChange={(next) => setOpen(next ? 'new' : null)}><PopoverTrigger asChild><Button type="button" size="sm" variant={board?.systems.length ? 'ghost' : 'primary'}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />System</Button></PopoverTrigger>
    <PopoverContent align="start" className="w-80"><SystemForm onSave={(body) => void save(randomUuid(), body)} /></PopoverContent></Popover>;
  return (
    <WorkbenchView title={title}
      toolbar={<>
        <CircuitBoard className="size-4 text-muted-foreground" aria-hidden="true" />
        {Boolean(board?.systems.length) && <Select value={hw ? choice.system : undefined} onValueChange={(system) => choose({ system, revision: '' })}>
          <SelectTrigger aria-label="System" className={pick}><SelectValue placeholder="System" /></SelectTrigger>
          <SelectContent>{board!.systems.map((one) => <SelectItem key={one.system_id} value={one.system_id}>{one.name}</SelectItem>)}</SelectContent></Select>}
        {hw && (revising ? <form className="flex items-center gap-1" onSubmit={(event) => { event.preventDefault(); const next = new FormData(event.currentTarget).get('revision')?.toString().trim(); if (next && /^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/.test(next)) { choose({ revision: next }); setRevising(false); } }}>
          <Input name="revision" aria-label="New revision" className="h-8 w-20 text-xs" autoFocus /><Button type="submit" size="sm" variant="outline">Open</Button></form>
          : <Select value={hw.revision} onValueChange={(revision) => (revision === '+' ? setRevising(true) : choose({ revision }))}>
            <SelectTrigger aria-label="Board revision" className={pick}><SelectValue /></SelectTrigger>
            <SelectContent>{hw.revisions.map((one) => <SelectItem key={one} value={one}>Rev {one}</SelectItem>)}<SelectItem value="+">Another revision…</SelectItem></SelectContent></Select>)}
        {hw?.system.target && <Badge variant="outline" title="Target">{hw.system.target}</Badge>}
        {hw && <Popover open={open === 'edit'} onOpenChange={(next) => setOpen(next ? 'edit' : null)}><PopoverTrigger asChild><Button type="button" size="icon" variant="ghost" aria-label="System settings" className="size-8"><Settings2 className="size-4" aria-hidden="true" /></Button></PopoverTrigger>
          <PopoverContent align="start" className="w-80"><SystemForm key={hw.system.system_id} system={hw.system} onSave={(body) => void save(hw.system.system_id, body)} onDelete={() => void run(() => hwApi.deleteSystem(choice.enclave, hw.system.system_id)).then((done) => { if (done) { setOpen(null); choose({ system: '', revision: '' }); } })} /></PopoverContent></Popover>}
        {board && adding}
        <Select value={choice.enclave} onValueChange={(enclave) => choose({ enclave: enclave as TaskEnclave, system: '', revision: '' })}>
          <SelectTrigger aria-label="Enclave" className={pick}><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(ENCLAVES).map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent></Select>
        {choice.enclave === 'pdk_nda_airgap' && <Badge variant="destructive"><ShieldAlert className="mr-1 size-3" aria-hidden="true" />TLP:RED, no cloud agent</Badge>}
        {lenses}
        {hw && actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions(hw)}</div>}
      </>}
      notice={error && <Alert variant="destructive"><AlertDescription className="flex items-start justify-between gap-2">{error}<Button type="button" size="sm" variant="ghost" onClick={() => setError(null)}>Dismiss</Button></AlertDescription></Alert>}
      inspector={hw && inspector?.(hw)}>
      {hw ? children(hw) : board ? <EmptyPanel size="page" icon={CircuitBoard} title={board.systems.length ? 'Choose a system' : 'No systems in this enclave'} description="A system is one product with its boards, its logic and its revisions. Reports, bench runs and errata are kept for each." />
        : !error && <NoSource>Loading…</NoSource>}
    </WorkbenchView>
  );
}

/** Sends the files of a tool to the server, which reads them and gives the verdict. */
export function UploadButton({ hw, kind, label, accept, block, onDone }: { hw: Hw; kind: EvidenceKind | ((file: File) => EvidenceKind | null); label: string; accept?: string; block?: string; onDone?: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const send = async (files: File[]) => {
    setBusy(true);
    await hw.run(async () => {
      for (const file of files) {
        const found = typeof kind === 'function' ? kind(file) : kind;
        if (!found) throw new HwError('unknown_kind');
        const saved = await hwApi.upload(hw.choice.enclave, hw.system.system_id, hw.revision, found, file, block);
        onDone?.(saved.evidence_id);
      }
    });
    setBusy(false);
  };
  return <>
    <input ref={input} type="file" multiple hidden accept={accept} aria-label={label} onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ''; if (files.length) void send(files); }} />
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}><Upload className="mr-1.5 size-3.5" aria-hidden="true" />{busy ? 'Reading…' : label}</Button>
  </>;
}
