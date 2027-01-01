import { useState, type ReactNode } from 'react';
import { Download, Plus } from 'lucide-react';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { downloadFile } from '../advancedTools';
import { Field, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { reverts } from './flow';
import { typst } from './governance';
import { randomUuid } from './ids';
import { DaciCanvas, DaciEditor, PostMortemEditor, PostMortems, RaidCanvas, RaidEditor } from './registers';
import { Segments, SweFrame } from './SweFrame';
import { useSweDeployContext } from './deploy/SweDeployContext';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { sweApi, SweError, type Matrix, type Requirement } from './sweApi';

type Lens = 'rtm' | 'raid' | 'daci' | 'learn';
const lines = (text: string) => text.split('\n').map((one) => one.trim()).filter(Boolean);

// ------------------------------------------------------------------------ RTM

const STATUS: Record<Requirement['status'], [string, 'secondary' | 'destructive' | 'outline', string]> = {
  verified: ['Verified', 'secondary', ''], drift: ['Drift', 'outline', 'border-warning text-warning'], unverified: ['Unverified', 'destructive', ''], unknown: ['Not read', 'outline', ''],
};
const reason = (name: string) => ({ no_test: 'No test', no_code: 'No code', not_confirmed: 'Not confirmed yet' }[name] ?? (name.startsWith('changed:') ? `Changed since: ${name.slice(8)}` : name));

function References({ swe, row, onDone }: { swe: Swe; row: Requirement; onDone: () => void }) {
  const [code, setCode] = useState(row.code.join('\n')), [tests, setTests] = useState(row.tests.join('\n')), [design, setDesign] = useState(row.design ?? '');
  const [note, setNote] = useState<string | null>(null);
  const confirm = (why?: string) => void swe.run(async () => {
    try { await sweApi.confirm(swe.scope, row.key, why); setNote(null); } catch (problem) { if (problem instanceof SweError && problem.code === 'checks_not_green' && !why) { setNote(''); return; } throw problem; }
    onDone();
  });
  return (
    <Panel title={row.key}>
      <p className="mb-3 text-xs">{row.text}</p>
      {row.reasons.length > 0 && <ul className="mb-3 list-disc pl-4 text-xs text-muted-foreground">{row.reasons.map((one) => <li key={one}>{reason(one)}</li>)}</ul>}
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void swe.save('traces', row.trace_id ?? null, { requirement_key: row.key, design_ref: design, code_refs: lines(code), test_refs: lines(tests) }).then((saved) => saved && onDone()); }}>
        <Field layout="stacked" label="Code" hint="One on each line, as path or path#symbol. Files that name the requirement are found without this."><Textarea rows={3} className="font-mono text-xs" value={code} onChange={(event) => setCode(event.target.value)} /></Field>
        <Field layout="stacked" label="Tests"><Textarea rows={3} className="font-mono text-xs" value={tests} onChange={(event) => setTests(event.target.value)} /></Field>
        <Field layout="stacked" label="Design section"><Input value={design} onChange={(event) => setDesign(event.target.value)} /></Field>
        <div className="flex gap-2"><Button type="submit" size="sm" variant="outline">Save references</Button><Button type="button" size="sm" disabled={row.status === 'unknown' || !row.code.length || !row.tests.length} onClick={() => confirm()}>Confirm</Button></div>
      </form>
      {row.verified_at && <p className="mt-3 text-xs text-muted-foreground">Confirmed on {new Date(row.verified_at).toLocaleString()} for commit {row.verified_commit?.slice(0, 7)}, checks: {row.verified_checks}.{row.verified_note ? ` ${row.verified_note}` : ''}</p>}
      <Dialog open={note !== null} onOpenChange={(open) => !open && setNote(null)}><DialogContent><DialogHeader><DialogTitle>The checks of this commit are not green</DialogTitle><DialogDescription>Say why the requirement holds anyway. This is kept with the confirmation.</DialogDescription></DialogHeader>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (note?.trim()) confirm(note.trim()); }}><Input aria-label="Why it holds anyway" value={note ?? ''} maxLength={400} onChange={(event) => setNote(event.target.value)} /><Button type="submit" size="sm" disabled={!note?.trim()}>Confirm</Button></form></DialogContent></Dialog>
    </Panel>
  );
}

