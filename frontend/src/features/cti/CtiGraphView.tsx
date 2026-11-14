import { useCallback, useEffect, useRef, useState } from 'react';
import { Crosshair, Maximize2, Minus, Network, Plus, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, cn } from '@/ui';
import { EmptyPanel, FilterChips, ListRow, ListRows, Panel, SearchInput, ViewShell } from '../workspace/viewkit';
import type { WorkspaceViewProps } from '../workspace/plugins/types';
import { KINDS, TAXONOMY, ctiApi, type CtiObject, type CtiKind, type Graph, type GraphNode } from './ctiApi';
import { KIND_COLORS, KIND_ICONS, attributeSummary, kindView } from './kinds';
import { CtiGraphCanvas } from './CtiGraphCanvas';

const ADVERSARY_KINDS: CtiKind[] = ['actor', 'campaign', 'malware'];
const DEPTHS = [{ value: '1', label: '1 hop' }, { value: '2', label: '2 hops' }, { value: '3', label: '3 hops' }] as const;

/** The CTI knowledge graph: a focus record and its typed neighbourhood, or the most recent overview. */
export function CtiGraphView({ navigateView }: WorkspaceViewProps) {
  const [params, setParams] = useSearchParams();
  const focus = params.get('focus') ?? '';
  const [depth, setDepth] = useState<(typeof DEPTHS)[number]['value']>('2');
  const [kinds, setKinds] = useState<CtiKind[]>(ADVERSARY_KINDS);
  const controls = useRef<{ zoomBy: (factor: number) => void; fit: () => void } | null>(null);
  const [graph, setGraph] = useState<Graph>();
  const [selected, setSelected] = useState<GraphNode>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<CtiObject[]>([]);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let live = true;
    setBusy(true); setError(undefined);
    ctiApi.graph({ focus: focus || undefined, depth: Number(depth), limit: focus ? 300 : 150, scope: kinds.join(',') })
      .then(next => { if (live) { setGraph(next); setSelected(next.nodes.find(node => node.id === focus)); } })
      .catch(reason => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [focus, depth, kinds, revision]);

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    let live = true;
    const timer = window.setTimeout(() => void ctiApi.list({ q, limit: 8 }).then(page => { if (live) setResults(page.items); }).catch(() => undefined), 200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [q]);

  const setFocus = useCallback((id: string) => { setParams(current => { const next = new URLSearchParams(current); if (id) next.set('focus', id); else next.delete('focus'); return next; }); setQ(''); }, [setParams]);
  const kindsShown = graph ? KINDS.filter(kind => graph.nodes.some(node => node.kind === kind)) : [];

  return (
    <ViewShell title="CTI Graph" icon={Network}
      subtitle={graph ? `${graph.nodes.length} records · ${graph.edges.length} relationships${!focus && graph.seed ? ` · largest cluster, around ${graph.nodes.find(node => node.id === graph.seed)?.name ?? 'the most connected record'}` : ''} · ${graph.projection === 'neo4j' ? 'Neo4j projection active' : 'read from Postgres'}` : 'Typed STIX-style relationships between actors, identities, infrastructure, malware and indicators.'}
      actions={<>
        {focus && <Button variant="outline" onClick={() => setFocus('')}>Overview</Button>}
        <Button variant="ghost" size="icon" aria-label="Refresh" disabled={busy} onClick={() => setRevision(value => value + 1)}><RefreshCw /></Button>
      </>}
      toolbar={<>
        <SearchInput value={q} onChange={setQ} placeholder="Focus on a record…" label="Find a record to focus" />
        <FilterChips label="Depth" value={depth} onChange={setDepth} options={DEPTHS} />
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">Categories in the graph</legend>
          <span className="text-[13px] text-muted-foreground">Show</span>
          {KINDS.map(kind => {
            const on = kinds.includes(kind);
            return (
              <Button key={kind} type="button" size="sm" variant={on ? 'secondary' : 'ghost'} aria-pressed={on}
                className={cn('h-7 gap-1.5 px-2 text-[12px]', !on && 'text-muted-foreground')}
                onClick={() => setKinds(current => current.includes(kind) ? (current.length > 1 ? current.filter(value => value !== kind) : current) : [...current, kind])}>
                <span className="inline-block size-2 rounded-full" style={{ background: KIND_COLORS[kind] }} />{TAXONOMY.kinds[kind].title}
              </Button>
            );
          })}
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[12px] underline" onClick={() => setKinds(kinds.length === KINDS.length ? ADVERSARY_KINDS : [...KINDS])}>
            {kinds.length === KINDS.length ? 'Adversaries only' : 'Everything'}
          </Button>
        </fieldset>
      </>}>
      {results.length > 0 && (
        <Panel title="Focus on" className="mb-4" bodyClassName="p-0">
          <ListRows className="max-h-72 overflow-y-auto overscroll-contain">{results.map(result => <ListRow key={result.id} title={result.name} detail={`${TAXONOMY.kinds[result.kind].singular} · ${attributeSummary(result.kind, result.attributes)}`} onOpen={() => setFocus(result.id)} openLabel={`Focus on ${result.name}`} />)}</ListRows>
        </Panel>
      )}
      {error && <p role="alert" className="mb-4 rounded-md border border-destructive/40 px-3 py-2 text-[13px] text-destructive">{error}</p>}
      {graph && graph.nodes.length === 0 ? (
        <EmptyPanel icon={Network} title="The graph is empty" description="Create actors, identities and infrastructure and link them, or ingest a watch's findings." size="page" />
      ) : graph && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="relative overflow-hidden rounded-lg border border-border bg-surface-1">
            <CtiGraphCanvas graph={graph} focus={focus} selectedId={selected?.id} controls={controls}
              onSelect={setSelected} onFocus={setFocus} />
            <div className="absolute right-2 top-2 flex flex-col gap-1">
              <Button variant="outline" size="icon-sm" aria-label="Zoom in" onClick={() => controls.current?.zoomBy(1.3)}><Plus /></Button>
              <Button variant="outline" size="icon-sm" aria-label="Zoom out" onClick={() => controls.current?.zoomBy(1 / 1.3)}><Minus /></Button>
              <Button variant="outline" size="icon-sm" aria-label="Fit to view" onClick={() => controls.current?.fit()}><Maximize2 /></Button>
            </div>
            <p className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-muted-foreground">Scroll to zoom · drag to pan · drag a record to pin it · double-click to re-centre</p>
          </div>
          <div className="space-y-4">
            {selected ? (
              <Panel title={selected.name} description={<span className="flex flex-wrap gap-1"><Badge variant="secondary">{TAXONOMY.kinds[selected.kind].singular}</Badge><Badge variant="outline">{selected.status}</Badge><Badge variant="outline">TLP:{selected.tlp}</Badge></span>}>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => navigateView(`${kindView(selected.kind)}?object=${encodeURIComponent(selected.id)}`)}>Open record</Button>
                  {selected.id !== focus && <Button size="sm" variant="outline" onClick={() => setFocus(selected.id)}><Crosshair /> Focus here</Button>}
                </div>
                <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto overscroll-contain text-[13px]">
                  {graph.edges.filter(edge => edge.sourceId === selected.id || edge.targetId === selected.id).map(edge => {
                    const other = graph.nodes.find(node => node.id === (edge.sourceId === selected.id ? edge.targetId : edge.sourceId));
                    return other && <li key={edge.id}><span className="font-mono text-xs text-muted-foreground">{edge.sourceId === selected.id ? edge.type : `← ${edge.type}`}{edge.inferredBy ? ' (inferred)' : ''}</span> <button type="button" className="underline" onClick={() => setSelected(other)}>{other.name}</button></li>;
                  })}
                </ul>
              </Panel>
            ) : <Panel title="Select a node"><p className="text-[13px] text-muted-foreground">Click a node to inspect it; double-click to focus the graph on it.</p></Panel>}
            <Panel title="Legend">
              <ul className="space-y-1 text-[13px]">
                <li className="flex items-center gap-2 text-muted-foreground"><svg width="24" height="6" aria-hidden="true"><line x1="0" y1="3" x2="24" y2="3" stroke="currentColor" strokeDasharray="5 4" /></svg>Inferred relationship</li>
                {kindsShown.map(kind => { const Icon = KIND_ICONS[kind]; return <li key={kind} className="flex items-center gap-2"><span className="inline-block size-3 rounded-full" style={{ background: KIND_COLORS[kind] }} /><Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />{TAXONOMY.kinds[kind].title}</li>; })}
              </ul>
            </Panel>
          </div>
        </div>
      )}
    </ViewShell>
  );
}
