import { useEffect, useMemo, useState } from 'react';
import { AudioWaveform } from 'lucide-react';
import { Badge, cn, Input } from '@/ui';
import { TimeChart } from '../swe/charts';
import { Segments } from '../swe/SweFrame';
import { useSource } from '../swe/useSource';
import { Choice, ConfirmDelete, EmptyPanel, Fact, FactGrid, Field, Metric, MetricRow, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { day, figure, small } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import { hwApi, type Capture, type Evidence } from './hwApi';
import { compare, decode, LINES, PROTOCOLS, type Frame, type Options, type Protocol } from './signals';
import { Digest, Verdict } from './ui';
import type { Hw } from './useHw';
import { useLens } from './useLens';
import { Waveform } from './Waveform';

const LENSES = [['captures', 'Captures'], ['compare', 'Bench against simulation']] as const;
const FILES = '.csv,.txt,.tsv,.dat';

function useCapture(hw: Hw, id: string | undefined) {
  return useSource(id ? () => hwApi.evidence<Capture>(hw.choice.enclave, id) : null, `${hw.choice.enclave} ${id ?? ''}`);
}

const pages = 200;
function Decoder({ capture, onFrames, mark }: { capture: Capture; onFrames: (frames: Frame[]) => void; mark: (at: number) => void }) {
  const digital = capture.channels.flatMap((one) => (one.digital ? [one] : []));
  const guess = (wanted: Protocol) => LINES[wanted].map((line) => digital.findIndex((one) => line.match.test(one.name)));
  const start = (Object.keys(PROTOCOLS) as Protocol[]).filter((one) => one !== 'uart').find((one) => guess(one).every((index, i) => index >= 0 || LINES[one][i].optional)) ?? 'uart';
  const [protocol, setProtocol] = useState<Protocol>(start), [lines, setLines] = useState(() => guess(start)), [options, setOptions] = useState<Options>({ rate: start === 'can' ? 500_000 : 115_200, mode: 0, width: 16 });
  const frames = useMemo(() => decode(protocol, lines.map((index) => digital[index]), options, capture.length_s), [protocol, lines, options, capture]); // eslint-disable-line react-hooks/exhaustive-deps -- the digital channels come from the capture
  useEffect(() => onFrames(frames), [frames, onFrames]);
  const choose = (next: { protocol?: Protocol; lines?: number[]; options?: Options }) => {
    if (next.protocol) { setProtocol(next.protocol); setLines(guess(next.protocol)); }
    if (next.lines) setLines(next.lines);
    if (next.options) setOptions(next.options);
  };
  if (!digital.length) return null;
  const wrong = frames.filter((one) => one.error).length;
  return (
    <Panel title="Decode a bus">
      <div className="space-y-2">
        <Choice layout="stacked" label="Protocol" value={protocol} onChange={(value) => choose({ protocol: value as Protocol })} options={Object.entries(PROTOCOLS).map(([value, label]) => ({ value, label }))} />
        <div className="grid grid-cols-2 gap-2">{LINES[protocol].map((line, index) => <Choice key={line.name} layout="stacked" label={line.name} value={lines[index] >= 0 ? String(lines[index]) : undefined} placeholder={line.optional ? 'None' : 'Channel'} onChange={(value) => choose({ lines: lines.map((one, i) => (i === index ? Number(value) : one)) })} options={digital.map((one, i) => ({ value: String(i), label: one.name }))} />)}
          {(protocol === 'uart' || protocol === 'can') && <Field layout="stacked" label="Bits per second"><Input type="number" min={1} value={options.rate} onChange={(event) => choose({ options: { ...options, rate: Math.max(1, Number(event.target.value)) } })} /></Field>}
          {protocol === 'spi' && <Choice layout="stacked" label="Mode" value={String(options.mode)} onChange={(value) => choose({ options: { ...options, mode: Number(value) } })} options={['0', '1', '2', '3']} />}
          {protocol === 'i2s' && <Choice layout="stacked" label="Bits of a sample" value={String(options.width)} onChange={(value) => choose({ options: { ...options, width: Number(value) } })} options={['16', '20', '24', '32']} />}</div>
        <p className="text-xs text-muted-foreground">{frames.length ? `${frames.length} frame${frames.length === 1 ? '' : 's'}, ${wrong} with an error` : 'Nothing decoded with these settings.'}</p>
      </div>
      {frames.length > 0 && <ol className="mt-2 max-h-80 divide-y divide-border overflow-y-auto border-t border-border text-xs">{frames.slice(0, pages).map((one, index) => <li key={index}><button type="button" onClick={() => mark(one.at)} className="flex w-full gap-2 py-1 text-left tabular-nums hover:bg-muted/40"><span className="w-20 shrink-0 text-muted-foreground">{small(one.at, 's')}</span><span className={cn('min-w-0 flex-1 break-words font-mono', one.error && 'text-destructive')}>{one.text}{one.error && `: ${one.error}`}</span></button></li>)}
        {frames.length > pages && <li className="py-1 text-muted-foreground">and {frames.length - pages} more</li>}</ol>}
    </Panel>
  );
}

function CaptureCanvas({ hw, item, frames, marked }: { hw: Hw; item: Evidence; frames: Frame[]; marked: number | null }) {
  const { value, error } = useCapture(hw, item.evidence_id);
  if (!value) return <NoSource>{error ?? 'Loading…'}</NoSource>;
  const analog = value.summary.channels.flatMap((one) => (one.digital ? [] : [one])), cut = value.summary.channels.some((one) => one.digital && one.cut);
  return <>
    <Panel title={item.name} actions={<Badge variant="outline">{item.kind === 'simulation' ? 'Simulation' : 'Bench'}</Badge>}><Waveform key={item.evidence_id} capture={value.summary} frames={frames} marked={marked} />{cut && <p className="mt-2 text-xs text-warning">A channel changes too often. Only its first 20,000 edges were kept.</p>}</Panel>
    {analog.length > 0 && <Panel title="Measurements"><div className="grid gap-4 sm:grid-cols-2">{analog.map((one) => <div key={one.name}><h4 className="mb-1 text-xs font-medium">{one.name}</h4><FactGrid><Fact label="Mean" value={figure(one.mean)} /><Fact label="RMS" value={figure(one.rms)} /><Fact label="Lowest" value={figure(one.min)} /><Fact label="Highest" value={figure(one.max)} /><Fact label="Peak to peak" value={figure(one.ripple)} /></FactGrid></div>)}</div></Panel>}
  </>;
}

function Side({ hw, kind, value, channel, onValue, onChannel, label }: { hw: Hw; kind: 'capture' | 'simulation'; value?: string; channel: number; onValue: (id: string) => void; onChannel: (index: number) => void; label: string }) {
  const loaded = useCapture(hw, value).value;
  return <div className="space-y-2"><Choice layout="stacked" label={label} value={value} placeholder="Recording" onChange={onValue} options={hw.board.evidence.filter((one) => one.kind === kind).map((one) => ({ value: one.evidence_id, label: `${one.name}, rev ${one.revision}` }))} />
    {loaded && <Choice layout="stacked" label="Channel" value={String(Math.min(channel, loaded.summary.channels.length - 1))} onChange={(next) => onChannel(Number(next))} options={loaded.summary.channels.map((one, index) => ({ value: String(index), label: one.name }))} />}</div>;
}

function Compare({ hw }: { hw: Hw }) {
  const [a, setA] = useState<string>(), [b, setB] = useState<string>(), [channelA, setChannelA] = useState(0), [channelB, setChannelB] = useState(0), [limit, setLimit] = useState(5);
  const bench = useCapture(hw, a).value?.summary, simulated = useCapture(hw, b).value?.summary;
  const found = useMemo(() => {
    const one = bench?.channels[Math.min(channelA, bench.channels.length - 1)], two = simulated?.channels[Math.min(channelB, simulated.channels.length - 1)];
    return one && two ? compare({ channel: one, length: bench!.length_s }, { channel: two, length: simulated!.length_s }) : null;
  }, [bench, simulated, channelA, channelB]);
  const percent = (value: number) => `${figure(value * 100)} %`;
  return <>
    <Panel title="Recordings"><div className="grid gap-3 sm:grid-cols-3"><Side hw={hw} kind="capture" label="From the bench" value={a} onValue={setA} channel={channelA} onChannel={setChannelA} /><Side hw={hw} kind="simulation" label="From the simulation" value={b} onValue={setB} channel={channelB} onChannel={setChannelB} />
      <Field layout="stacked" label="RMS limit in %" hint="Of the range of the simulated signal."><Input type="number" min={0} step="any" value={limit} onChange={(event) => setLimit(Math.max(0, Number(event.target.value)))} /></Field></div></Panel>
    {found ? <>
      <MetricRow className="xl:grid-cols-3"><Metric label="RMS deviation" value={percent(found.rms)} tone={found.rms * 100 <= limit ? 'success' : 'danger'} detail={found.rms * 100 <= limit ? 'Within the limit' : 'Over the limit'} /><Metric label="Largest deviation" value={percent(found.worst)} detail={`at ${small(found.worstAt, 's')}`} /><Metric label="Bench is later by" value={small(found.shift, 's')} detail="Shifted for the best fit" /></MetricRow>
      {/* A chart from zero cannot show values below it, so both are drawn above the lowest one. */}
      <Panel title="Bench and simulation"><div className="max-w-3xl"><Overlay x={found.x} bench={found.bench} simulated={found.simulated} /></div></Panel>
    </> : <EmptyPanel size="page" title="Choose two recordings" description="Laplace, ngspice and other simulators export their signals as CSV. Import one as a simulation, and a recording of the same signal from the bench." />}
  </>;
}

function Overlay({ x, bench, simulated }: { x: number[]; bench: number[]; simulated: number[] }) {
  const low = Math.min(0, ...bench, ...simulated);
  return <TimeChart label="Bench and simulated signal over time" unit="value" x={x} formatX={(value) => small(value, 's')} formatY={(value) => figure(value + low)} series={[{ name: 'Bench', values: bench.map((one) => one - low), strength: 1 }, { name: 'Simulation', values: simulated.map((one) => one - low), strength: 0.55, dashed: true }]} />;
}

function Recordings({ hw, selected, pick }: { hw: Hw; selected?: string; pick: (id: string) => void }) {
  const all = hw.board.evidence.filter((one) => (one.kind === 'capture' || one.kind === 'simulation') && one.revision === hw.revision);
  return <Panel title="Recordings" bodyClassName="p-0">{all.length ? <ul className="divide-y divide-border">{all.map((one) => <li key={one.evidence_id} className={cn('flex items-center gap-2 px-3 py-2', selected === one.evidence_id && 'bg-primary/10')}><button type="button" onClick={() => pick(one.evidence_id)} className="min-w-0 flex-1 text-left"><span className="block truncate text-sm">{one.name}</span><span className="block text-xxs text-muted-foreground">{one.kind === 'simulation' ? 'Simulation' : one.tool}, {day(one.created_at)}</span><Digest sha256={one.sha256} /></button>
    <ConfirmDelete itemName={one.name} itemLabel="recording" onDelete={() => void hw.remove('evidence', one.evidence_id)} /></li>)}</ul> : <p className="px-3 py-3 text-xs text-muted-foreground">None for rev {hw.revision}.</p>}</Panel>;
}

export function BenchInstrumentsView() {
  const [lens, setLens] = useLens(LENSES);
  const [selected, setSelected] = useState<string>(), [frames, setFrames] = useState<Frame[]>([]), [marked, mark] = useState<number | null>(null);
  const pick = (id: string) => { setSelected(id); setFrames([]); mark(null); };
  const current = (hw: Hw) => hw.board.evidence.find((one) => one.evidence_id === selected) ?? hw.board.evidence.find((one) => one.kind === 'capture' && one.revision === hw.revision);
  return (
    <HwFrame title="Instruments, waveforms and co-simulation" lenses={<Segments label="Waveforms" value={lens} onChange={setLens} options={LENSES} />}
      actions={(hw) => <><UploadButton hw={hw} kind="capture" label="Import recording" accept={FILES} onDone={pick} /><UploadButton hw={hw} kind="simulation" label="Import simulation" accept={FILES} /></>}
      inspector={(hw) => lens === 'captures' && <><Recordings hw={hw} selected={current(hw)?.evidence_id} pick={pick} /><Decoding hw={hw} item={current(hw)} onFrames={setFrames} mark={mark} /></>}>
      {(hw) => { const item = current(hw); return lens === 'compare' ? <Compare hw={hw} /> : item ? <CaptureCanvas hw={hw} item={item} frames={frames} marked={marked} />
        : <EmptyPanel size="page" icon={AudioWaveform} title="No recordings" description="Import the CSV that an oscilloscope, a Saleae Logic or sigrok-cli writes. Its digest is kept with it, and buses can be decoded." />; }}
    </HwFrame>
  );
}

function Decoding({ hw, item, onFrames, mark }: { hw: Hw; item?: Evidence; onFrames: (frames: Frame[]) => void; mark: (at: number) => void }) {
  const capture = useCapture(hw, item?.evidence_id).value;
  return capture && item ? <><Decoder key={item.evidence_id} capture={capture.summary} onFrames={onFrames} mark={mark} /><Panel title="Source"><FactGrid><Fact label="Samples" value={capture.summary.samples.toLocaleString()} /><Fact label="Length" value={small(capture.summary.length_s, 's')} /></FactGrid><p className="mt-2"><Verdict state="pass" text="Digest kept" /> <Digest sha256={item.sha256} /></p></Panel></> : null;
}
