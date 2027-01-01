import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import { Choice, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { stacks } from './flow';
import { PackageEditor } from './PackageEditor';
import { wsjf } from './structure';
import { NoPackages, Segments, SweFrame } from './SweFrame';
import { SweWorktreesQuotaView } from './SweWorktreesQuotaView';
import { useSweDeployContext } from './deploy/SweDeployContext';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { criterion, STAGE_NAMES, STAGES, sweApi, SweError, type Stage, type SwePackage } from './sweApi';

const W = 640, H = 170, FLOOR = 140;
/** The hill: up while something is unknown, down while it is built. */
const hillY = (pct: number) => FLOOR - 110 * Math.sin((pct / 100) * Math.PI);
const hillX = (pct: number) => 30 + (pct / 100) * (W - 60);

function Hill({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  const open = swe.leaves.filter((one) => one.status !== 'merged' && !one.milestone), item = open.find((one) => one.package_id === selected);
  const [at, setAt] = useState<{ id: string; pct: number } | null>(null);
  const pct = at && at.id === item?.package_id ? at.pct : item?.hill_position_pct ?? 0;
  const save = () => { if (at && item && at.pct !== item.hill_position_pct) void swe.run(() => sweApi.savePackage(swe.scope, item.package_id, { hill_position_pct: at.pct })).finally(() => setAt(null)); };
  return (
    <Panel title="Hill" description="Uphill: finding out what to do. Downhill: doing it. An agent may build only what is over the crest.">
      <svg role="img" aria-label={`${open.filter((one) => one.hill_position_pct < 50).length} packages uphill, ${open.filter((one) => one.hill_position_pct >= 50).length} downhill`} viewBox={`0 0 ${W} ${H}`} className="mx-auto h-auto w-full max-w-3xl">
        <path d={Array.from({ length: 51 }, (_, i) => `${i ? 'L' : 'M'}${hillX(i * 2)},${hillY(i * 2)}`).join('')} fill="none" className="stroke-border" strokeWidth={2} />
        <line x1={W / 2} x2={W / 2} y1={22} y2={FLOOR} className="stroke-border" strokeDasharray="4 4" />
        <text x={W / 4} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-xxs">Figuring it out</text><text x={(W * 3) / 4} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-xxs">Making it happen</text>
        {open.map((one, index) => { const p = one.package_id === item?.package_id ? pct : one.hill_position_pct, same = open.slice(0, index).filter((each) => Math.abs(each.hill_position_pct - p) < 4).length; return (
          <g key={one.package_id} onClick={() => pick(one.package_id)} className="cursor-pointer"><title>{`${one.title}: ${p}%`}</title><circle cx={hillX(p)} cy={hillY(p) - same * 13} r={one.package_id === selected ? 8 : 6} className={cn('stroke-background', p < 50 ? 'fill-warning' : 'fill-primary')} strokeWidth={2} />
            <text x={hillX(p) + (p < 50 ? -11 : 11)} y={hillY(p) - same * 13 + 3} textAnchor={p < 50 ? 'end' : 'start'} className="fill-foreground text-xxs">{one.wbs_code}</text></g>); })}
      </svg>
      {item ? <label className="flex items-center gap-3 text-xs"><span className="min-w-0 flex-1 truncate">{item.title}</span><input type="range" min={0} max={99} value={pct} className="w-1/2 accent-primary" onChange={(event) => setAt({ id: item.package_id, pct: Number(event.target.value) })} onPointerUp={save} onKeyUp={save} onBlur={save} /><span className="w-10 text-right tabular-nums">{pct}%</span></label>
        : <p className="text-xs text-muted-foreground">Choose a package to move it.</p>}
    </Panel>
  );
}

const DONE_WHEN: Record<Stage, string[]> = {
  framing: ['spec_not_anchored'], ready: ['wip_limit'], in_progress: ['no_pull_request', 'wip_limit'], verifying: ['no_checks'], arbitration: ['not_merged'], merged: [],
};

type Lane = 'urgency' | 'component' | 'stack';
const LANES: { value: Lane; label: string }[] = [{ value: 'urgency', label: 'Urgent first' }, { value: 'component', label: 'By component' }, { value: 'stack', label: 'By stack of pull requests' }];

/** Asks why, when a package moves although its stage is not done. The answer is kept with the move. */
function Override({ ask, onClose, onMove }: { ask: { item: SwePackage; to: Stage; unmet: string[] } | null; onClose: () => void; onMove: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open={ask !== null} onOpenChange={(open) => { if (!open) { onClose(); setReason(''); } }}>
      <DialogContent>{ask && <>
        <DialogHeader><DialogTitle>{ask.item.title} is not ready for {STAGE_NAMES[ask.to]}</DialogTitle><DialogDescription>These criteria are not met:</DialogDescription></DialogHeader>
        <ul className="max-h-60 list-disc space-y-1 overflow-auto pl-5 text-sm">{ask.unmet.map((one) => <li key={one}>{criterion(one)}</li>)}</ul>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); onMove(reason); setReason(''); }}><Input aria-label="Reason to move it anyway" placeholder="Reason to move it anyway" value={reason} maxLength={400} onChange={(event) => setReason(event.target.value)} /><Button type="submit" size="sm" disabled={!reason.trim()}>Move anyway</Button></form></>}</DialogContent>
    </Dialog>
  );
}

