import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Cpu,
  ListChecks,
  Plus,
  Sliders,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { parseDspBenchmark } from '../engineering/engineeringParsers';
import { isoDate } from '../planner';
import {
  computeMetric,
  computeRecords,
  computeRegressions,
  entryNumbers,
  newKitId,
  type KitEntry,
  type KitItem,
} from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

const PROJECTS = ['Tessera', 'RADIAN/Courant', 'Other'] as const;
const MILESTONE_STATUSES = ['Queued', 'In progress', 'Done'] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));

function parseNum(raw?: string): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

function formatLatencyMs(latencyUsRaw?: string): string {
  const us = parseNum(latencyUsRaw);
  if (us === undefined) return '—';
  const ms = us / 1000;
  return `${ms >= 10 ? ms.toFixed(1) : ms.toFixed(2)} ms`;
}

function latencyUsToMsInput(latencyUsRaw?: string): string {
  const us = parseNum(latencyUsRaw);
  if (us === undefined) return '';
  return String(Math.round((us / 1000) * 1000) / 1000);
}

function cpuHeadroomTone(cpu: number | undefined): {
  stroke: string;
  fill: string;
  text: string;
  label: string;
} {
  if (cpu === undefined) {
    return { stroke: '#64748b', fill: '#64748b', text: 'text-muted-foreground', label: 'No telemetry' };
  }
  if (cpu > 85) {
    return { stroke: '#ef4444', fill: '#ef4444', text: 'text-destructive', label: 'Overload risk' };
  }
  if (cpu >= 60) {
    return { stroke: '#f59e0b', fill: '#f59e0b', text: 'text-warning', label: 'Tight headroom' };
  }
  return { stroke: '#10b981', fill: '#10b981', text: 'text-success', label: 'Healthy headroom' };
}

/** Crisp SVG horizontal CPU headroom gauge with 60% & 85% threshold ticks. */
function CpuHeadroomGauge({ cpu, compact = false }: { cpu: number | undefined; compact?: boolean }) {
  const clamped = cpu === undefined ? 0 : Math.max(0, Math.min(100, cpu));
  const tone = cpuHeadroomTone(cpu);
  const w = compact ? 120 : 180;
  const h = compact ? 10 : 14;
  const barH = compact ? 6 : 8;
  const barY = (h - barH) / 2;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={cpu === undefined ? 'CPU headroom: no data' : `CPU headroom: ${cpu}% (${tone.label})`}
      className={cn('block', compact ? 'h-2.5 w-24' : 'h-3.5 w-full max-w-[190px]')}
    >
      {/* Background zone bands */}
      <rect x={0} y={barY} width={w} height={barH} rx={barH / 2} className="fill-muted" />
      <rect x={w * 0.6} y={barY} width={w * 0.25} height={barH} fill="#f59e0b" fillOpacity={0.14} />
      <rect x={w * 0.85} y={barY} width={w * 0.15} height={barH} rx={2} fill="#ef4444" fillOpacity={0.18} />
      {/* Active fill */}
      {cpu !== undefined && clamped > 0 && (
        <rect
          x={0}
          y={barY}
          width={Math.max(3, (clamped / 100) * w)}
          height={barH}
          rx={barH / 2}
          fill={tone.fill}
        />
      )}
      {/* Threshold ticks at 60% and 85% */}
      <line x1={w * 0.6} x2={w * 0.6} y1={0} y2={h} stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} />
      <line x1={w * 0.85} x2={w * 0.85} y1={0} y2={h} stroke="currentColor" strokeOpacity={0.45} strokeWidth={1} />
    </svg>
  );
}

interface ChartPoint {
  id: string;
  date: string;
  kernel: string;
  value: number;
}

