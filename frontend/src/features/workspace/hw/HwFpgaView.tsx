import { useState } from 'react';
import { TrendingDown } from 'lucide-react';
import { Alert, AlertDescription, cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { FpgaBuildsView } from '../ElectronicsProViews';
import type { WorkspaceViewProps } from '../plugins/types';
import { TimeChart } from '../swe/charts';
import { Segments } from '../swe/SweFrame';
import { Choice, ConfirmDelete, EmptyPanel, Metric, MetricRow, Panel } from '../viewkit';
import { day, figure } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import { HwRtlView } from './HwRtlView';
import type { Evidence } from './hwApi';
import { newest, slower, type Timing } from './system';
import { Digest, Verdict } from './ui';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [
  ['timing', 'Timing'],
  ['builds', 'Builds'],
  ['physics', 'Supply & heat'],
  ['tapeout', 'Layout'],
  ['rtl', 'RTL & Formal'],
] as const;
const RESOURCES: Record<string, string> = { lut: 'LUT', ff: 'Flip-flops', bram: 'Block RAM', dsp: 'DSP', io: 'Pins' };
const of = <S,>(hw: Hw, kind: Evidence['kind']) => hw.board.evidence.filter((one) => one.kind === kind) as unknown as Evidence<S>[];
const ofRevision = <S,>(hw: Hw, kind: Evidence['kind']) => newest(of<S>(hw, kind).filter((one) => one.revision === hw.revision));

function Source({ hw, item }: { hw: Hw; item: Evidence<unknown> }) {
  return <span className="flex items-center gap-2 text-xs text-muted-foreground">{item.tool}, {day(item.created_at)} <Digest sha256={item.sha256} /><ConfirmDelete itemName={item.name} itemLabel="report" onDelete={() => void hw.remove('evidence', item.evidence_id)} /></span>;
}

function TimingReport({ hw }: { hw: Hw }) {
  const all = of<Timing>(hw, 'timing'), reports = ofRevision<Timing>(hw, 'timing'), [chosen, choose] = useState<string>(), item = reports.find((one) => one.evidence_id === chosen) ?? reports[0];
  if (!item) return <EmptyPanel size="page" title={`No timing report for rev ${hw.revision}`} description="Import report.json of nextpnr, or the timing and utilisation reports of Vivado or OpenSTA." />;
  const { clocks, paths, utilization, wns_ns: wns, tns_ns: tns, whs_ns: whs } = item.summary, worse = slower(all, item), history = all.filter((one) => one.name === item.name).sort((a, b) => a.created_at.localeCompare(b.created_at)), clock = clocks[0]?.name;
  const points = history.flatMap((one) => { const found = one.summary.clocks.find((each) => each.name === clock); return found ? [{ at: one.created_at, revision: one.revision, value: found.achieved_mhz }] : []; });
  const slack = (value?: number) => (value === undefined ? '—' : `${figure(value)} ns`), tone = (value?: number) => (value === undefined ? 'default' as const : value < 0 ? 'danger' as const : 'success' as const);
  return <>
    {worse.length > 0 && <Alert variant="destructive"><TrendingDown className="size-4" aria-hidden="true" /><AlertDescription>{worse.map((one) => `${one.clock} fell from ${figure(one.before)} to ${figure(one.now)} MHz (−${Math.round((1 - one.now / one.before) * 100)} %)`).join('. ')}</AlertDescription></Alert>}
    <MetricRow className="xl:grid-cols-4"><Metric label="Setup slack" value={slack(wns)} tone={tone(wns)} detail="Worst path" /><Metric label="All setup" value={slack(tns)} tone={tone(tns)} detail="Total negative slack" /><Metric label="Hold slack" value={slack(whs)} tone={tone(whs)} detail="Worst path" /><Metric label="Clock" value={clocks[0] ? `${figure(clocks[0].achieved_mhz)} MHz` : '—'} tone={clocks[0]?.constraint_mhz ? clocks[0].achieved_mhz >= clocks[0].constraint_mhz ? 'success' : 'danger' : 'default'} detail={clocks[0]?.constraint_mhz ? `${figure(clocks[0].constraint_mhz)} MHz wanted` : clock} /></MetricRow>
    <Panel title={item.name} actions={reports.length > 1 ? <Choice layout="stacked" label="Report" value={item.evidence_id} onChange={choose} options={reports.map((one) => ({ value: one.evidence_id, label: one.name }))} /> : undefined} bodyClassName="overflow-x-auto p-0"><div className="px-3 pt-2"><Source hw={hw} item={item} /></div>
      {paths.length ? <Table><TableHeader><TableRow>{['#', 'From', 'To', 'Delay', 'Slack', 'Steps'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{paths.slice(0, 5).map((one, index) => <TableRow key={index}><TableCell>{index + 1}</TableCell><TableCell className="max-w-60 break-all font-mono text-xxs">{one.from}</TableCell><TableCell className="max-w-60 break-all font-mono text-xxs">{one.to}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{one.delay_ns === undefined ? '—' : `${figure(one.delay_ns)} ns`}</TableCell><TableCell className={cn('whitespace-nowrap tabular-nums', (one.slack_ns ?? 0) < 0 && 'font-medium text-destructive')}>{one.slack_ns === undefined ? '—' : `${figure(one.slack_ns)} ns`}</TableCell><TableCell className="tabular-nums">{one.levels ?? '—'}</TableCell></TableRow>)}</TableBody></Table> : <p className="px-3 py-3 text-xs text-muted-foreground">The report names no path.</p>}</Panel>
    {Object.keys(utilization).length > 0 && <Panel title="Resources"><ul className="space-y-2 text-xs">{Object.entries(utilization).map(([name, { used, available }]) => { const share = used / available; return <li key={name} className="flex items-center gap-3"><span className="w-20">{RESOURCES[name] ?? name}</span><span className="h-3 flex-1 overflow-hidden rounded-sm bg-muted" aria-hidden="true"><span className="block h-full rounded-sm bg-primary" style={{ width: `${Math.min(100, share * 100)}%` }} /></span><span className="w-44 text-right tabular-nums">{used.toLocaleString()} of {available.toLocaleString()} ({Math.round(share * 100)} %)</span><span className="w-14">{share > 0.85 && <Verdict state="warn" text="Tight" />}</span></li>; })}</ul></Panel>}
    {points.length > 1 && <Panel title={`${clock} over the builds`}><TimeChart label={`Clock ${clock} over the builds`} unit="MHz" x={points.map((_, index) => index)} formatX={(index) => (points[index] ? `${day(points[index].at)}, rev ${points[index].revision}` : '')} formatY={figure} series={[{ name: 'Reached', values: points.map((one) => one.value), strength: 1 }]} /></Panel>}
  </>;
}

interface Physics { worst_corner?: string; worst_droop_mv?: number; peak_junction_c?: number; derated_vdd_v?: number; missing?: string[]; droop_margin_ok?: boolean; thermal_margin_ok?: boolean }
function Heat({ hw }: { hw: Hw }) {
  const reports = ofRevision<Physics>(hw, 'physics');
  if (!reports.length) return <EmptyPanel size="page" title={`No physics report for rev ${hw.revision}`} description="Import the witness that Chora writes. It has the droop of the supply and the temperature of the junction in the worst corner." />;
  return <>{reports.map((one) => <Panel key={one.evidence_id} title={one.name} actions={<Verdict state={one.result} />}><div className="mb-3"><Source hw={hw} item={one} /></div>{one.summary.missing ? <p className="text-xs text-warning">Chora needs more to calculate this: {one.summary.missing.join(', ')}</p>
    : <MetricRow className="xl:grid-cols-4"><Metric label="Droop" value={`${figure(one.summary.worst_droop_mv!)} mV`} tone={one.summary.droop_margin_ok === false ? 'danger' : 'default'} /><Metric label="Junction" value={`${figure(one.summary.peak_junction_c!)} °C`} tone={one.summary.thermal_margin_ok === false ? 'danger' : 'default'} /><Metric label="Supply left" value={one.summary.derated_vdd_v === undefined ? '—' : `${figure(one.summary.derated_vdd_v)} V`} /><Metric label="Worst corner" value={one.summary.worst_corner ?? '—'} /></MetricRow>}</Panel>)}</>;
}

interface Layout { drc: number | null; lvs: number | null; antenna: number | null; area_um2: number | null; power_w: number | null; utilization: number | null; wns_ns: number | null; whs_ns: number | null }
function Review({ hw }: { hw: Hw }) {
  const reports = ofRevision<Layout>(hw, 'physical');
  if (!reports.length) return <EmptyPanel size="page" title={`No layout report for rev ${hw.revision}`} description="Import metrics.json of LibreLane or OpenROAD, or the flow result of Morphe." />;
  const check = (value: number | null, name: string) => <li key={name}><Verdict state={value === null ? 'warn' : value === 0 ? 'pass' : 'fail'} text={value === null ? `${name}: not in the report` : `${name}: ${value}`} /></li>;
  return <>{reports.map((one) => { const s = one.summary; return <Panel key={one.evidence_id} title={one.name} actions={<Verdict state={one.result} text={one.result === 'pass' ? 'Clean' : one.result === 'warn' ? 'Incomplete' : 'Not clean'} />}><div className="mb-3"><Source hw={hw} item={one} /></div>
    <ul className="mb-3 flex flex-wrap gap-x-6 gap-y-1">{check(s.drc, 'DRC errors')}{check(s.lvs, 'LVS errors')}{check(s.antenna, 'Antenna errors')}</ul><MetricRow className="xl:grid-cols-4"><Metric label="Setup slack" value={s.wns_ns === null ? '—' : `${figure(s.wns_ns)} ns`} tone={s.wns_ns !== null && s.wns_ns < 0 ? 'danger' : 'default'} /><Metric label="Hold slack" value={s.whs_ns === null ? '—' : `${figure(s.whs_ns)} ns`} tone={s.whs_ns !== null && s.whs_ns < 0 ? 'danger' : 'default'} />
      <Metric label="Power" value={s.power_w === null ? '—' : `${figure(s.power_w * 1000)} mW`} /><Metric label="Area" value={s.area_um2 === null ? '—' : `${figure(s.area_um2)} µm²`} /></MetricRow></Panel>; })}</>;
}

export function HwFpgaView(props?: Partial<WorkspaceViewProps>) {
  const [lens, setLens] = useLens(LENSES);
  const full =
    lens === 'builds' ? (
      <FpgaBuildsView />
    ) : lens === 'rtl' ? (
      <HwRtlView {...(props as WorkspaceViewProps)} />
    ) : undefined;
  return (
    <HwFrame title="FPGA, timing and physics" lenses={<Segments label="FPGA" value={lens} onChange={setLens} options={LENSES} />} full={full}
      actions={(hw) => (lens === 'physics' ? <UploadButton hw={hw} kind="physics" label="Import witness" accept=".json" /> : lens === 'tapeout' ? <UploadButton hw={hw} kind="physical" label="Import metrics" accept=".json" /> : <UploadButton hw={hw} kind="timing" label="Import report" accept=".json,.rpt,.txt,.log" />)}>
      {(hw) => (lens === 'physics' ? <Heat hw={hw} /> : lens === 'tapeout' ? <Review hw={hw} /> : <TimingReport hw={hw} />)}
    </HwFrame>
  );
}
