import { lazy, Suspense, type ComponentType } from 'react';
import { Archive, Cpu, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';

/**
 * Views of the two engineering workbenches. They come with the shell and are no plugins: the closed list of plugins stays as it
 * is (ADR-0020). `withTabGroups` folds them into one entry for each workbench.
 */
function view(id: string, label: string, icon: LucideIcon, order: number, mode: string, load: () => Promise<ComponentType<WorkspaceViewProps>>): ViewContribution {
  const Loaded = lazy(async () => ({ default: await load() }));
  return { id, label, icon, order, mode, component: (props) => <Suspense fallback={null}><Loaded {...props} /></Suspense> };
}

const homelab = () => import('../homelabOps/HomelabOikosViews');

export const WORKBENCH_VIEWS: readonly ViewContribution[] = [
  view('homelab-slices', 'Oikos Slices & Locks', Cpu, 10, 'infra', async () => (await homelab()).HomelabSlicesView),
  view('homelab-services', 'Services, NixOS & Mesh', Server, 11, 'infra', async () => (await homelab()).HomelabServicesView),
  view('homelab-custody', 'Custody & Tetragon', ShieldCheck, 12, 'infra', async () => (await homelab()).HomelabCustodyView),
  view('homelab-backups', 'Backups & Incident Drills', Archive, 13, 'infra', async () => (await homelab()).HomelabBackupsView),
];