function Kanban({ swe, selected, pick, waves }: { swe: Swe; selected: string | null; pick: (id: string) => void; waves: ReturnType<typeof stacks> }) {
  const deploy = useSweDeployContext();
  const [lane, setLane] = useState<Lane>('urgency');
  const [ask, setAsk] = useState<{ item: SwePackage; to: Stage; unmet: string[] } | null>(null);
  const cards = swe.leaves.filter((one) => !one.milestone);
  const waveOf = (one: SwePackage) => { const index = waves.findIndex((stack) => stack.length > 1 && stack.some((pull) => pull.number === one.pr_number)); return index < 0 ? 'No stack' : `Stack from #${waves[index][0].number}`; };
  const laneOf = (one: SwePackage) => (lane === 'urgency' ? (one.expedite ? 'Urgent' : 'Normal') : lane === 'component' ? one.pbs_component_ref || 'No component' : waveOf(one));
  const lanes = [...new Set(cards.map(laneOf))].sort((a, b) => Number(b === 'Urgent') - Number(a === 'Urgent') || Number(a.startsWith('No ')) - Number(b.startsWith('No ')) || a.localeCompare(b));
  const move = (item: SwePackage, to: Stage, reason?: string) => {
    setAsk(null);
    if (item.status === to) return;
    void swe.run(async () => {
      try { await sweApi.move(swe.scope, item.package_id, to, reason); } catch (problem) {
        if (problem instanceof SweError && problem.code === 'exit_criteria_unmet') setAsk({ item, to, unmet: (problem.details.unmet as string[] | undefined) ?? [] });
        else throw problem;
      }
    });
  };
  return (
    <Panel title="Board" bodyClassName="overflow-x-auto p-2" actions={<Choice label="Lanes" layout="stacked" className="[&>label]:sr-only" value={lane} onChange={(value) => setLane(value as Lane)} options={LANES} />}>
      <table className="w-full min-w-[52rem] table-fixed border-separate border-spacing-1 text-xs">
        <thead><tr>{STAGES.map((stage) => { const count = swe.board.packages.filter((one) => one.status === stage && cards.includes(one)).length, limit = swe.board.wip[stage];
          return <th key={stage} scope="col" className="rounded bg-muted px-2 py-1 text-left font-medium"><Popover><PopoverTrigger className="flex w-full items-center justify-between gap-1" aria-label={`${STAGE_NAMES[stage]}: what has to be done`}><span className="truncate">{STAGE_NAMES[stage]}</span><span className={cn('tabular-nums text-muted-foreground', limit && count > limit && 'text-destructive')}>{count}{limit ? `/${limit}` : ''}</span></PopoverTrigger>
            <PopoverContent className="w-72 text-xs"><p className="mb-1 font-medium">To leave this stage</p><ul className="list-disc space-y-1 pl-4">{stage === 'merged' ? <li>This is the end.</li> : <>{stage === 'verifying' && <li>Every check of the pull request is green, with those for mutants and architecture if the repository has them</li>}{DONE_WHEN[stage].map((one) => <li key={one}>{one === 'wip_limit' ? 'The next stage has room' : criterion(one)}</li>)}</>}</ul></PopoverContent></Popover></th>; })}</tr></thead>
        {lanes.map((name) => <tbody key={name}><tr><th scope="rowgroup" colSpan={STAGES.length} className="pt-1 text-left font-normal text-muted-foreground">{name}</th></tr>
          <tr>{STAGES.map((stage) => <td key={stage} className="h-16 rounded bg-muted/30 p-1 align-top" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const item = cards.find((one) => one.package_id === event.dataTransfer.getData('text/plain')); if (item) move(item, stage); }}>
            <ul className="max-h-[28rem] space-y-1 overflow-y-auto">{cards.filter((one) => one.status === stage && laneOf(one) === name).sort((a, b) => wsjf(b) - wsjf(a)).map((one) => {
              const activeCell = deploy?.cellForPackage(one.package_id) ?? null;
              return <li key={one.package_id} draggable onDragStart={(event) => event.dataTransfer.setData('text/plain', one.package_id)} className={cn('rounded border border-border bg-background p-1.5', selected === one.package_id && 'border-primary')}>
                <button type="button" className="block w-full text-left" onClick={() => pick(one.package_id)}><span className="line-clamp-2">{one.title}</span></button>
                {activeCell && (
                  <div className="mt-1">
                    <Badge variant={activeCell.cell.status === 'pr_ready' ? 'default' : 'outline'} className="text-[10px]">
                      ◈ {activeCell.cell.status === 'pr_ready' ? 'Arbitration (#048)' : activeCell.cell.status.replace('_', ' ')}
                    </Badge>
                  </div>
                )}
                <span className="mt-1 flex items-center justify-between gap-1 text-muted-foreground">{one.pr_number ? `#${one.pr_number}` : one.wbs_code}
                  <Select value={stage} onValueChange={(to) => move(one, to as Stage)}><SelectTrigger aria-label={`Stage of ${one.title}`} className="h-6 w-auto gap-0.5 border-0 px-1 text-xxs"><SelectValue>Move</SelectValue></SelectTrigger><SelectContent>{STAGES.map((to) => <SelectItem key={to} value={to}>{STAGE_NAMES[to]}</SelectItem>)}</SelectContent></Select></span></li>;
            })}</ul></td>)}</tr></tbody>)}
      </table>
      <Override ask={ask} onClose={() => setAsk(null)} onMove={(reason) => ask && move(ask.item, ask.to, reason)} />
    </Panel>
  );
}

