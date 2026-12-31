import { useMemo, useState } from 'react';
import { Metric, MetricRow, Panel, Sparkline } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { BarChart, DotChart, TimeChart } from './charts';
import { bins, cycles, daily, dora, forecast, LEAST_MERGES, percentile, throughput, valueStream, WALKS } from './flow';
import { span } from './plan';
import { expected } from './schedule';
import { estimate } from './structure';
import { NoPackages, Segments, SweFrame } from './SweFrame';
import { SweGovernanceRtmView } from './SweGovernanceRtmView';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { STAGE_NAMES, STAGES, sweApi } from './sweApi';

const date = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const DAY = 86_400_000;

function Flow({ swe }: { swe: Swe }) {
  const [now] = useState(() => Date.now());
  const found = useMemo(() => {
    const work = swe.leaves.filter((one) => !one.milestone), { transitions } = swe.board;
    const days = daily(work, transitions, (one) => expected(estimate(one)) / 60, now), cycle = cycles(work, transitions, now), remaining = work.filter((one) => one.status !== 'merged').length;
    return { days, cycle, remaining, stream: valueStream(work, transitions, now), forecast: days.length ? forecast(throughput(cycle.done, now, days[0].day), remaining) : null };
  }, [swe.leaves, swe.board, now]);
  if (!swe.leaves.length) return <NoPackages />;
  const { days, cycle, stream, remaining } = found, hours = cycle.done.map((one) => one.hours), p85 = percentile(hours, 85), x = days.map((one) => one.day);
  const ending = found.forecast, bars = ending ? bins(ending.histogram) : [];
  return <>
    <Panel title="Burnup" description="Two lines, so more scope and slower work do not look the same.">
      <TimeChart label="Scope and done in expected hours" x={x} unit="hours" formatX={date} formatY={(value) => `${Math.round(value)} h`} series={[{ name: 'Scope', values: days.map((one) => one.scope), strength: 0.5, dashed: true }, { name: 'Done', values: days.map((one) => one.done), strength: 1 }]} /></Panel>
    <Panel title="Forecast">
      {!remaining ? <NoSource>Everything is merged.</NoSource> : !ending ? <NoSource>A forecast needs at least {LEAST_MERGES} merged packages. There are {cycle.done.length}.</NoSource> : <>
        <MetricRow>{([['50% sure', ending.p50], ['85% sure', ending.p85], ['95% sure', ending.p95]] as const).map(([name, days_]) => <Metric key={name} label={name} value={days_ >= 730 ? 'Over 2 years' : date(now + days_ * DAY)} detail={`${days_} days`} />)}</MetricRow>
        <BarChart label="Days until everything is merged" unit="Share of runs" bars={bars.map((bar) => ({ name: bar.name, value: bar.walks / WALKS }))} formatY={(value) => `${(value * 100).toFixed(value > 0 && value < 0.1 ? 1 : 0)}%`} marks={[{ index: bars.findIndex((bar) => bar.to >= ending.p85), name: '85%' }]} />
        <p className="text-xs text-muted-foreground">{WALKS.toLocaleString()} random runs. Each day to come is like one of the last {ending.window} days, in which {ending.merges} packages were merged.</p></>}</Panel>
    <Panel title="Packages in each stage" description="A band that widens is where work piles up.">
      <TimeChart stacked label="Packages in each stage" x={x} unit="packages" formatX={date} series={[...STAGES].reverse().map((stage, index) => ({ name: STAGE_NAMES[stage], values: days.map((one) => one.stages[stage]), strength: 1 - index * 0.16 }))} /></Panel>
    <Panel title="Cycle time" description="From the first start of work to the merge.">
      {!cycle.done.length ? <NoSource>No package has been started and merged yet.</NoSource> : <DotChart label="Cycle time of merged packages" formatX={date} formatY={span} dots={cycle.done.map((one) => ({ id: one.item.package_id, x: one.at, y: one.hours, name: one.item.title, strong: p85 !== null && one.hours > p85 }))} lines={([50, 85, 95] as const).map((p) => ({ name: `${p}%`, y: percentile(hours, p)! }))} />}
      {cycle.aging.length > 0 && <><h4 className="mt-3 text-xs font-medium">In work now</h4><ul className="mt-1 space-y-1 text-xs">{cycle.aging.slice(0, 8).map((one) => <li key={one.item.package_id} className="flex justify-between gap-2"><span className="truncate">{one.item.title}</span><span className={p85 !== null && one.hours > p85 ? 'text-destructive' : 'text-muted-foreground'}>{span(one.hours)}{p85 !== null && one.hours > p85 ? ', longer than 85% of the others' : ''}</span></li>)}</ul></>}</Panel>
    <Panel title="Value stream" description="Mean time of a merged package in each stage.">
      {!stream ? <NoSource>No package has been merged yet.</NoSource> : <><p className="mb-2 text-sm">Somebody works on a package for <strong>{Math.round(stream.efficiency * 100)}%</strong> of its time. The rest is waiting.</p>
        <ul className="space-y-1.5 text-xs">{stream.stages.map((one) => { const most = Math.max(...stream.stages.map((each) => each.hours), 0.001); return <li key={one.stage} className="flex items-center gap-2"><span className="w-40 shrink-0">{STAGE_NAMES[one.stage]} <span className="text-muted-foreground">({one.active ? 'work' : 'wait'})</span></span><span className="h-3 min-w-0 flex-1"><span className={`block h-3 rounded-r ${one.active ? 'bg-primary' : 'bg-muted-foreground/40'}`} style={{ width: `${(one.hours / most) * 100}%` }} /></span><span className="w-20 text-right tabular-nums">{span(one.hours)}</span></li>; })}</ul></>}</Panel>
  </>;
}

