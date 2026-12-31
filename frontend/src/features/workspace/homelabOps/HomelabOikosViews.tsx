import { useState, type ReactNode } from 'react';
import { Archive, Boxes, Lock, Network, Play, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { HomelabAssetsView } from '@/packs/homelab/HomelabViews';
import { Alert, AlertDescription, Badge, Button, cn, Progress, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';
import { useHomelabStore } from '../useHomelabStore';
import { Fact, FactGrid, Panel, Sparkline } from '../viewkit';
import { NoSource, WorkbenchView } from '../workbench/Workbench';
import { ago, bytes, useHomelab, type DrillReceipt, type Homelab, type HomelabStatus, type Pressure } from './homelabStatus';

const UNREAD = 'The server could not read this.';

/** Toolbar, errors and age are the same on all four tabs. */
function Tab({ title, homelab, action, children, inspector }: { title: string; homelab: Homelab; action?: ReactNode; children: (status: HomelabStatus) => ReactNode; inspector?: (status: HomelabStatus) => ReactNode }) {
  const { status, error, stale, refresh } = homelab;
  return (
    <WorkbenchView
      title={title}
      toolbar={<>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{status ? `${status.host} · read ${ago(status.collected_at)}` : 'Server'}</span>
        {action}
        <Button type="button" size="sm" variant="ghost" onClick={() => void refresh()}><RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />Refresh</Button>
      </>}
      notice={<>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {stale && <Alert><AlertDescription>These values are old: the server has written nothing since {ago(status!.collected_at)}.</AlertDescription></Alert>}
      </>}
      inspector={status && inspector?.(status)}
    >
      {status ? children(status) : !error && <NoSource>Loading…</NoSource>}
    </WorkbenchView>
  );
}

function PressureBar({ label, pressure }: { label: string; pressure?: Pressure }) {
  if (!pressure) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-28 shrink-0 text-muted-foreground">{label}</span>
      <Progress value={Math.min(100, pressure.avg60)} aria-label={`${label}: ${pressure.avg60}% of the last minute`} className="h-1.5 flex-1" />
      <span className="w-14 text-right tabular-nums">{pressure.avg60.toFixed(1)}%</span>
    </div>
  );
}

export function HomelabSlicesView() {
  const homelab = useHomelab();
  return (
    <Tab title="Oikos slices and locks" homelab={homelab} inspector={({ heavy_solver: lock }) => (
      <Panel title="Lock for heavy solvers" icon={Lock}>
        {lock ? <FactGrid>
          <Fact label="Held now by" value={lock.holder ?? 'Nobody'} />
          <Fact label="Waiting now" value={String(lock.waiting)} />
          <Fact label="Held, last 24 h" value={`${lock.held_24h} of ${lock.samples_24h} samples`} />
          <Fact label="Someone waited, last 24 h" value={`${lock.waited_24h} of ${lock.samples_24h} samples`} />
          <Fact label="Longest queue, last 24 h" value={String(lock.longest_queue_24h)} />
        </FactGrid> : <NoSource>{UNREAD}</NoSource>}
        <p className="mt-3 text-xs text-muted-foreground">Looked at once a minute, so a short hold can be missed.</p>
      </Panel>
    )}>
      {({ slices }) => !slices ? <NoSource>{UNREAD}</NoSource> : slices.map((slice) => {
        const limit = slice.memory_max_bytes;
        const used = limit ? ((slice.memory_bytes ?? 0) / limit) * 100 : null;
        return (
          <Panel key={slice.name} title={slice.name} actions={slice.present
            ? <Badge variant={slice.oom_kills ? 'destructive' : 'secondary'}>{slice.oom_kills ?? 0} killed for memory</Badge>
            : <Badge variant="outline">Not running</Badge>}>
            {!slice.present ? <p className="text-xs text-muted-foreground">Nothing runs in this slice.</p> : <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="tabular-nums">{bytes(slice.memory_bytes)}{limit ? ` of ${bytes(limit)}` : ', no limit'}</span>
                <span className="text-xs text-muted-foreground">{limit ? `${bytes(limit - (slice.memory_bytes ?? 0))} free` : ''}{slice.memory_low_bytes ? ` · ${bytes(slice.memory_low_bytes)} kept for it` : ''}</span>
              </div>
              {used !== null && <Progress value={used} aria-label={`Memory of ${slice.name}: ${used.toFixed(0)}%`} className={cn('h-2', used > 90 && '[&>div]:bg-destructive')} />}
              <PressureBar label="Waits for CPU" pressure={slice.cpu_pressure} />
              <PressureBar label="Waits for memory" pressure={slice.memory_pressure} />
            </div>}
          </Panel>
        );
      })}
    </Tab>
  );
}

const SERVICE_TONE = (state: string) => state === 'active' ? 'secondary' : state === 'not installed' ? 'outline' : 'destructive';

export function HomelabServicesView() {
  const homelab = useHomelab();
  const [lens, setLens] = useState<'cluster' | 'assets'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lens') === 'assets' ? 'assets' : 'cluster',
  );
  const switcher = (
    <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 text-xs">
      <button
        type="button"
        onClick={() => setLens('cluster')}
        className={cn('rounded px-2 py-0.5 font-medium transition-colors', lens === 'cluster' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground')}
      >
        Live host &amp; slices
      </button>
      <button
        type="button"
        onClick={() => setLens('assets')}
        className={cn('rounded px-2 py-0.5 font-medium transition-colors', lens === 'assets' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground')}
      >
        Asset inventory
      </button>
    </div>
  );
  if (lens === 'assets') {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-12 shrink-0 items-center border-b border-border px-4 py-1.5">{switcher}</div>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <HomelabAssetsView />
        </div>
      </div>
    );
  }
  return (
    <Tab title="Cluster, services and slices" homelab={homelab} action={switcher} inspector={({ heavy_solver: lock, mesh, open_ports: ports }) => <>
      {lock && (
        <Panel title="Lock for heavy solvers" icon={Lock}>
          <FactGrid>
            <Fact label="Held now by" value={lock.holder ?? 'Nobody'} />
            <Fact label="Waiting now" value={String(lock.waiting)} />
            <Fact label="Held, last 24 h" value={`${lock.held_24h} of ${lock.samples_24h} samples`} />
            <Fact label="Longest queue, last 24 h" value={String(lock.longest_queue_24h)} />
          </FactGrid>
        </Panel>
      )}
      <Panel title="Private network" icon={Network}>
        {mesh ? <FactGrid>
          <Fact label="Kind" value={mesh.kind === 'zerotier' ? 'ZeroTier' : mesh.kind} />
          <Fact label="State" value={mesh.online ? 'Online' : 'Offline'} />
          <Fact label="Devices seen" value={String(mesh.peers)} />
          <Fact label="Connected directly" value={`${mesh.direct} of ${mesh.peers}`} />
        </FactGrid> : <NoSource>{UNREAD}</NoSource>}
      </Panel>
      <Panel title="Open to the internet" icon={ShieldCheck}>
        {!ports ? <NoSource>{UNREAD}</NoSource> : <>
          <ul className="space-y-1 text-xs">
            {ports.filter((one) => one.reachable).map((one) => <li key={`${one.protocol}${one.port}`} className="flex justify-between"><span>{one.process ?? 'Unknown program'}</span><span className="tabular-nums">{one.port}/{one.protocol}</span></li>)}
          </ul>
          {!ports.some((one) => one.reachable) && <p className="text-xs">No port is reachable.</p>}
          <p className="mt-2 text-xs text-muted-foreground">{ports.filter((one) => !one.reachable).length} more listen on every address, and the firewall closes them to the internet.</p>
        </>}
      </Panel>
    </>}>
      {({ slices, services, failed_units: failed, generations, inputs }) => <>
        {failed && failed.length > 0 && <Alert variant="destructive"><AlertDescription>Failed: {failed.join(', ')}</AlertDescription></Alert>}
        {slices && slices.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {slices.map((slice) => {
              const limit = slice.memory_max_bytes;
              const used = limit ? ((slice.memory_bytes ?? 0) / limit) * 100 : null;
              return (
                <Panel key={slice.name} title={slice.name} actions={slice.present
                  ? <Badge variant={slice.oom_kills ? 'destructive' : 'secondary'}>{slice.oom_kills ?? 0} killed for memory</Badge>
                  : <Badge variant="outline">Not running</Badge>}>
                  {!slice.present ? <p className="text-xs text-muted-foreground">Nothing runs in this slice.</p> : <div className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="tabular-nums">{bytes(slice.memory_bytes)}{limit ? ` of ${bytes(limit)}` : ', no limit'}</span>
                      <span className="text-xs text-muted-foreground">{limit ? `${bytes(limit - (slice.memory_bytes ?? 0))} free` : ''}</span>
                    </div>
                    {used !== null && <Progress value={used} aria-label={`Memory of ${slice.name}: ${used.toFixed(0)}%`} className={cn('h-2', used > 90 && '[&>div]:bg-destructive')} />}
                    <PressureBar label="Waits for CPU" pressure={slice.cpu_pressure} />
                    <PressureBar label="Waits for memory" pressure={slice.memory_pressure} />
                  </div>}
                </Panel>
              );
            })}
          </div>
        )}
        <Panel title="Services" icon={Server} bodyClassName="p-0">
          {!services ? <NoSource>{UNREAD}</NoSource> : <Table>
            <TableHeader><TableRow><TableHead>Service</TableHead><TableHead>State</TableHead><TableHead className="text-right">Memory</TableHead><TableHead className="text-right">Restarts</TableHead><TableHead className="text-right">Since</TableHead></TableRow></TableHeader>
            <TableBody>{services.map((one) => <TableRow key={one.name}>
              <TableCell className="font-medium">{one.name}</TableCell><TableCell><Badge variant={SERVICE_TONE(one.state)}>{one.state}</Badge></TableCell>
              <TableCell className="text-right tabular-nums">{bytes(one.memory_bytes)}</TableCell><TableCell className="text-right tabular-nums">{one.restarts ?? '—'}</TableCell>
              <TableCell className="text-right">{one.since ? ago(one.since) : '—'}</TableCell></TableRow>)}</TableBody>
          </Table>}
        </Panel>
        <Panel title="Generations of the system" icon={Boxes} bodyClassName="p-0">
          {!generations ? <NoSource>{UNREAD}</NoSource> : <ul className="divide-y divide-border text-xs">
            {generations.map((one) => <li key={one.number} className="flex items-center gap-3 px-3 py-2">
              <span className="font-medium tabular-nums">{one.number}</span><code className="text-muted-foreground">{one.digest}</code>
              {one.current && <Badge>Running</Badge>}{one.booted && !one.current && <Badge variant="outline">Started with</Badge>}
              <span className="ml-auto text-muted-foreground">{ago(one.at)}</span></li>)}
          </ul>}
        </Panel>
        <Panel title="Pinned sources" bodyClassName="p-0">
          {!inputs ? <NoSource>{UNREAD}</NoSource> : <ul className="divide-y divide-border text-xs">
            {inputs.map((one) => <li key={one.name} className="flex items-center gap-3 px-3 py-2"><span className="font-medium">{one.name}</span>
              <span className="truncate text-muted-foreground">{one.source}</span><code className="ml-auto" title={one.revision}>{one.revision.slice(0, 7)}</code><span className="w-24 text-right text-muted-foreground">{ago(one.at)}</span></li>)}
          </ul>}
        </Panel>
      </>}
    </Tab>
  );
}

export function HomelabCustodyView() {
  const homelab = useHomelab();
  return (
    <Tab title="Custody and Tetragon" homelab={homelab} inspector={({ telemetry }) => (
      <Panel title="Telemetry without content">
        {telemetry ? <FactGrid>
          <Fact label={`Spans, last ${telemetry.days} days`} value={telemetry.spans.toLocaleString()} />
          <Fact label="With attributes that were removed" value={String(telemetry.violations)} />
        </FactGrid> : <NoSource>{UNREAD}</NoSource>}
        <p className="mt-3 text-xs text-muted-foreground">The collector removes every attribute that could hold content before it writes a span.</p>
      </Panel>
    )}>
      {({ tetragon, custody }) => <>
        <Panel title={`Tetragon policies${tetragon?.version ? ` (${tetragon.version})` : ''}`} icon={ShieldCheck} bodyClassName="p-0">
          {!tetragon ? <NoSource>{UNREAD}</NoSource> : tetragon.policies.length === 0 ? <NoSource>No policy is loaded.</NoSource> : <Table>
            <TableHeader><TableRow><TableHead>Policy</TableHead><TableHead>Watches</TableHead><TableHead>Mode</TableHead><TableHead className="text-right">Hits since start</TableHead></TableRow></TableHeader>
            <TableBody>{tetragon.policies.map((one) => <TableRow key={one.name}>
              <TableCell className="font-medium">{one.name}</TableCell><TableCell className="text-xs text-muted-foreground">{one.hooks.join(', ')}</TableCell>
              <TableCell><Badge variant={one.enabled ? 'secondary' : 'destructive'}>{!one.enabled ? 'Off' : one.enforces ? 'Blocks' : 'Only reports'}</Badge></TableCell>
              <TableCell className="text-right tabular-nums">{Object.values(one.events).reduce((sum, n) => sum + n, 0)}</TableCell></TableRow>)}</TableBody>
          </Table>}
        </Panel>
        <Panel title="Custody directories" icon={Lock} bodyClassName="p-0">
          {!custody ? <NoSource>{UNREAD}</NoSource> : <Table>
            <TableHeader><TableRow><TableHead>Enclave</TableHead><TableHead>Owner</TableHead><TableHead>Rights</TableHead><TableHead>Check</TableHead></TableRow></TableHeader>
            <TableBody>{custody.map((one) => <TableRow key={one.name}><TableCell className="font-medium">{one.name}</TableCell><TableCell>{one.owner}</TableCell><TableCell><code>{one.mode}</code></TableCell>
              <TableCell><Badge variant={one.closed && one.is_directory ? 'secondary' : 'destructive'}>{one.closed && one.is_directory ? 'Closed to others' : 'Open to others'}</Badge></TableCell></TableRow>)}</TableBody>
          </Table>}
        </Panel>
      </>}
    </Tab>
  );
}

function Receipt({ receipt }: { receipt: DrillReceipt }) {
  const databases = Object.entries(receipt.databases ?? {});
  return (
    <li className="space-y-1 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2"><Badge variant={receipt.ok ? 'secondary' : 'destructive'}>{receipt.ok ? 'Restored' : 'Failed'}</Badge>
        <span>{new Date(receipt.at).toLocaleString()}</span><span className="text-muted-foreground">{receipt.seconds} s</span></div>
      {receipt.error && <p className="text-destructive">{receipt.error}</p>}
      {databases.length > 0 && <p>{databases.map(([name, one]) => `${name}: ${one.tables} tables, ${bytes(one.bytes)}`).join(' · ')}</p>}
      {receipt.restored_to && <p className="text-muted-foreground">Up to the change of {new Date(receipt.restored_to).toLocaleString()}</p>}
      <details className="text-muted-foreground"><summary className="cursor-pointer">Receipt</summary><code className="break-all">{receipt.id} · base {receipt.base ?? '—'} · sha256 {receipt.sha256}</code></details>
    </li>
  );
}

export function HomelabBackupsView({ navigateView }: WorkspaceViewProps) {
  const homelab = useHomelab();
  const [records] = useHomelabStore();
  const [section, setSection] = useState<'backups' | 'custody'>('backups');
  const [failure, setFailure] = useState<string | null>(null);
  const drills = homelab.status?.drills;
  const busy = homelab.drilling;
  const incidents = records.runs.filter((run) => run.type === 'Incident').sort((a, b) => b.date.localeCompare(a.date));
  const start = () => { setFailure(null); homelab.askForDrill().catch((reason: unknown) => setFailure(reason instanceof Error ? reason.message : 'The drill could not be started.')); };
  return (
    <Tab title="Security, custody and backups" homelab={homelab}
      action={<>
        <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 text-xs">
          <button type="button" onClick={() => setSection('backups')} className={cn('rounded px-2 py-0.5 font-medium transition-colors', section === 'backups' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground')}>Backups &amp; drills</button>
          <button type="button" onClick={() => setSection('custody')} className={cn('rounded px-2 py-0.5 font-medium transition-colors', section === 'custody' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground')}>Custody &amp; Tetragon</button>
        </div>
        {section === 'backups' && <Button type="button" size="sm" disabled={!homelab.status || busy} onClick={start}><Play className="mr-1.5 size-3.5" aria-hidden="true" />{busy ? 'Drill is running…' : 'Run clean-room backup drill'}</Button>}
      </>}
      inspector={({ telemetry }) => section === 'custody' ? (
        <Panel title="Telemetry without content">
          {telemetry ? <FactGrid>
            <Fact label={`Spans, last ${telemetry.days} days`} value={telemetry.spans.toLocaleString()} />
            <Fact label="With attributes that were removed" value={String(telemetry.violations)} />
          </FactGrid> : <NoSource>{UNREAD}</NoSource>}
          <p className="mt-3 text-xs text-muted-foreground">The collector removes every attribute that could hold content before it writes a span.</p>
        </Panel>
      ) : (
        <Panel title="Incidents" actions={<Button type="button" size="sm" variant="ghost" onClick={() => navigateView('homelab-operations')}>Open records</Button>} bodyClassName="p-0">
          {incidents.length === 0 ? <NoSource>No incident is recorded.</NoSource> : <ul className="divide-y divide-border text-xs">
            {incidents.slice(0, 10).map((one) => <li key={one.id} className="space-y-0.5 px-3 py-2"><div className="flex justify-between gap-2"><span className="font-medium">{one.title}</span><span className="text-muted-foreground">{one.date}</span></div>{one.outcome && <p>{one.outcome}</p>}</li>)}
          </ul>}
        </Panel>
      )}>
      {({ backups, tetragon, custody }) => section === 'custody' ? <>
        <Panel title={`Tetragon policies${tetragon?.version ? ` (${tetragon.version})` : ''}`} icon={ShieldCheck} bodyClassName="p-0">
          {!tetragon ? <NoSource>{UNREAD}</NoSource> : tetragon.policies.length === 0 ? <NoSource>No policy is loaded.</NoSource> : <Table>
            <TableHeader><TableRow><TableHead>Policy</TableHead><TableHead>Watches</TableHead><TableHead>Mode</TableHead><TableHead className="text-right">Hits since start</TableHead></TableRow></TableHeader>
            <TableBody>{tetragon.policies.map((one) => <TableRow key={one.name}>
              <TableCell className="font-medium">{one.name}</TableCell><TableCell className="text-xs text-muted-foreground">{one.hooks.join(', ')}</TableCell>
              <TableCell><Badge variant={one.enabled ? 'secondary' : 'destructive'}>{!one.enabled ? 'Off' : one.enforces ? 'Blocks' : 'Only reports'}</Badge></TableCell>
              <TableCell className="text-right tabular-nums">{Object.values(one.events).reduce((sum, n) => sum + n, 0)}</TableCell></TableRow>)}</TableBody>
          </Table>}
        </Panel>
        <Panel title="Custody directories" icon={Lock} bodyClassName="p-0">
          {!custody ? <NoSource>{UNREAD}</NoSource> : <Table>
            <TableHeader><TableRow><TableHead>Enclave</TableHead><TableHead>Owner</TableHead><TableHead>Rights</TableHead><TableHead>Check</TableHead></TableRow></TableHeader>
            <TableBody>{custody.map((one) => <TableRow key={one.name}><TableCell className="font-medium">{one.name}</TableCell><TableCell>{one.owner}</TableCell><TableCell><code>{one.mode}</code></TableCell>
              <TableCell><Badge variant={one.closed && one.is_directory ? 'secondary' : 'destructive'}>{one.closed && one.is_directory ? 'Closed to others' : 'Open to others'}</Badge></TableCell></TableRow>)}</TableBody>
          </Table>}
        </Panel>
      </> : <>
        {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
        <Panel title="Restore drills" icon={Archive} bodyClassName="p-0">
          {!drills ? <NoSource>{UNREAD}</NoSource> : drills.receipts.length === 0 ? <NoSource>No drill has run yet. It restores the newest backup of PostgreSQL without network, reads every row and throws the copy away.</NoSource>
            : <ul className="divide-y divide-border">{drills.receipts.map((one) => <Receipt key={one.id} receipt={one} />)}</ul>}
        </Panel>
        <Panel title="Backups of PostgreSQL">
          {!backups ? <NoSource>{UNREAD}</NoSource> : <div className="space-y-3">
            <FactGrid>
              <Fact label="Newest change saved" value={ago(backups.newest_segment_at)} />
              <Fact label="Last fetched by another device" value={ago(backups.last_pull_at)} />
              <Fact label="Size on this server" value={bytes(backups.bytes)} />
              <Fact label="WAL segments" value={String(backups.segments)} />
            </FactGrid>
            {backups.growth.length > 1 && <Sparkline values={backups.growth.map(([, size]) => size)} label={`Size of the backups over ${backups.growth.length} days`} className="h-8" />}
            <ul className="divide-y divide-border text-xs">{backups.bases.map((one) => <li key={one.id} className="flex items-center gap-3 py-2"><span>{new Date(one.at).toLocaleString()}</span>
              <Badge variant={one.complete ? 'secondary' : 'destructive'}>{one.complete ? 'Complete' : 'Not complete'}</Badge><span className="ml-auto tabular-nums">{bytes(one.bytes)}</span></li>)}</ul>
          </div>}
        </Panel>
      </>}
    </Tab>
  );
}