export function SweExecutionHillView(props?: { navigateView?: (view: string) => void }) {
  const [lens, setLens] = useState<'board' | 'worktrees'>('board');
  const [selected, pick] = useState<string | null>(null);
  const lenses = (
    <Segments
      label="Build view"
      value={lens}
      onChange={setLens}
      options={[
        ['board', 'Hill & board'],
        ['worktrees', 'Worktrees & quota'],
      ]}
    />
  );
  if (lens === 'worktrees') {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center border-b border-border px-4 py-1.5">{lenses}</div>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <SweWorktreesQuotaView navigateView={props?.navigateView ?? (() => {})} />
        </div>
      </div>
    );
  }
  return (
    <SweFrame title="Execution and hill chart" onSelectPackage={pick} lenses={lenses} inspector={(swe) => { const item = swe.leaves.find((one) => one.package_id === selected); return item && <PackageEditor key={item.package_id} swe={swe} item={item} onGone={() => pick(null)} />; }}>
      {(swe) => <Body swe={swe} selected={selected} pick={pick} />}
    </SweFrame>
  );
}

function Body({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  const delivery = useSource(() => sweApi.delivery(swe.scope), `${swe.scope.enclave} ${swe.scope.repo}`), waves = delivery.value ? stacks(delivery.value.pulls) : [];
  return <>
    {swe.leaves.length ? <><Hill swe={swe} selected={selected} pick={pick} /><Kanban swe={swe} selected={selected} pick={pick} waves={waves} /></> : <NoPackages />}
    <Panel title="Open pull requests" description="Those that build on each other stand together, the lowest first.">
      {delivery.error ? <NoSource>{delivery.error}</NoSource> : !delivery.value ? <NoSource>Asking GitHub…</NoSource> : !waves.length ? <NoSource>No pull request is open.</NoSource> : <ul className="space-y-3 text-xs">{waves.map((stack) => <li key={stack.map((pull) => pull.number).join()}><ol className={cn(stack.length > 1 && 'border-l-2 border-primary/50 pl-3')}>{stack.map((pull) => <li key={pull.number} className="flex items-center gap-2 py-1">
        <span className="tabular-nums text-muted-foreground">#{pull.number}</span><span className="min-w-0 flex-1 truncate">{pull.title}</span>{pull.draft && <Badge variant="outline">Draft</Badge>}<code className="hidden max-w-40 truncate text-muted-foreground md:inline">{pull.head} → {pull.base}</code>
        <a href={pull.url} target="_blank" rel="noopener noreferrer" aria-label={`Pull request ${pull.number} on GitHub`}><ExternalLink className="size-3.5" /></a></li>)}</ol></li>)}</ul>}
    </Panel>
  </>;
}