function Dora({ swe }: { swe: Swe }) {
  const [now] = useState(() => Date.now());
  const delivery = useSource(() => sweApi.delivery(swe.scope), `${swe.scope.enclave} ${swe.scope.repo}`);
  const found = useMemo(() => delivery.value && dora(delivery.value, now), [delivery.value, now]);
  return <Panel title="Delivery of the repository" description="DORA measures of the last 12 weeks, from the pull requests on GitHub.">
    {delivery.error ? <NoSource>{delivery.error}</NoSource> : !found ? <NoSource>Asking GitHub…</NoSource> : !found.merges ? <NoSource>Nothing was merged in the last 12 weeks.</NoSource> : <>
      <ul className="divide-y divide-border text-xs">{([
        ['Merges in a week', 'mean', found.perWeek.toFixed(1), found.weeks.map((one) => one.merges)],
        ['Lead time', 'median, from opening to merge', span(found.leadHours!), found.weeks.map((one) => one.leadHours ?? 0)],
        ['Changes that failed', `${found.reverts} reverted`, found.failureRate === null ? '—' : `${(found.failureRate * 100).toFixed(1)}%`, null],
        ['Time to restore', 'median, until the revert', found.restoreHours === null ? '—' : span(found.restoreHours), null],
      ] as [string, string, string, number[] | null][]).map(([name, detail, value, trend]) => <li key={name} className="flex items-center gap-3 py-2"><span className="min-w-0 flex-1">{name}<span className="block text-muted-foreground">{detail}</span></span>{trend && <Sparkline values={trend} label={`${name}, 12 weeks`} />}<strong className="w-16 text-right text-sm tabular-nums">{value}</strong></li>)}</ul>
      <p className="mt-2 text-xs text-muted-foreground">A failure is a merge that a later pull request reverted. A fix without a revert is not counted.{!delivery.value!.complete && ' Only the 300 pull requests that changed last were read.'}</p></>}
  </Panel>;
}

export function SweFlowDoraView() {
  const [lens, setLens] = useState<'flow' | 'governance'>('flow');
  const lenses = (
    <Segments
      label="Insights view"
      value={lens}
      onChange={setLens}
      options={[
        ['flow', 'Flow & DORA'],
        ['governance', 'Governance & RTM'],
      ]}
    />
  );
  if (lens === 'governance') {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center border-b border-border px-4 py-1.5">{lenses}</div>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <SweGovernanceRtmView />
        </div>
      </div>
    );
  }
  return <SweFrame title="Flow, forecast and DORA" lenses={lenses} inspector={(swe) => <Dora swe={swe} />}>{(swe) => <Flow swe={swe} />}</SweFrame>;
}
