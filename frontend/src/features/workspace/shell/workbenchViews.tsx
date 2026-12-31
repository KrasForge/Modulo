import { lazy, Suspense, type ComponentType } from 'react';
import { Archive, AudioLines, AudioWaveform, Binary, Bot, CalendarRange, ChartSpline, CircuitBoard, ClipboardCheck, Cpu, Factory, Gauge, Layers, ListTree, Mountain, PackageSearch, Scale, Server, ShieldCheck, Zap, type LucideIcon } from 'lucide-react';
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
  view('swe-scope', 'Scope & Architecture', ListTree, 20, 'hobby-stack-deep-tech', async () => (await import('../swe/SweScopeArchView')).SweScopeArchView),
  view('swe-schedule', 'Schedule & Critical Chain', CalendarRange, 21, 'hobby-stack-deep-tech', async () => (await import('../swe/SweScheduleCcpmView')).SweScheduleCcpmView),
  view('swe-execution', 'Execution & Hill Chart', Mountain, 22, 'hobby-stack-deep-tech', async () => (await import('../swe/SweExecutionHillView')).SweExecutionHillView),
  view('swe-worktrees', 'Worktrees & Quota', Bot, 23, 'hobby-stack-deep-tech', async () => (await import('../swe/SweWorktreesQuotaView')).SweWorktreesQuotaView),
  view('swe-flow', 'Flow, Forecast & DORA', ChartSpline, 24, 'hobby-stack-deep-tech', async () => (await import('../swe/SweFlowDoraView')).SweFlowDoraView),
  view('swe-governance', 'Governance, RAID & RTM', Scale, 25, 'hobby-stack-deep-tech', async () => (await import('../swe/SweGovernanceRtmView')).SweGovernanceRtmView),
  view('hw-system', 'System PBS & TPM Budgets', CircuitBoard, 30, 'hobby-stack-deep-tech', async () => (await import('../hw/HwSystemView')).HwSystemView),
  view('hw-fab', 'Fab, BOM & Critical Chain', Factory, 31, 'hobby-stack-deep-tech', async () => (await import('../hw/HwFabView')).HwFabView),
  view('hw-boards', 'PCB Revisions & Freeze Gates', Layers, 32, 'hobby-stack-deep-tech', async () => (await import('../hw/HwBoardsView')).HwBoardsView),
  view('hw-rtl', 'RTL, Glossa & Formal SVA', Binary, 33, 'hobby-stack-deep-tech', async () => (await import('../hw/HwRtlView')).HwRtlView),
  view('hw-fpga', 'FPGA, Timing & Physics', Gauge, 34, 'hobby-stack-deep-tech', async () => (await import('../hw/HwFpgaView')).HwFpgaView),
  view('hw-governance', 'Governance, FMEA & HTM', ClipboardCheck, 35, 'hobby-stack-deep-tech', async () => (await import('../hw/HwGovernanceView')).HwGovernanceView),
  view('homelab-slices', 'Oikos Slices & Locks', Cpu, 10, 'infra', async () => (await homelab()).HomelabSlicesView),
  view('homelab-services', 'Services, NixOS & Mesh', Server, 11, 'infra', async () => (await homelab()).HomelabServicesView),
  view('homelab-custody', 'Custody & Tetragon', ShieldCheck, 12, 'infra', async () => (await homelab()).HomelabCustodyView),
  view('homelab-backups', 'Backups & Incident Drills', Archive, 13, 'infra', async () => (await homelab()).HomelabBackupsView),
  view('bench-bringup', 'Bring-Up & V&V Runs', Zap, 20, 'infra', async () => (await import('../hw/BenchBringUpView')).BenchBringUpView),
  view('bench-instruments', 'Instruments & Waveforms', AudioWaveform, 21, 'infra', async () => (await import('../hw/BenchInstrumentsView')).BenchInstrumentsView),
  view('bench-dsp', 'DSP & Signal Benchmarks', AudioLines, 22, 'infra', async () => (await import('../hw/BenchDspView')).BenchDspView),
  view('bench-stock', 'Parts Bin, Stock & Calibration', PackageSearch, 23, 'infra', async () => (await import('../hw/BenchStockView')).BenchStockView),
];