/** Interactive SVG area & line trend chart for DSP CPU % or Cycles/sample. */
function DspTrendSvg({
  points,
  mode,
  selectedId,
  onSelect,
}: {
  points: ChartPoint[];
  mode: 'cpu' | 'cycles';
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (points.length < 2) {
    return (
      <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-border/70 text-xs text-muted-foreground">
        Log at least 2 runs with {mode === 'cpu' ? 'CPU %' : 'Cycles/sample'} to render the live trend.
      </div>
    );
  }

  const width = 620;
  const height = 152;
  const pad = { top: 14, right: 14, bottom: 22, left: 46 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const vals = points.map((p) => p.value);
  let minVal = mode === 'cpu' ? 0 : Math.min(...vals);
  let maxVal = mode === 'cpu' ? Math.max(100, ...vals) : Math.max(...vals);
  if (minVal === maxVal) {
    minVal = Math.max(0, minVal - 1);
    maxVal += 1;
  } else if (mode === 'cycles') {
    const span = maxVal - minVal;
    minVal = Math.max(0, minVal - span * 0.15);
    maxVal += span * 0.15;
  }

  const xAt = (idx: number) => pad.left + (idx / Math.max(1, points.length - 1)) * plotW;
  const yAt = (val: number) => pad.top + (1 - (val - minVal) / (maxVal - minVal)) * plotH;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.value).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${xAt(points.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;

  const unit = mode === 'cpu' ? '%' : ' cyc';
  const yTicks = mode === 'cpu' ? [0, 60, 85, 100] : [minVal, (minVal + maxVal) / 2, maxVal];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`DSP ${mode === 'cpu' ? 'CPU load' : 'cycles per sample'} trend across ${points.length} runs`}
      className="h-40 w-full select-none"
    >
      {/* CPU Headroom reference zones */}
      {mode === 'cpu' && (
        <>
          <rect
            x={pad.left}
            y={yAt(Math.min(maxVal, 100))}
            width={plotW}
            height={Math.max(0, yAt(85) - yAt(Math.min(maxVal, 100)))}
            fill="#ef4444"
            fillOpacity={0.07}
          />
          <rect
            x={pad.left}
            y={yAt(85)}
            width={plotW}
            height={Math.max(0, yAt(60) - yAt(85))}
            fill="#f59e0b"
            fillOpacity={0.07}
          />
        </>
      )}

      {/* Grid lines & Y axis labels */}
      {yTicks.map((tick) => {
        const y = yAt(tick);
        const isWarn = mode === 'cpu' && tick === 60;
        const isCrit = mode === 'cpu' && tick === 85;
        return (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke={isCrit ? '#ef4444' : isWarn ? '#f59e0b' : 'currentColor'}
              strokeOpacity={isCrit || isWarn ? 0.45 : 0.12}
              strokeDasharray={isCrit || isWarn ? '3 3' : undefined}
              strokeWidth={1}
            />
            <text
              x={pad.left - 6}
              y={y + 3.5}
              textAnchor="end"
              className="fill-muted-foreground font-mono text-[10px]"
            >
              {mode === 'cpu' ? `${Math.round(tick)}%` : tick.toFixed(1)}
            </text>
          </g>
        );
      })}

      {/* X axis endpoints */}
      <text x={pad.left} y={height - 4} className="fill-muted-foreground font-mono text-[10px]">
        {points[0].date.slice(5)}
      </text>
      <text
        x={width - pad.right}
        y={height - 4}
        textAnchor="end"
        className="fill-muted-foreground font-mono text-[10px]"
      >
        {points[points.length - 1].date.slice(5)}
      </text>

      {/* Area + Line */}
      <path d={areaPath} className="fill-primary/12" />
      <path
        d={linePath}
        fill="none"
        className="stroke-primary"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* Interactive Points */}
      {points.map((p, idx) => {
        const cx = xAt(idx);
        const cy = yAt(p.value);
        const isSelected = p.id === selectedId;
        const ptColor =
          mode === 'cpu'
            ? p.value > 85
              ? '#ef4444'
              : p.value >= 60
                ? '#f59e0b'
                : '#10b981'
            : undefined;
        return (
          <g key={p.id} className="cursor-pointer" onClick={() => onSelect(p.id)}>
            <circle
              cx={cx}
              cy={cy}
              r={isSelected ? 5.5 : 3.5}
              fill={ptColor}
              className={cn(!ptColor && 'fill-primary', isSelected ? 'stroke-foreground' : 'stroke-background')}
              strokeWidth={2}
            />
            <circle cx={cx} cy={cy} r={11} fill="transparent">
              <title>{`${p.kernel} (${p.date}): ${p.value}${unit}`}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}

interface RunEditState {
  id: string;
  date: string;
  project: string;
  kernel: string;
  board: string;
  commit: string;
  sampleRate: string;
  blockSize: string;
  cycles: string;
  cpu: string;
  latencyMs: string;
  notes: string;
}

function toRunEditState(entry: KitEntry): RunEditState {
  return {
    id: entry.id,
    date: entry.date,
    project: entry.values.project ?? 'Tessera',
    kernel: entry.values.kernel ?? '',
    board: entry.values.board ?? '',
    commit: entry.values.commit ?? '',
    sampleRate: entry.values.sampleRate ?? '48000',
    blockSize: entry.values.blockSize ?? '64',
    cycles: entry.values.cycles ?? '',
    cpu: entry.values.cpu ?? '',
    latencyMs: latencyUsToMsInput(entry.values.latency),
    notes: entry.notes ?? '',
  };
}

export function AudioDspView({
  kit,
  data,
  persist,
  onLogEntry,
  onSaveEntry,
  onRemoveEntry,
  laneBanner,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const [projectFilter, setProjectFilter] = useState<string>('All');
  const [chartMode, setChartMode] = useState<'cpu' | 'cycles'>('cpu');
  const [rightTab, setRightTab] = useState<'inspector' | 'milestones'>('inspector');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteNotice, setPasteNotice] = useState('');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [confirmDeleteRunId, setConfirmDeleteRunId] = useState<string | null>(null);
  const [confirmDeleteMilestoneId, setConfirmDeleteMilestoneId] = useState<string | null>(null);

  // Quick-log inline benchmark bar state
  const [qlKernel, setQlKernel] = useState('');
  const [qlProject, setQlProject] = useState<string>('Tessera');
  const [qlSampleRate, setQlSampleRate] = useState('48000');
  const [qlBlockSize, setQlBlockSize] = useState('64');
  const [qlCycPerSample, setQlCycPerSample] = useState('');
  const [qlCpu, setQlCpu] = useState('');
  const [qlLatencyMs, setQlLatencyMs] = useState('');

  // Inline milestone add state
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');
  const [newMilestoneTarget, setNewMilestoneTarget] = useState('');

  const entries = useMemo(
    () => [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.entries],
  );

  const visibleRuns = useMemo(
    () => (projectFilter === 'All' ? entries : entries.filter((e) => e.values.project === projectFilter)),
    [entries, projectFilter],
  );

  const selectedRun = useMemo(() => {
    if (selectedRunId) {
      const found = entries.find((e) => e.id === selectedRunId);
      if (found) return found;
    }
    return visibleRuns[0] ?? entries[0] ?? null;
  }, [entries, visibleRuns, selectedRunId]);

  const [editDraft, setEditDraft] = useState<RunEditState | null>(() =>
    selectedRun ? toRunEditState(selectedRun) : null,
  );
  const [dirty, setDirty] = useState(false);

  // Sync inspector draft when switching selected run
  useEffect(() => {
    setEditDraft(selectedRun ? toRunEditState(selectedRun) : null);
    setDirty(false);
    setConfirmDeleteRunId(null);
  }, [selectedRun?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const milestones = useMemo(
    () => data.items.filter((i) => i.collection === 'milestones'),
    [data.items],
  );

  const regressions = useMemo(
    () =>
      computeRegressions(kit, data, { field: 'cycles', groupBy: 'kernel', mode: 'min', threshold: 5 }).filter(
        (r) => r.regressed,
      ),
    [kit, data],
  );

  const regressionByKernel = useMemo(
    () => new Map(regressions.map((r) => [r.group.toLowerCase(), r])),
    [regressions],
  );

  const bestByKernel = useMemo(
    () => (kit.records?.[0] ? computeRecords(kit, data, kit.records[0]) : []),
    [kit, data],
  );

  const trendPoints = useMemo<ChartPoint[]>(() => {
    const ordered = [...visibleRuns].reverse().slice(-30);
    const out: ChartPoint[] = [];
    for (const run of ordered) {
      const nums = entryNumbers(kit, run);
      const val = chartMode === 'cpu' ? nums.cpu : nums.cyclesPerSample;
      if (val !== undefined && Number.isFinite(val)) {
        out.push({
          id: run.id,
          date: run.date,
          kernel: run.values.kernel || 'Kernel',
          value: val,
        });
      }
    }
    return out;
  }, [kit, visibleRuns, chartMode]);

  const bestCyclesMetric = computeMetric(kit, data, kit.metrics[1], today);
  const latestCpuMetric = computeMetric(kit, data, kit.metrics[2], today);
  const runsThisMonth = computeMetric(kit, data, kit.metrics[0], today);

  const latestCpuNum = useMemo(() => {
    for (const run of visibleRuns) {
      const c = parseNum(run.values.cpu);
      if (c !== undefined) return c;
    }
    return undefined;
  }, [visibleRuns]);

  const handleQuickLog = () => {
    const kernel = qlKernel.trim();
    if (!kernel) return;
    const block = parseNum(qlBlockSize) ?? 64;
    const cps = parseNum(qlCycPerSample);
    const cyclesBlock = cps !== undefined ? String(Math.round(cps * block * 10) / 10) : '';
    const latMs = parseNum(qlLatencyMs);
    const latencyUs = latMs !== undefined ? String(Math.round(latMs * 1000)) : '';

    const entry: KitEntry = {
      id: newKitId('entry'),
      date: today,
      values: cleanValues({
        kernel,
        project: qlProject,
        sampleRate: qlSampleRate,
        blockSize: qlBlockSize,
        cycles: cyclesBlock,
        cpu: qlCpu,
        latency: latencyUs,
      }),
    };

    if (onLogEntry(entry)) {
      setSelectedRunId(entry.id);
      setRightTab('inspector');
      setQlKernel('');
      setQlCycPerSample('');
      setQlCpu('');
      setQlLatencyMs('');
      setPasteNotice('');
    }
  };

  const applyPastedProfiler = () => {
    const parsed = parseDspBenchmark(pasteText);
    const found = Object.entries(parsed).filter(([, v]) => Boolean(v));
    if (found.length === 0) {
      setPasteNotice('No kernel, sample rate, cycles/sample, CPU %, or latency recognized.');
      return;
    }
    if (parsed.kernel) setQlKernel(parsed.kernel);
    if (parsed.sampleRate) setQlSampleRate(parsed.sampleRate);
    if (parsed.blockSize) setQlBlockSize(parsed.blockSize);
    if (parsed.cyclesPerSample) setQlCycPerSample(parsed.cyclesPerSample);
    if (parsed.cpu) setQlCpu(parsed.cpu);
    if (parsed.latencyMs) setQlLatencyMs(parsed.latencyMs);
    setPasteNotice(`Parsed ${found.map(([k, v]) => `${k}=${v}`).join(', ')}. Review and click Log.`);
    setPasteText('');
    setPasteOpen(false);
  };

  const commitRunEdit = (override?: RunEditState) => {
    if (!selectedRun) return;
    const src = override ?? editDraft;
    if (!src) return;
    const latMs = parseNum(src.latencyMs);
    const latencyUs = latMs !== undefined ? String(Math.round(latMs * 1000)) : '';
    const next: KitEntry = {
      ...selectedRun,
      date: src.date || selectedRun.date,
      values: cleanValues({
        ...selectedRun.values,
        project: src.project,
        kernel: src.kernel,
        board: src.board,
        commit: src.commit,
        sampleRate: src.sampleRate,
        blockSize: src.blockSize,
        cycles: src.cycles,
        cpu: src.cpu,
        latency: latencyUs,
      }),
      notes: src.notes.trim() ? src.notes : undefined,
    };
    if (onSaveEntry(next)) {
      setDirty(false);
    }
  };

  const updateDraftField = <K extends keyof RunEditState>(key: K, value: RunEditState[K], immediate = false) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, [key]: value };
      if (immediate) {
        commitRunEdit(updated);
      } else {
        setDirty(true);
      }
      return updated;
    });
  };

  const addMilestone = () => {
    const title = newMilestoneTitle.trim();
    if (!title) return;
    const item: KitItem = {
      id: newKitId('item'),
      collection: 'milestones',
      values: cleanValues({
        title,
        status: 'Queued',
        target: newMilestoneTarget,
      }),
      createdAt: new Date().toISOString(),
    };
    if (persist((cur) => ({ ...cur, items: [...cur.items, item] }))) {
      setNewMilestoneTitle('');
      setNewMilestoneTarget('');
    }
  };

  const cycleMilestone = (m: KitItem) => {
    const idx = MILESTONE_STATUSES.indexOf((m.values.status ?? 'Queued') as (typeof MILESTONE_STATUSES)[number]);
    const next = MILESTONE_STATUSES[(idx + 1) % MILESTONE_STATUSES.length];
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === m.id ? { ...item, values: { ...item.values, status: next } } : item,
      ),
    }));
  };

  const updateMilestoneField = (id: string, field: 'title' | 'target', value: string) => {
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === id ? { ...item, values: { ...item.values, [field]: value } } : item,
      ),
    }));
  };

  const deleteMilestone = (id: string) => {
    persist((cur) => ({ ...cur, items: cur.items.filter((item) => item.id !== id) }));
    setConfirmDeleteMilestoneId(null);
  };

  const doneMilestones = milestones.filter((m) => m.values.status === 'Done').length;
  const cpuTone = cpuHeadroomTone(latestCpuNum);

  const derivedEditCps = useMemo(() => {
    if (!editDraft) return undefined;
    const cyc = parseNum(editDraft.cycles);
    const blk = parseNum(editDraft.blockSize);
    if (cyc === undefined || !blk) return undefined;
    return Math.round((cyc / blk) * 10) / 10;
  }, [editDraft]);

  return (
    <div
      data-testid="audio-dsp-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {laneBanner && <div className="shrink-0 border-b border-border px-4 py-2">{laneBanner}</div>}

      {/* CLEAN HEADER WITH UNDERLINE PROJECT TABS & INLINE TELEMETRY */}
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/30 px-5">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2">
            <AudioWaveform className="size-4 text-primary" aria-hidden="true" />
            <h1 className="text-sm font-semibold text-foreground">Audio DSP</h1>
          </div>

          <div
            role="tablist"
            aria-label="Filter benchmarks by project"
            className="flex h-12 items-stretch gap-1"
          >
            {(['All', ...PROJECTS] as const).map((proj) => (
              <button
                key={proj}
                type="button"
                role="tab"
                aria-selected={projectFilter === proj}
                onClick={() => {
                  setProjectFilter(proj);
                  if (proj !== 'All') setQlProject(proj);
                }}
                className={cn(
                  'relative flex items-center px-2.5 text-xs font-medium transition-colors',
                  projectFilter === proj
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {proj}
                {projectFilter === proj && (
                  <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary" />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-baseline gap-1.5">
            <span className="text-muted-foreground">Best</span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {bestCyclesMetric.value}
            </span>
          </div>

          <div className="flex items-center gap-2 border-l border-border/70 pl-4">
            <span className="text-muted-foreground">CPU</span>
            <span className={cn('font-mono font-semibold tabular-nums', cpuTone.text)}>
              {latestCpuNum !== undefined ? `${latestCpuNum}%` : latestCpuMetric.value}
            </span>
            <CpuHeadroomGauge cpu={latestCpuNum} compact />
          </div>

          <div className="hidden items-center gap-1.5 border-l border-border/70 pl-4 sm:flex">
            {regressions.length > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-warning">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                {regressions.length} regression{regressions.length === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-success">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                0 regressions
              </span>
            )}
          </div>

          <div className="hidden items-baseline gap-1.5 border-l border-border/70 pl-4 xl:flex">
            <span className="text-muted-foreground">Month</span>
            <span className="font-mono font-medium tabular-nums text-foreground">
              {runsThisMonth.value}
            </span>
          </div>

          <Button
            type="button"
            size="sm"
            variant={drawerOpen && rightTab === 'milestones' ? 'secondary' : 'outline'}
            className="h-8 gap-1.5 text-xs"
            onClick={() => {
              if (drawerOpen && rightTab === 'milestones') {
                setDrawerOpen(false);
              } else {
                setRightTab('milestones');
                setDrawerOpen(true);
              }
            }}
          >
            <ListChecks className="size-3.5" aria-hidden="true" />
            <span>Milestones ({doneMilestones}/{milestones.length})</span>
          </Button>
        </div>
      </header>

      {/* MAIN STUDIO: SPACIOUS CANVAS + ON-DEMAND INSPECTOR/MILESTONES DRAWER */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-5xl space-y-5">
          {/* Breathable Quick-Log Composer + Paste Profiler Parser */}
          <section className="space-y-2.5 rounded-lg border border-border bg-surface/25 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">Log DSP benchmark</span>
              <Button
                type="button"
                size="sm"
                variant={pasteOpen ? 'secondary' : 'outline'}
                className="h-7 gap-1.5 text-xs"
                onClick={() => setPasteOpen((v) => !v)}
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" />
                <span>Paste profiler output</span>
              </Button>
            </div>

            {pasteOpen && (
              <div className="space-y-2 rounded-md border border-border bg-background p-2.5">
                <Textarea
                  rows={2}
                  aria-label="DSP profiler output"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="e.g. biquad_x8: 48000Hz blk=64 14.2 cyc/smp 18.5% CPU 1.33ms"
                  className="font-mono text-xs"
                />
                <div className="flex items-center justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPasteOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" className="h-7 text-xs" disabled={!pasteText.trim()} onClick={applyPastedProfiler}>
                    Parse &amp; fill
                  </Button>
                </div>
              </div>
            )}

            {pasteNotice && (
              <p role="status" className="text-xs text-primary">
                {pasteNotice}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleQuickLog();
              }}
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8"
            >
              <Input
                value={qlKernel}
                onChange={(e) => setQlKernel(e.target.value)}
                placeholder="Kernel (e.g. biquad ×8, FDTD)"
                aria-label="Kernel"
                className="col-span-2 h-8 bg-background text-xs"
              />
              <select
                aria-label="Project"
                value={qlProject}
                onChange={(e) => setQlProject(e.target.value)}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                {PROJECTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <Input
                inputMode="numeric"
                value={qlSampleRate}
                onChange={(e) => setQlSampleRate(e.target.value)}
                placeholder="SR Hz"
                aria-label="Sample rate"
                title="Sample rate (Hz)"
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <Input
                inputMode="numeric"
                value={qlBlockSize}
                onChange={(e) => setQlBlockSize(e.target.value)}
                placeholder="Block"
                aria-label="Block size"
                title="Block size (samples)"
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <Input
                inputMode="decimal"
                value={qlCycPerSample}
                onChange={(e) => setQlCycPerSample(e.target.value)}
                placeholder="Cyc/smp"
                aria-label="Cycles per sample"
                title="Cycles per sample"
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <Input
                inputMode="decimal"
                value={qlCpu}
                onChange={(e) => setQlCpu(e.target.value)}
                placeholder="CPU %"
                aria-label="CPU percent"
                title="CPU load (%)"
                className="h-8 bg-background font-mono text-xs tabular-nums"
              />
              <div className="flex items-center gap-1.5">
                <Input
                  inputMode="decimal"
                  value={qlLatencyMs}
                  onChange={(e) => setQlLatencyMs(e.target.value)}
                  placeholder="Lat ms"
                  aria-label="Latency ms"
                  title="Latency (ms)"
                  className="h-8 min-w-0 flex-1 bg-background font-mono text-xs tabular-nums"
                />
                <Button type="submit" size="sm" disabled={!qlKernel.trim()} className="h-8 shrink-0 gap-1 px-2.5 text-xs">
                  <Plus className="size-3.5" aria-hidden="true" />
                  Log
                </Button>
              </div>
            </form>
          </section>

          {/* Active Regressions Callout */}
          {regressions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3.5 py-2 text-xs">
              <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="font-medium text-warning">Regressions:</span>
              <div className="flex flex-wrap gap-1.5">
                {regressions.map((r) => {
                  const latestRun = entries.find(
                    (e) => (e.values.kernel ?? '').toLowerCase() === r.group.toLowerCase(),
                  );
                  return (
                    <button
                      key={r.group}
                      type="button"
                      onClick={() => {
                        if (latestRun) {
                          setSelectedRunId(latestRun.id);
                          setRightTab('inspector');
                          setDrawerOpen(true);
                        }
                      }}
                      className="rounded-md border border-warning/30 bg-background px-2 py-0.5 font-mono text-xs text-foreground hover:border-warning"
                    >
                      {r.group}: +{Math.round(r.change)}% ({r.best} → {r.latest})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live SVG Trend Chart */}
          <section className="rounded-lg border border-border bg-surface/25 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-medium text-foreground">
                  {chartMode === 'cpu' ? 'CPU headroom trend (%)' : 'Kernel efficiency (cycles / sample)'}
                </h3>
                {chartMode === 'cpu' && latestCpuNum !== undefined && (
                  <span className={cn('text-xs font-medium', cpuTone.text)}>· {cpuTone.label}</span>
                )}
              </div>
              <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setChartMode('cpu')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors',
                    chartMode === 'cpu' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  CPU %
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('cycles')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors',
                    chartMode === 'cycles' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Cyc / smp
                </button>
              </div>
            </div>

            <DspTrendSvg
              points={trendPoints}
              mode={chartMode}
              selectedId={selectedRun?.id ?? null}
              onSelect={(id) => {
                setSelectedRunId(id);
                setRightTab('inspector');
                setDrawerOpen(true);
              }}
            />
          </section>

          {/* Interactive Kernel Benchmark Table */}
          <section className="overflow-hidden rounded-lg border border-border bg-surface/25">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <h3 className="text-sm font-medium text-foreground">
                Kernel benchmark runs
              </h3>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {visibleRuns.length} run{visibleRuns.length === 1 ? '' : 's'}
              </span>
            </div>

            {visibleRuns.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <AudioWaveform className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-foreground">No DSP benchmarks logged yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use the Quick log bar above to record kernel cycles, CPU headroom, and latency.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-surface/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2 font-medium">Kernel</th>
                      <th className="px-2.5 py-2 font-medium">Project / Target</th>
                      <th className="px-2.5 py-2 text-right font-medium">SR / Blk</th>
                      <th className="px-2.5 py-2 text-right font-medium">Cyc / smp</th>
                      <th className="px-2.5 py-2 text-right font-medium">Latency</th>
                      <th className="px-2.5 py-2 text-right font-medium">CPU</th>
                      <th className="px-3.5 py-2 text-right font-medium">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {visibleRuns.map((run) => {
                      const nums = entryNumbers(kit, run);
                      const isSelected = selectedRun?.id === run.id;
                      const reg = regressionByKernel.get((run.values.kernel ?? '').toLowerCase());
                      const isLatestOfRegressed =
                        reg &&
                        visibleRuns.find(
                          (candidate) =>
                            (candidate.values.kernel ?? '').toLowerCase() === (run.values.kernel ?? '').toLowerCase(),
                        )?.id === run.id;
                      const cpuVal = parseNum(run.values.cpu);
                      const rowTone = cpuHeadroomTone(cpuVal);

                      return (
                        <tr
                          key={run.id}
                          onClick={() => {
                            setSelectedRunId(run.id);
                            setRightTab('inspector');
                            setDrawerOpen(true);
                          }}
                          className={cn(
                            'cursor-pointer transition-colors',
                            isSelected
                              ? 'bg-primary/10'
                              : isLatestOfRegressed
                                ? 'bg-warning/5 hover:bg-warning/10'
                                : 'hover:bg-surface',
                          )}
                        >
                          <td className="px-3.5 py-2 font-medium text-foreground">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{run.values.kernel || 'Kernel'}</span>
                              {isLatestOfRegressed && reg && (
                                <span className="shrink-0 rounded bg-warning/20 px-1.5 py-px font-mono text-[10px] font-semibold text-warning">
                                  +{Math.round(reg.change)}%
                                </span>
                              )}
                              {run.values.commit && (
                                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                  {run.values.commit.slice(0, 7)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-muted-foreground">
                            {[run.values.project, run.values.board].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                            {run.values.sampleRate ? `${Math.round(Number(run.values.sampleRate) / 1000)}k` : '—'}
                            {' / '}
                            {run.values.blockSize || '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono tabular-nums text-foreground">
                            {nums.cyclesPerSample !== undefined ? nums.cyclesPerSample : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono tabular-nums text-muted-foreground">
                            {formatLatencyMs(run.values.latency)}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className={cn('font-mono font-medium tabular-nums', rowTone.text)}>
                                {cpuVal !== undefined ? `${cpuVal}%` : '—'}
                              </span>
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono text-[11px] text-muted-foreground">
                            {run.date}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Best per Kernel Strip */}
          {bestByKernel.length > 0 && (
            <section className="rounded-lg border border-border bg-surface/25 p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <Trophy className="size-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-medium text-foreground">
                  Personal best per kernel (cycles / block)
                </h3>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {bestByKernel.map((row) => (
                  <div
                    key={row.group}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{row.group}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{row.date}</div>
                    </div>
                    <span className="shrink-0 font-mono font-semibold tabular-nums text-primary">
                      {row.formatted}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          </div>
        </main>

        {/* ON-DEMAND DRAWER (Run Inspector & Milestones) */}
        {drawerOpen && (
        <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25 text-xs xl:w-96">
          <div className="flex h-11 shrink-0 items-center justify-between gap-1 border-b border-border px-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setRightTab('inspector')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  rightTab === 'inspector'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Sliders className="size-3.5" aria-hidden="true" />
                Run details
              </button>
              <button
                type="button"
                onClick={() => setRightTab('milestones')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  rightTab === 'milestones'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <ListChecks className="size-3.5" aria-hidden="true" />
                Milestones
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {doneMilestones}/{milestones.length}
                </span>
              </button>
            </div>
            <button
              type="button"
              aria-label="Close DSP drawer"
              onClick={() => setDrawerOpen(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
            {rightTab === 'inspector' ? (
              !selectedRun || !editDraft ? (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center text-muted-foreground">
                  <Cpu className="mb-2 size-6 opacity-50" aria-hidden="true" />
                  <p className="text-xs font-medium text-foreground">No benchmark selected</p>
                  <p className="mt-1 text-[11px]">Log a run or click any row in the table to inspect and edit inline.</p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Selected Benchmark
                    </span>
                    {dirty ? (
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 gap-1 px-2 text-[11px]"
                        onClick={() => commitRunEdit()}
                      >
                        <Check className="size-3" />
                        Save
                      </Button>
                    ) : (
                      <span className="font-mono text-[10px] text-muted-foreground">Saved</span>
                    )}
                  </div>

                  {/* CPU Headroom visual card */}
                  <div className="rounded-lg border border-border bg-background/80 p-2.5">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        CPU Headroom
                      </span>
                      <span className={cn('font-mono text-xs font-semibold tabular-nums', cpuHeadroomTone(parseNum(editDraft.cpu)).text)}>
                        {parseNum(editDraft.cpu) !== undefined ? `${parseNum(editDraft.cpu)}%` : '—'}
                      </span>
                    </div>
                    <CpuHeadroomGauge cpu={parseNum(editDraft.cpu)} />
                    {derivedEditCps !== undefined && (
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Derived cycles / sample</span>
                        <span className="font-mono font-semibold text-foreground">{derivedEditCps}</span>
                      </div>
                    )}
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-muted-foreground">Kernel</span>
                    <Input
                      value={editDraft.kernel}
                      onChange={(e) => updateDraftField('kernel', e.target.value)}
                      onBlur={() => commitRunEdit()}
                      onKeyDown={(e) => e.key === 'Enter' && commitRunEdit()}
                      className="h-7 bg-background text-xs font-medium"
                    />
                  </label>

                  <div className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">Project</span>
                    <div className="flex flex-wrap gap-1">
                      {PROJECTS.map((proj) => (
                        <button
                          key={proj}
                          type="button"
                          onClick={() => updateDraftField('project', proj, true)}
                          className={cn(
                            'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                            editDraft.project === proj
                              ? 'border-primary bg-primary/15 text-foreground'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {proj}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Date</span>
                      <Input
                        type="date"
                        value={editDraft.date}
                        onChange={(e) => updateDraftField('date', e.target.value, true)}
                        className="h-7 bg-background font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Board / Target</span>
                      <Input
                        value={editDraft.board}
                        onChange={(e) => updateDraftField('board', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        placeholder="STM32H7, Daisy…"
                        className="h-7 bg-background text-xs"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Sample Rate (Hz)</span>
                      <Input
                        inputMode="numeric"
                        value={editDraft.sampleRate}
                        onChange={(e) => updateDraftField('sampleRate', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        className="h-7 bg-background font-mono text-xs tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Block Size</span>
                      <Input
                        inputMode="numeric"
                        value={editDraft.blockSize}
                        onChange={(e) => updateDraftField('blockSize', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        className="h-7 bg-background font-mono text-xs tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Cyc / blk</span>
                      <Input
                        inputMode="decimal"
                        value={editDraft.cycles}
                        onChange={(e) => updateDraftField('cycles', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        className="h-7 bg-background font-mono text-xs tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">CPU (%)</span>
                      <Input
                        inputMode="decimal"
                        value={editDraft.cpu}
                        onChange={(e) => updateDraftField('cpu', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        className="h-7 bg-background font-mono text-xs tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Lat (ms)</span>
                      <Input
                        inputMode="decimal"
                        value={editDraft.latencyMs}
                        onChange={(e) => updateDraftField('latencyMs', e.target.value)}
                        onBlur={() => commitRunEdit()}
                        className="h-7 bg-background font-mono text-xs tabular-nums"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-muted-foreground">Commit</span>
                    <Input
                      value={editDraft.commit}
                      onChange={(e) => updateDraftField('commit', e.target.value)}
                      onBlur={() => commitRunEdit()}
                      placeholder="git sha…"
                      className="h-7 bg-background font-mono text-xs"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-muted-foreground">Notes &amp; Profiling Context</span>
                    <Textarea
                      rows={4}
                      value={editDraft.notes}
                      onChange={(e) => updateDraftField('notes', e.target.value)}
                      onBlur={() => commitRunEdit()}
                      placeholder="Compiler flags, SIMD intrinsics, cache misses, DMA jitter…"
                      className="resize-none bg-background text-xs"
                    />
                  </label>

                  {/* Two-step inline delete */}
                  <div className="border-t border-border pt-3">
                    {confirmDeleteRunId === selectedRun.id ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2">
                        <span className="text-[11px] font-medium text-destructive">Delete this run?</span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => {
                              onRemoveEntry(selectedRun);
                              setSelectedRunId(null);
                              setConfirmDeleteRunId(null);
                            }}
                          >
                            Confirm
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setConfirmDeleteRunId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 w-full gap-1.5 text-[11px] text-destructive hover:text-destructive"
                        onClick={() => setConfirmDeleteRunId(selectedRun.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Delete benchmark run
                      </Button>
                    )}
                  </div>
                </div>
              )
            ) : (
              /* MILESTONES TAB */
              <div className="space-y-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addMilestone();
                  }}
                  className="space-y-1.5 rounded-lg border border-border bg-background/80 p-2.5"
                >
                  <Input
                    value={newMilestoneTitle}
                    onChange={(e) => setNewMilestoneTitle(e.target.value)}
                    placeholder="+ Add milestone (e.g. SIMD biquad < 12 cyc/smp)"
                    aria-label="New milestone title"
                    className="h-7 text-xs"
                  />
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={newMilestoneTarget}
                      onChange={(e) => setNewMilestoneTarget(e.target.value)}
                      placeholder="Target (e.g. STM32H7)"
                      aria-label="New milestone target"
                      className="h-7 flex-1 text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!newMilestoneTitle.trim()}
                      className="h-7 gap-1 px-2.5 text-xs"
                    >
                      <Plus className="size-3.5" />
                      Add
                    </Button>
                  </div>
                </form>

                {milestones.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    No DSP milestones yet. Add one above to track optimization targets.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {milestones.map((m) => {
                      const st = m.values.status ?? 'Queued';
                      return (
                        <div
                          key={m.id}
                          className="rounded-lg border border-border/80 bg-background/70 p-2.5 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <input
                              type="text"
                              value={m.values.title ?? ''}
                              aria-label="Milestone title"
                              onChange={(e) => updateMilestoneField(m.id, 'title', e.target.value)}
                              className={cn(
                                'min-w-0 flex-1 bg-transparent text-xs font-medium focus:outline-none',
                                st === 'Done' ? 'line-through text-muted-foreground' : 'text-foreground',
                              )}
                            />
                            <button
                              type="button"
                              onClick={() => cycleMilestone(m)}
                              title="Click to cycle: Queued → In progress → Done"
                              className={cn(
                                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors',
                                st === 'Done'
                                  ? 'bg-success/15 text-success'
                                  : st === 'In progress'
                                    ? 'bg-primary/15 text-primary'
                                    : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {st}
                            </button>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={m.values.target ?? ''}
                              placeholder="Add target…"
                              aria-label="Milestone target"
                              onChange={(e) => updateMilestoneField(m.id, 'target', e.target.value)}
                              className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-muted-foreground focus:text-foreground focus:outline-none"
                            />
                            {confirmDeleteMilestoneId === m.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => deleteMilestone(m.id)}
                                  className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMilestoneId(null)}
                                  className="text-[10px] text-muted-foreground hover:text-foreground"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Delete milestone ${m.values.title || ''}`}
                                onClick={() => setConfirmDeleteMilestoneId(m.id)}
                                className="text-muted-foreground/70 hover:text-destructive"
                              >
                                <Trash2 className="size-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
        )}
      </div>
    </div>
  );
}
