import { lazy, Suspense, type ComponentType } from 'react';
import { Archive, AudioLines, AudioWaveform, Binary, Bot, CalendarRange, ChartSpline, CircuitBoard, ClipboardCheck, Cpu, Factory, FileText, Gauge, Layers, ListTree, Mountain, PackageSearch, Scale, Server, ShieldCheck, Zap, type LucideIcon } from 'lucide-react';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';

/**
 * Views of the engineering workbenches. They come with the shell and are no plugins: the closed list of plugins stays as it
 * is (ADR-0020). `withTabGroups` folds them into one entry for each workbench.
 */
function view(id: string, label: string, icon: LucideIcon, order: number, mode: string, load: () => Promise<ComponentType<WorkspaceViewProps>>): ViewContribution {
  const Loaded = lazy(async () => ({ default: await load() }));
  return { id, label, icon, order, mode, component: (props) => <Suspense fallback={null}><Loaded {...props} /></Suspense> };
}

const homelab = () => import('../homelabOps/HomelabOikosViews');

export const WORKBENCH_VIEWS: readonly ViewContribution[] = [
  view('swe-specs', 'Specs', FileText, 19, 'hobby-stack-deep-tech', async () => (await import('../swe/SweSpecsView')).SweSpecsView),
  view('swe-scope', 'Plan', ListTree, 20, 'hobby-stack-deep-tech', async () => (await import('../swe/SweScopeArchView')).SweScopeArchView),
  view('swe-schedule', 'Schedule', CalendarRange, 21, 'hobby-stack-deep-tech', async () => (await import('../swe/SweScheduleCcpmView')).SweScheduleCcpmView),
  view('swe-execution', 'Build', Mountain, 22, 'hobby-stack-deep-tech', async () => (await import('../swe/SweExecutionHillView')).SweExecutionHillView),
  view('swe-worktrees', 'Worktrees', Bot, 23, 'hobby-stack-deep-tech', async () => (await import('../swe/SweWorktreesQuotaView')).SweWorktreesQuotaView),
  view('swe-flow', 'Insights', ChartSpline, 24, 'hobby-stack-deep-tech', async () => (await import('../swe/SweFlowDoraView')).SweFlowDoraView),
  view('swe-governance', 'Governance', Scale, 25, 'hobby-stack-deep-tech', async () => (await import('../swe/SweGovernanceRtmView')).SweGovernanceRtmView),
  view('hw-system', 'System & Boards', CircuitBoard, 30, 'hobby-stack-deep-tech', async () => (await import('../hw/HwSystemView')).HwSystemView),
  view('hw-fab', 'Fab & BOM', Factory, 31, 'hobby-stack-deep-tech', async () => (await import('../hw/HwFabView')).HwFabView),
  view('hw-boards', 'PCB Revisions', Layers, 32, 'hobby-stack-deep-tech', async () => (await import('../hw/HwBoardsView')).HwBoardsView),
  view('hw-rtl', 'RTL & Formal', Binary, 33, 'hobby-stack-deep-tech', async () => (await import('../hw/HwRtlView')).HwRtlView),
  view('hw-fpga', 'Silicon & FPGA', Gauge, 34, 'hobby-stack-deep-tech', async () => (await import('../hw/HwFpgaView')).HwFpgaView),
  view('hw-governance', 'Gates', ClipboardCheck, 35, 'hobby-stack-deep-tech', async () => (await import('../hw/HwGovernanceView')).HwGovernanceView),
  view('homelab-slices', 'Slices', Cpu, 10, 'infra', async () => (await homelab()).HomelabSlicesView),
  view('homelab-services', 'Cluster', Server, 11, 'infra', async () => (await homelab()).HomelabServicesView),
  view('homelab-custody', 'Custody', ShieldCheck, 12, 'infra', async () => (await homelab()).HomelabCustodyView),
  view('homelab-backups', 'Security & Backups', Archive, 13, 'infra', async () => (await homelab()).HomelabBackupsView),
  view('bench-bringup', 'Bench & DSP', Zap, 20, 'infra', async () => (await import('../hw/BenchBringUpView')).BenchBringUpView),
  view('bench-instruments', 'Waveforms', AudioWaveform, 21, 'infra', async () => (await import('../hw/BenchInstrumentsView')).BenchInstrumentsView),
  view('bench-dsp', 'DSP Benchmarks', AudioLines, 22, 'infra', async () => (await import('../hw/BenchDspView')).BenchDspView),
  view('bench-stock', 'Stock', PackageSearch, 23, 'infra', async () => (await import('../hw/BenchStockView')).BenchStockView),
];
