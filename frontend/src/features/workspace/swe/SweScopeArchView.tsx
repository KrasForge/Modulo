import { useState } from 'react';
import { ChevronDown, ChevronRight, Compass, Plus } from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, cn, Input, Progress } from '@/ui';
import { EmptyPanel, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { PackageEditor } from './PackageEditor';
import { addPackage } from './packages';
import { span } from './plan';
import { matrixOrder, quadrants, tree, value, wsjf, type Node } from './structure';
import { NoPackages, Segments, SweFrame } from './SweFrame';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { SweScheduleCcpmView } from './SweScheduleCcpmView';
import { useSweDeployContext } from './deploy/SweDeployContext';
import { buildUphillWorkspaceLinks, isUphillItem, startUphillDiscoverySession } from '../uphillDiscovery';
import { STAGE_NAMES, sweApi, type ModuleGraph, type SwePackage } from './sweApi';

type Lens = 'tree' | 'map' | 'wsjf' | 'dsm' | 'schedule';
interface Picking { selected: string | null; pick: (id: string | null) => void }

function Branch({ swe, node, depth, selected, pick }: Picking & { swe: Swe; node: Node; depth: number }) {
  const [open, setOpen] = useState(true);
  const [discoveryState, setDiscoveryState] = useState<'idle' | 'starting' | 'linked' | 'error'>('idle');
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const deploy = useSweDeployContext();
  const { item, children } = node, heading = children.length > 0;
  const activeCell = !heading ? deploy?.cellForPackage(item.package_id) ?? null : null;
  const uphill = !heading && !item.milestone && isUphillItem(item.hill_position_pct);

  const runUphillDiscovery = async () => {
    setDiscoveryState('starting');
    setDiscoveryError(null);
    try {
      const workspaceLinks = buildUphillWorkspaceLinks({
        workspaceId: 'personal',
        packageId: item.package_id,
        packageVersion: item.revision,
        missionId: item.mission_id,
        rtmKey: item.acceptance_ears_json[0]?.id ?? null,
      });
      await startUphillDiscoverySession({
        namespace: swe.scope.enclave,
        mode: 'Problem-Solving',
        intent: `Resolve uphill discovery for ${item.wbs_code} ${item.title}`,
        workspaceLinks,
        enclaveCustody: swe.scope.enclave,
        pendingLink: {
          packageId: item.package_id,
          scope: swe.scope,
          pkg: item,
          existingRtmKey: item.acceptance_ears_json[0]?.id,
        },
      });
      setDiscoveryState('linked');
    } catch (error) {
      setDiscoveryState('error');
      setDiscoveryError(error instanceof Error ? error.message : 'Unable to start discovery session.');
    }
  };

  return (
    <li>
      <div className={cn('flex items-center gap-2 py-1.5 pr-2 text-xs hover:bg-muted/40', selected === item.package_id && 'bg-primary/10')} style={{ paddingLeft: `${depth * 1.25 + 0.5}rem` }}>
        {heading ? <button type="button" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${item.title}`} onClick={() => setOpen(!open)}>{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button> : <span className="w-3.5" />}
        <button type="button" onClick={() => pick(item.package_id)} className="flex min-w-0 flex-1 items-center gap-2 text-left"><span className="tabular-nums text-muted-foreground">{item.wbs_code}</span>
          <span className={cn('truncate', heading && 'font-medium')}>{item.title}</span>{item.pbs_component_ref && <code className="hidden truncate text-muted-foreground md:inline">{item.pbs_component_ref}</code>}</button>
        {activeCell && (
          <Badge variant={activeCell.cell.status === 'pr_ready' ? 'default' : 'outline'} className="shrink-0 gap-1 text-[11px]">
            ◈ {activeCell.cell.status === 'pr_ready' ? 'Arbitration (#048)' : activeCell.cell.status.replace('_', ' ')}
          </Badge>
        )}
        {uphill && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 shrink-0 gap-1 px-2 text-[11px]"
            data-testid={`run-uphill-discovery-${item.package_id}`}
            disabled={discoveryState === 'starting'}
            title={discoveryError ?? `Start a linked Noesis discovery session for ${item.wbs_code}`}
            onClick={() => void runUphillDiscovery()}
          >
            <Compass className="size-3" aria-hidden="true" />
            <span>{discoveryState === 'linked' ? 'Discovery linked' : 'Run Uphill Discovery'}</span>
          </Button>
        )}
        {discoveryState === 'error' && discoveryError && (
          <Badge variant="destructive" role="alert" className="shrink-0 text-[11px]">
            {discoveryError}
          </Badge>
        )}
        {heading ? <span className="w-28 shrink-0"><Progress value={(node.merged / node.leaves) * 100} aria-label={`${node.merged} of ${node.leaves} done`} className="h-1.5" /></span> : !item.milestone && <Badge variant="outline">WSJF {wsjf(item).toFixed(1)}</Badge>}
        <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">{span(node.effort / 60)}</span>{!heading && <Badge variant="secondary">{item.release_slice}</Badge>}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Add a package below ${item.title}`} onClick={() => void addPackage(swe, item).then((id) => id && pick(id))}><Plus className="size-3.5" /></Button>
      </div>
      {heading && open && <ul>{children.map((child) => <Branch key={child.item.package_id} swe={swe} node={child} depth={depth + 1} selected={selected} pick={pick} />)}</ul>}
    </li>
  );
}

/** Steps from left to right, releases from top to bottom. A card dropped below a line moves to that release. */
function StoryMap({ swe, selected, pick }: Picking & { swe: Swe }) {
  const [added, setAdded] = useState<string[]>([]);
  const [name, setName] = useState('');
  const all = swe.leaves;
  const steps = [...new Set(all.map((one) => one.story_backbone_step))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : 0));
  const slices = [...new Set([...swe.board.packages.map((one) => one.release_slice), ...added])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const move = (id: string, release_slice: string, story_backbone_step: string) => {
    const one = all.find((each) => each.package_id === id);
    if (one && (one.release_slice !== release_slice || one.story_backbone_step !== story_backbone_step)) void swe.run(() => sweApi.savePackage(swe.scope, id, { release_slice, story_backbone_step }));
  };
  const cardMinutes = (one: SwePackage) => (one.pert_optimistic_min + 4 * one.pert_likely_min + one.pert_pessimistic_min) / 6;

  return (
    <Panel
      title="Story map"
      description="Backbone steps left to right, release slices top to bottom. Drag any card to move its step or release."
      actions={
        <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (name.trim()) { setAdded([...added, name.trim()]); setName(''); } }}>
          <Input aria-label="Name of a release" placeholder="New release" className="h-7 w-28 text-xs" value={name} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" size="sm" variant="ghost">Add line</Button>
        </form>
      }
    >
      <div className="overflow-x-auto pb-2">
        <table className="w-full border-separate border-spacing-2 text-xs">
          <thead>
            <tr>
              {steps.map((step) => {
                const count = all.filter((one) => one.story_backbone_step === step).length;
                return (
                  <th
                    key={step}
                    scope="col"
                    className="min-w-[11.5rem] rounded-md border border-border bg-muted/60 px-3 py-2 text-left font-medium text-foreground"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{step || 'Unassigned step'}</span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{count}</span>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          {slices.map((slice) => {
            const sliceLeaves = all.filter((one) => one.release_slice === slice);
            const sliceMinutes = sliceLeaves.reduce((total, one) => total + (one.milestone ? 0 : cardMinutes(one)), 0);
            return (
              <tbody key={slice}>
                <tr>
                  <th scope="rowgroup" colSpan={steps.length} className="pt-3 text-left">
                    <div className="flex items-center gap-2 border-t border-border pt-2">
                      <span className="font-semibold text-primary">{slice}</span>
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {sliceLeaves.length} {sliceLeaves.length === 1 ? 'package' : 'packages'} · {span(sliceMinutes / 60)}
                      </span>
                    </div>
                  </th>
                </tr>
                <tr>
                  {steps.map((step) => {
                    const cards = sliceLeaves
                      .filter((one) => one.story_backbone_step === step)
                      .sort((a, b) => wsjf(b) - wsjf(a));
                    return (
                      <td
                        key={step}
                        className="min-w-[11.5rem] rounded-md bg-surface/35 p-1.5 align-top"
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => { event.preventDefault(); move(event.dataTransfer.getData('text/plain'), slice, step); }}
                      >
                        {cards.length === 0 ? (
                          <div className="flex min-h-14 items-center justify-center rounded border border-dashed border-border/50 text-[11px] text-muted-foreground/50">
                            —
                          </div>
                        ) : (
                          <ul className="space-y-1.5">
                            {cards.map((one) => (
                              <li key={one.package_id}>
                                <button
                                  type="button"
                                  draggable
                                  onDragStart={(event) => event.dataTransfer.setData('text/plain', one.package_id)}
                                  onClick={() => pick(one.package_id)}
                                  className={cn(
                                    'flex w-full flex-col gap-1.5 rounded-md border bg-card p-2.5 text-left transition-colors hover:border-primary/60',
                                    selected === one.package_id ? 'border-primary ring-1 ring-primary/30' : 'border-border',
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                    <span className="font-mono font-medium tabular-nums text-foreground/80">{one.wbs_code}</span>
                                    <span className="font-mono tabular-nums">{one.milestone ? 'Milestone' : span(cardMinutes(one) / 60)}</span>
                                  </div>
                                  <span className="line-clamp-2 text-xs font-medium leading-snug text-foreground">{one.title}</span>
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                    <span className="truncate">{STAGE_NAMES[one.status]}</span>
                                    {!one.milestone && <span className="shrink-0 font-mono tabular-nums">WSJF {wsjf(one).toFixed(1)}</span>}
                                  </div>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
    </Panel>
  );
}

function Priority({ swe, selected, pick }: Picking & { swe: Swe }) {
  const [grid, setGrid] = useState(false);
  const open = swe.leaves.filter((one) => one.status !== 'merged' && !one.milestone);
  const row = (one: SwePackage) => <button key={one.package_id} type="button" onClick={() => pick(one.package_id)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted/40', selected === one.package_id && 'bg-primary/10')}>
    <span className="w-10 font-medium tabular-nums">{wsjf(one).toFixed(1)}</span><span className="min-w-0 flex-1 truncate">{one.title}</span><span className="tabular-nums text-muted-foreground">{value(one)} / {span((one.pert_optimistic_min + 4 * one.pert_likely_min + one.pert_pessimistic_min) / 360)}</span></button>;
  return (
    <Panel title="Priority" description={grid ? 'Split at the median of value and effort.' : 'Value, urgency and risk reduced, for each hour of expected work.'} bodyClassName="p-0"
      actions={<Segments label="Form" value={grid ? 'grid' : 'list'} onChange={(next) => setGrid(next === 'grid')} options={[['list', 'Ranked'], ['grid', 'Value and effort']]} />}>
      {grid ? <div className="grid gap-px bg-border sm:grid-cols-2">{Object.entries(quadrants(open)).map(([name, list]) => <section key={name} className="min-h-24 bg-background"><h4 className="px-3 pt-2 text-xs font-medium">{name}</h4>{list.map(row)}</section>)}</div>
        : <div className="divide-y divide-border">{[...open].sort((a, b) => wsjf(b) - wsjf(a)).map(row)}</div>}
    </Panel>
  );
}

function DependencyMatrix({ graph, error, onOpen, highlight }: { graph: ModuleGraph | null; error: string | null; onOpen: (prefix: string) => void; highlight?: string }) {
  if (error) return <Alert><AlertDescription>{error}</AlertDescription></Alert>;
  if (!graph) return <NoSource>Reading the source from GitHub…</NoSource>;
  if (!graph.modules.length) return <EmptyPanel title="No modules" description="There is no Python, TypeScript, JavaScript, Java or Rust in this folder." />;
  const { order, cycles } = matrixOrder(graph.modules.length, graph.edges);
  const cyclic = new Map(cycles.flatMap((group, index) => group.map((one) => [one, index] as const)));
  const cell = new Map(graph.edges.map((edge) => [`${edge.from} ${edge.to}`, edge]));
  return (
    <Panel title={`Modules of ${graph.prefix || 'the repository'}`} description={`Commit ${graph.commit.slice(0, 7)}. A row uses the columns that are marked.`} actions={graph.prefix && <Button type="button" size="sm" variant="ghost" onClick={() => onOpen(graph.prefix.replace(/[^/]+\/$/, ''))}>Up</Button>}>
      {cycles.length > 0 ? <Alert variant="destructive" className="mb-3"><AlertDescription>{cycles.length === 1 ? '1 circular coupling' : `${cycles.length} circular couplings`}: {cycles.map((group) => group.map((one) => graph.modules[one].name).join(' ⇄ ')).join('; ')}. Break them before agents work on these modules at the same time.</AlertDescription></Alert>
        : <p className="mb-3 text-xs">No circular coupling.</p>}
      <div className="overflow-auto"><table className="border-collapse text-xxs"><thead><tr><th /><th />{order.map((_, index) => <th key={index} scope="col" className="w-6 font-normal text-muted-foreground">{index + 1}</th>)}</tr></thead>
        <tbody>{order.map((from, row) => <tr key={from}><td className="pr-1 text-right text-muted-foreground">{row + 1}</td>
          <th scope="row" className={cn('max-w-56 truncate pr-2 text-left font-normal', highlight && graph.modules[from].name.startsWith(highlight) && 'font-medium text-primary')}>{graph.modules[from].name.endsWith('/') ? <button type="button" className="underline-offset-2 hover:underline" onClick={() => onOpen(graph.prefix + graph.modules[from].name)}>{graph.modules[from].name}</button> : graph.modules[from].name}</th>
          {order.map((to, column) => {
            const edge = cell.get(`${from} ${to}`), circular = edge && cyclic.has(from) && cyclic.get(from) === cyclic.get(to);
            return <td key={to} title={edge && `${edge.count} imports, such as ${edge.example}`} className={cn('size-6 border border-border text-center tabular-nums', row === column && 'bg-muted', edge && !circular && 'bg-primary/20', circular && 'bg-destructive/30 font-medium')}>{edge?.count}{circular && <span className="sr-only"> circular</span>}</td>;
          })}</tr>)}</tbody></table></div>
    </Panel>
  );
}

export function SweScopeArchView() {
  const [lens, setLens] = useState<Lens>('tree');
  const [selected, pick] = useState<string | null>(null);
  const lenses = (
    <Segments
      label="View"
      value={lens}
      onChange={setLens}
      options={[
        ['tree', 'Tree'],
        ['map', 'Story map'],
        ['wsjf', 'Priority'],
        ['dsm', 'Dependencies'],
        ['schedule', 'Schedule'],
      ]}
    />
  );
  if (lens === 'schedule') {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center border-b border-border px-4 py-1.5">{lenses}</div>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <SweScheduleCcpmView />
        </div>
      </div>
    );
  }
  return (
    <SweFrame title="Scope and architecture"
      wide={lens === 'map' || lens === 'dsm'}
      lenses={lenses}
      onSelectPackage={pick}
      onInspectDsm={() => setLens('dsm')}
      actions={(swe) => <Button type="button" size="sm" variant="outline" onClick={() => void addPackage(swe).then((id) => id && pick(id))}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Package</Button>}
      inspector={(swe) => { const item = swe.board.packages.find((one) => one.package_id === selected); return item && <PackageEditor key={item.package_id} swe={swe} item={item} onGone={() => pick(null)} onInspect={() => setLens('dsm')} />; }}>
      {(swe) => <Body swe={swe} lens={lens} selected={selected} pick={pick} />}
    </SweFrame>
  );
}

function Body({ swe, lens, selected, pick }: Picking & { swe: Swe; lens: Lens }) {
  const [prefix, setPrefix] = useState('');
  const graph = useSource(lens === 'dsm' ? () => sweApi.modules(swe.scope, prefix) : null, `${swe.scope.enclave} ${swe.scope.repo} ${prefix} ${lens === 'dsm'}`);
  const component = swe.board.packages.find((one) => one.package_id === selected)?.pbs_component_ref;
  if (lens === 'dsm') return <DependencyMatrix graph={graph.value} error={graph.error} onOpen={setPrefix} highlight={component?.slice(prefix.length) || undefined} />;
  if (!swe.board.packages.length) return <NoPackages onAdd={() => void addPackage(swe).then((id) => id && pick(id))} />;
  if (lens === 'map') return <StoryMap swe={swe} selected={selected} pick={pick} />;
  if (lens === 'wsjf') return <Priority swe={swe} selected={selected} pick={pick} />;
  // Headings stay when only their children are in the release.
  const keep = new Set(swe.leaves.map((one) => one.package_id));
  const byId = new Map(swe.board.packages.map((one) => [one.package_id, one]));
  for (const one of swe.leaves) for (let up = one.parent_id; up && !keep.has(up); up = byId.get(up)?.parent_id ?? null) keep.add(up);
  return <Panel title="Work breakdown" description="A heading is the sum of what lies below it." bodyClassName="p-0"><ul className="divide-y divide-border">{tree(swe.board.packages.filter((one) => keep.has(one.package_id))).map((node) => <Branch key={node.item.package_id} swe={swe} node={node} depth={0} selected={selected} pick={pick} />)}</ul></Panel>;
}
