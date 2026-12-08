import { DomainDashboardView } from '../DomainPackViews';
import { domainConfig, domainDefinition } from '../../../features/workspace/domainConfigs';
import { LifeCollectionView } from '../../../features/workspace/LifeCollectionView';
import { CitationWorkspace } from '../../../features/workspace/CitationWorkspace';
import { OutlineFromEvidence } from '../../../features/workspace/OutlineFromEvidence';
import type { PluginModule, WorkspaceViewProps } from '../../../features/workspace/plugins/types';

export function collectionPlugin(configId: string, mode: string, order: number): PluginModule {
  const config = domainConfig(configId);
  if (!config) throw new Error(`Unknown domain collection: ${configId}`);
  // The Sources library carries the citation tools (formerly the separate Citation Manager).
  const band = config.id === 'evidence-library' ? <CitationWorkspace config={config} />
    // Manuscripts can be drafted from Deep Research claims and annotations.
    : config.id === 'writing-manuscripts' ? <OutlineFromEvidence config={config} /> : undefined;
  const view = () => <LifeCollectionView config={config} band={band} />;
  const parentViewId = undefined;
  return { activate(ctx) { ctx.addView({ id: config.id, label: shortLabel(config.title), icon: config.icon, order, mode, parentViewId, component: view }); } };
}

export function dashboardPlugin(domainId: string): PluginModule {
  const definition = domainDefinition(domainId);
  if (!definition) throw new Error(`Unknown domain dashboard: ${domainId}`);
  const view = (props: WorkspaceViewProps) => <DomainDashboardView domainId={domainId} {...props} />;
  const parentViewId = undefined;
  return { activate(ctx) { ctx.addView({ id: `${domainId}-dashboard`, label: 'Dashboard', icon: definition.icon, order: 10, mode: domainId, parentViewId, component: view }); } };
}

function shortLabel(title: string) { return title.replace('Accounts, Assets & Liabilities', 'Balance Sheet').replace('Submissions & Publishing', 'Publishing').replace('Permits & Transport Passes', 'Documents').replace('Keys, Backups & Recovery', 'Resilience').replace('Incidents & Procedures', 'Incidents').replace('Sources & Citations', 'Sources').replace('Claims & Evidence Map', 'Claims').replace('Reproducibility Records', 'Reproducibility').replace('Applications & Interviews', 'Opportunities').replace('Investments & Goals', 'Investments').replace('Mileage & Maintenance', 'Operations'); }
