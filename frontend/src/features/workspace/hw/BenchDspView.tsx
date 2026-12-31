import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { Alert, AlertDescription, cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { HobbyKitView } from '../HobbyKitView';
import type { WorkspaceViewProps } from '../plugins/types';
import { TimeChart } from '../swe/charts';
import { Segments } from '../swe/SweFrame';
import { Choice, ConfirmDelete, EmptyPanel, Metric, MetricRow, Panel } from '../viewkit';
import { FIGURES, leaderboard, regressions, type Bench, type FigureKey } from './bench';
import { day, figure } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import type { Evidence } from './hwApi';
import { Digest } from './ui';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [['bench', 'Benchmarks'], ['workbench', 'Workbench']] as const;
const of = (key: FigureKey) => FIGURES.find((one) => one.key === key)!;
const shown = (key: FigureKey, value: number) => `${figure(value)}${of(key).unit ? ` ${of(key).unit}` : ''}`;
const benchesOf = (hw: Hw) => hw.board.evidence.filter((one) => one.kind === 'dsp' || one.kind === 'audio') as Evidence<Bench>[];

function Trend({ runs, name }: { runs: Evidence<Bench>[]; name: string }) {
  const usable = FIGURES.filter(({ key }) => runs.filter((one) => typeof one.summary[key] === 'number').length > 1);
  const [key, setKey] = useState<FigureKey>('cycles_per_sample'), used = usable.find((one) => one.key === key) ?? usable[0];
  if (!used) return <Panel title={name}><p className="text-xs text-muted-foreground">A trend needs two runs with the same figure.</p></Panel>;
  const points = runs.filter((one) => typeof one.summary[used.key] === 'number'), decibel = used.unit === 'dB';
  const values = points.map((one) => one.summary[used.key] as number), low = decibel ? Math.min(...values, 0) : 0;
  return <Panel title={name} actions={<Choice layout="stacked" label="Figure" value={used.key} onChange={(next) => setKey(next as FigureKey)} options={usable.map((one) => ({ value: one.key, label: one.name }))} />}>
    <TimeChart label={`${used.name} of ${name} over its runs`} unit={used.unit || 'cycles'} x={points.map((_, index) => index)} formatX={(index) => (points[index] ? `${day(points[index].created_at)}${points[index].summary.commit ? ` ${points[index].summary.commit!.slice(0, 7)}` : ''}` : '')} formatY={(value) => figure(value + low)} series={[{ name: used.name, values: values.map((one) => one - low), strength: 1 }]} /></Panel>;
}

function Benchmarks({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  const all = benchesOf(hw), ranks = leaderboard(all), worse = regressions(all);
  if (!all.length) return <EmptyPanel size="page" title="No benchmarks" description="Import what a benchmark on the target prints as JSON: kernel, board, commit, cycles_per_sample, buffer_cpu_pct, latency_us and jitter_us. A WAV recording of a test tone gives THD+N and SNR." />;
  const best = (key: FigureKey) => { const values = ranks.flatMap((one) => (one.best[key] === undefined ? [] : [{ value: one.best[key]!, name: one.kernel }])); return values.sort((a, b) => (of(key).best === 'low' ? a.value - b.value : b.value - a.value))[0]; };
  /** For load and jitter, the worst of the newest results is what matters. */
  const worst = (key: FigureKey) => ranks.flatMap((one) => (one.newest[key] === undefined ? [] : [{ value: one.newest[key]!, name: one.kernel }])).sort((a, b) => b.value - a.value)[0];
  const tile = (label: string, key: FigureKey, found?: { value: number; name: string }) => <Metric label={label} value={found ? shown(key, found.value) : '—'} detail={found?.name} />;
  const current = ranks.find((one) => `${one.kernel} ${one.board}` === selected) ?? ranks[0];
  return <>
    {worse.length > 0 && <Alert variant="destructive"><TrendingUp className="size-4" aria-hidden="true" /><AlertDescription><ul>{worse.map((one) => <li key={`${one.kernel} ${one.board} ${one.key}`}>{one.kernel}{one.board && ` on ${one.board}`}: {of(one.key).name} went from {shown(one.key, one.before)} to {shown(one.key, one.now)} ({of(one.key).unit === 'dB' ? `${figure(one.worse)} dB worse` : `+${Math.round(one.worse * 100)} %`})</li>)}</ul></AlertDescription></Alert>}
    <MetricRow className="xl:grid-cols-3">{tile('Best cycles', 'cycles_per_sample', best('cycles_per_sample'))}{tile('Buffer CPU', 'buffer_cpu_pct', worst('buffer_cpu_pct'))}{tile('Best THD+N', 'thdn_db', best('thdn_db'))}{tile('Best SNR', 'snr_db', best('snr_db'))}{tile('Worst jitter', 'jitter_us', worst('jitter_us'))}{tile('Worst latency', 'latency_us', worst('latency_us'))}</MetricRow>
    <Panel title="Leaderboard" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow><TableHead>Kernel</TableHead><TableHead>Board</TableHead>{FIGURES.map((one) => <TableHead key={one.key}>{one.name}</TableHead>)}<TableHead>Runs</TableHead></TableRow></TableHeader>
      <TableBody>{ranks.map((one) => <TableRow key={`${one.kernel} ${one.board}`} className={cn(one === current && 'bg-primary/10')}><TableCell><button type="button" className="font-medium hover:underline" onClick={() => pick(`${one.kernel} ${one.board}`)}>{one.kernel}</button></TableCell><TableCell>{one.board || '—'}</TableCell>
        {FIGURES.map(({ key }) => <TableCell key={key} className="tabular-nums">{one.best[key] === undefined ? '—' : shown(key, one.best[key]!)}</TableCell>)}<TableCell className="tabular-nums">{one.runs.length}</TableCell></TableRow>)}</TableBody></Table></Panel>
    <Trend key={`${current.kernel} ${current.board}`} runs={current.runs} name={`${current.kernel}${current.board ? ` on ${current.board}` : ''}`} />
  </>;
}

export function BenchDspView(props: WorkspaceViewProps) {
  const [lens, setLens] = useLens(LENSES);
  const [selected, pick] = useState<string | null>(null);
  return (
    <HwFrame title="DSP and signal benchmarks" lenses={<Segments label="DSP" value={lens} onChange={setLens} options={LENSES} />} full={lens === 'workbench' ? <HobbyKitView kitId="hobby-audio-dsp" navigateView={props.navigateView} /> : undefined}
      actions={(hw) => <UploadButton hw={hw} kind={(file) => (/\.wav$/i.test(file.name) ? 'audio' : 'dsp')} label="Import result" accept=".json,.wav" />}
      inspector={(hw) => { const all = benchesOf(hw); return all.length > 0 && <Panel title="Results" bodyClassName="p-0"><ul className="divide-y divide-border">{all.map((one) => <li key={one.evidence_id} className="flex items-start gap-2 px-3 py-2"><div className="min-w-0 flex-1"><p className="truncate text-sm">{one.summary.kernel || one.name}</p>
        <p className="text-xs tabular-nums text-muted-foreground">{FIGURES.filter(({ key }) => typeof one.summary[key] === 'number').map(({ key, name }) => `${name} ${shown(key, one.summary[key]!)}`).join(' · ')}</p><p className="text-xxs text-muted-foreground">{day(one.created_at)}</p><Digest sha256={one.sha256} /></div><ConfirmDelete itemName={one.summary.kernel || one.name} itemLabel="result" onDelete={() => void hw.remove('evidence', one.evidence_id)} /></li>)}</ul></Panel>; }}>
      {(hw) => <Benchmarks hw={hw} selected={selected} pick={pick} />}
    </HwFrame>
  );
}