function Rtm({ swe, matrix, error, selected, pick }: { swe: Swe; matrix: Matrix | null; error: string | null; selected: string | null; pick: (key: string) => void }) {
  const deploy = useSweDeployContext();
  if (error) return <NoSource>{error}</NoSource>;
  if (!matrix) return <NoSource>Reading the repository…</NoSource>;
  const activeCells = deploy?.activeRun?.cells ?? [];
  const cellForRow = (row: Requirement) =>
    activeCells.find((c) => row.key.includes(c.wbs_code.replace(/\./g, '-')) || row.key.startsWith(c.worktree_branch.replace(/^agent\//, '')));
  const save = (kind: 'json' | 'typst') => void swe.run(async () => {
    const whole = await sweApi.exportRtm(swe.scope), name = `requirements-${swe.scope.repo.replace('/', '-')}`;
    if (kind === 'json') downloadFile(`${name}.json`, JSON.stringify(whole, null, 2), 'application/json'); else downloadFile(`${name}.typ`, typst(whole, swe.scope.repo), 'text/plain');
  });
  return (
    <Panel title="Requirements" bodyClassName="p-0"
      actions={<>{(['json', 'typst'] as const).map((kind) => <Button key={kind} type="button" size="sm" variant="ghost" disabled={!matrix.commit || !matrix.rows.length} onClick={() => save(kind)}><Download className="mr-1 size-3.5" aria-hidden="true" />{kind === 'json' ? 'JSON' : 'Typst'}</Button>)}</>}>
      <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{matrix.commit ? `Commit ${matrix.commit.slice(0, 7)}. A confirmed row drifts when its clause, code or test changes.` : 'The repository was not read, so nothing can be verified.'}</p>
      {!matrix.rows.length ? <NoSource>No requirements. They come from the acceptance clauses of the packages, and from changes/*/spec.md in the repository.</NoSource>
        : <Table><TableHeader><TableRow>{['Requirement', 'Design', 'Code', 'Tests', 'Status'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{matrix.rows.map((row) => { const [name, variant, tone] = STATUS[row.status]; const liveCell = cellForRow(row); const cell = (list: string[]) => (list.length ? <span title={list.join('\n')} className={cn(list.some((one) => row.reasons.includes(`changed:${one}`)) && 'text-warning')}>{list[0].split('/').pop()}{list.length > 1 && ` +${list.length - 1}`}</span> : <span className="text-destructive">None</span>);
            return <TableRow key={row.key} className={cn(selected === row.key && 'bg-primary/10')}><TableCell className="max-w-72"><button type="button" className="text-left" onClick={() => pick(row.key)}><span className="block text-xs font-medium">{row.key}</span><span className="line-clamp-2 text-xs text-muted-foreground">{row.text}</span></button></TableCell>
              <TableCell className="max-w-32 truncate text-xs">{row.design || '—'}</TableCell><TableCell className="text-xs">{cell(row.code)}</TableCell><TableCell className="text-xs">{cell(row.tests)}</TableCell><TableCell><div className="flex flex-wrap items-center gap-1"><Badge variant={variant} className={tone} title={row.code_name}>{name}</Badge>{liveCell && <Badge variant="outline" className="text-[10px]">◈ {liveCell.mutant_kill_pct != null ? `Mutants ${Math.round(liveCell.mutant_kill_pct)}%` : liveCell.status.replace('_', ' ')}</Badge>}</div></TableCell></TableRow>; })}</TableBody></Table>}
    </Panel>
  );
}

// --------------------------------------------------------------- post-mortems

const CAUSES = [['spec', 'Requirements'], ['code', 'Code and logic'], ['test', 'Tests that missed it'], ['toolchain', 'Tools'], ['environment', 'Environment'], ['review', 'Review']] as const;

function Learn({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  const delivery = useSource(() => sweApi.delivery(swe.scope), `${swe.scope.enclave} ${swe.scope.repo}`), known = new Set(swe.board.postmortems.map((one) => one.source_ref));
  const open = (delivery.value ? reverts(delivery.value) : []).filter((pull) => !known.has(`#${pull.number}`)).slice(0, 5);
  return <>
    {open.length > 0 && <Panel title="Reverts without a post-mortem" bodyClassName="p-0"><ul className="divide-y divide-border text-xs">{open.map((pull) => <li key={pull.number} className="flex items-center gap-2 px-3 py-2"><span className="min-w-0 flex-1 truncate">#{pull.number} {pull.title}</span><Button type="button" size="sm" variant="outline" onClick={() => { const id = randomUuid(); void swe.save('postmortems', id, { title: pull.title.slice(0, 300), source_ref: `#${pull.number}`, occurred_on: pull.merged_at!.slice(0, 10) }).then((saved) => saved && pick(id)); }}>Start</Button></li>)}</ul></Panel>}
    <PostMortems swe={swe} selected={selected} pick={pick} causes={CAUSES} title="Post-mortems and retros" />
  </>;
}

const NEW: Record<Exclude<Lens, 'rtm'>, { register: 'raid' | 'daci' | 'postmortems'; body: object }> = {
  raid: { register: 'raid', body: { raid_kind: 'risk', title: 'New risk', likelihood_1_5: 3, impact_1_5: 3 } }, daci: { register: 'daci', body: { topic: 'New topic', driver: 'Me' } }, learn: { register: 'postmortems', body: { title: 'New post-mortem' } },
};

function Governance({ swe, lens, selected, pick, matrix }: { swe: Swe; lens: Lens; selected: string | null; pick: (id: string) => void; matrix: { value: Matrix | null; error: string | null } }) {
  if (lens === 'rtm') return <Rtm swe={swe} matrix={matrix.value} error={matrix.error} selected={selected} pick={pick} />;
  const { register, body } = NEW[lens], add = () => { const id = randomUuid(); void swe.save(register, id, body).then((saved) => saved && pick(id)); };
  return <><div className="flex justify-end"><Button type="button" size="sm" variant="outline" onClick={add}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add</Button></div>
    {lens === 'raid' ? <RaidCanvas swe={swe} selected={selected} pick={pick} /> : lens === 'daci' ? <DaciCanvas swe={swe} selected={selected} pick={pick} /> : <Learn swe={swe} selected={selected} pick={pick} />}</>;
}

/** The matrix is read once for the canvas and the rail. */
function WithMatrix({ swe, lens, children }: { swe: Swe; lens: Lens; children: (matrix: { value: Matrix | null; error: string | null; again: () => void }) => ReactNode }) {
  const matrix = useSource(lens === 'rtm' ? () => sweApi.rtm(swe.scope) : null, `${swe.scope.enclave} ${swe.scope.repo} ${lens === 'rtm'}`);
  return children(matrix);
}

export function SweGovernanceRtmView() {
  const [lens, setLens] = useState<Lens>('rtm'), [selected, pick] = useState<string | null>(null);
  const gone = () => pick(null);
  return (
    <SweFrame title="Governance, RAID and requirements" lenses={<Segments label="View" value={lens} onChange={(next) => { setLens(next); pick(null); }} options={[['rtm', 'Requirements'], ['raid', 'RAID'], ['daci', 'DACI'], ['learn', 'Post-mortems']]} />}
      inspector={(swe) => {
        const raid = swe.board.raid.find((one) => one.raid_id === selected), daci = swe.board.daci.find((one) => one.daci_id === selected), post = swe.board.postmortems.find((one) => one.postmortem_id === selected);
        return raid ? <RaidEditor key={selected} swe={swe} item={raid} onGone={gone} /> : daci ? <DaciEditor key={selected} swe={swe} item={daci} onGone={gone} /> : post ? <PostMortemEditor causes={CAUSES} key={selected} swe={swe} item={post} onGone={gone} /> : undefined;
      }}>
      {(swe) => <WithMatrix swe={swe} lens={lens}>{(matrix) => { const row = matrix.value?.rows.find((one) => one.key === selected); return <><Governance swe={swe} lens={lens} selected={selected} pick={pick} matrix={matrix} />{lens === 'rtm' && row && <References key={row.key} swe={swe} row={row} onDone={matrix.again} />}</>; }}</WithMatrix>}
    </SweFrame>
  );
}
