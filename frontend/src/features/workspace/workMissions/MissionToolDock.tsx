import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  FolderGit2,
  GitBranch,
  Pin,
  PinOff,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@/ui';
import rawRegistry from '../plugins/generated/closed-world-registry-200.json';
import type { MissionEntityV1, MissionResourceBindings } from './workMissionsModel';

interface RegistryPluginEntry {
  id: string;
  plugin_number: number;
  name?: string;
  pack: string;
  custody?: { default_tlp?: string; enclave?: string };
  tlp?: string;
  description?: string;
}

function displayPluginName(p: RegistryPluginEntry): string {
  if (p.name) return p.name;
  const slug = p.id.includes('.') ? p.id.split('.').slice(1).join(' ') : p.id;
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const WORK_CATALOG_PACKS = new Set([
  'engineering',
  'security_intel',
  'lab_bench',
  'workflows',
  'data_science',
  'legal_gov',
  'core_ops',
]);

const PACK_LABELS: Record<string, string> = {
  engineering: 'Engineering & Engines',
  security_intel: 'Security & Assurance',
  lab_bench: 'Hardware & Lab Bench',
  workflows: 'Workflows & Agent Cells',
  data_science: 'Data & Solvers',
  legal_gov: 'Legal, Contracts & Custody',
  core_ops: 'Core Ops & Fleet',
};

const ALL_REGISTRY_PLUGINS = (
  rawRegistry as unknown as { plugins: RegistryPluginEntry[] }
).plugins;

const FOLDED_WORK_PLUGINS = ALL_REGISTRY_PLUGINS.filter((p) =>
  WORK_CATALOG_PACKS.has(p.pack),
);

const PLUGIN_BY_ID = new Map(ALL_REGISTRY_PLUGINS.map((p) => [p.id, p]));

/** Map canonical ADR-0020 plugin IDs to their host view/workbench route when opened. */
export function resolvePluginViewRoute(pluginId: string): string {
  const direct: Record<string, string> = {
    'engineering.basanos_audit_cockpit': 'audit-core-browser',
    'engineering.basanos_cpg_explorer': 'audit-core-scope',
    'engineering.praxis_graph_monitor': 'praxis-tasks',
    'engineering.git_forge_projector': 'hobby-full-stack',
    'engineering.techne_session_inspector': 'homelab-operations',
    'engineering.chora_sweep_dashboard': 'simulations',
    'engineering.morphe_eda_viewport': 'hobby-hardware-design',
    'engineering.oikos_fleet_status': 'hobby-security-research',
    'inbox.basanos_severity_judge': 'audit-reports',
    'inbox.diff_arbitrator': 'approvals',
    'inbox.change_capsule_approver': 'approvals',
    'legal_gov.contract_redline_vault': 'business-contracts',
    'finance.invoicing_zugferd_engine': 'business-reconciliation',
    'people.client_portal_bridge': 'business-directory',
  };
  return direct[pluginId] ?? pluginId;
}

export interface MissionToolDockProps {
  mission: MissionEntityV1;
  onUpdateBindings: (missionId: string, bindings: MissionResourceBindings) => void;
  onTogglePinTool: (missionId: string, pluginId: string) => void;
  onOpenToolWithContext: (pluginId: string, mission: MissionEntityV1) => void;
}

/**
 * Contextual `36 px` Mission Binding & Pinned Tool Dock + Categorized 72-Plugin Catalog Drawer (`PR #166`, §3.2).
 * Keeps the `w-52` sidebar clean while making every folded ADR-0020 plugin 1 click away with injected Mission context.
 */
export function MissionToolDock({
  mission,
  onUpdateBindings,
  onTogglePinTool,
  onOpenToolWithContext,
}: MissionToolDockProps) {
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [packFilter, setPackFilter] = useState<string>('all');
  const [bindingsDraft, setBindingsDraft] = useState<MissionResourceBindings>(
    mission.resource_bindings ?? {},
  );

  const bindings = mission.resource_bindings ?? {};
  const pinnedIds =
    mission.pinned_tool_ids && mission.pinned_tool_ids.length > 0
      ? mission.pinned_tool_ids
      : [
          'engineering.basanos_cpg_explorer',
          'engineering.basanos_audit_cockpit',
          'engineering.logos_proof_workbench',
          'engineering.praxis_graph_monitor',
        ];

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FOLDED_WORK_PLUGINS.filter((p) => {
      if (packFilter !== 'all' && p.pack !== packFilter) return false;
      if (!q) return true;
      return (
        displayPluginName(p).toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        String(p.plugin_number).includes(q) ||
        (p.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [query, packFilter]);

  return (
    <>
      <div
        data-testid="mission-tool-dock"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-surface/50 px-3 py-2 text-xs"
      >
        {/* Resource Bindings Strip (UI-INV-07) */}
        <Popover
          onOpenChange={(open) => {
            if (open) setBindingsDraft(mission.resource_bindings ?? {});
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="mission-bindings-trigger"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-background px-2 py-1 text-xxs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <FolderGit2 className="size-3 text-primary" aria-hidden="true" />
              <span className="font-medium text-foreground">
                {bindings.repo_path || bindings.client_id || bindings.morphe_design_id || 'Bind repo / scope'}
              </span>
              {bindings.git_branch && (
                <span className="inline-flex items-center gap-0.5 font-mono text-muted-foreground">
                  <GitBranch className="size-2.5" aria-hidden="true" />
                  {bindings.git_branch}
                </span>
              )}
              {bindings.basanos_engagement_id && (
                <span className="rounded bg-surface-2 px-1 py-px font-mono text-xxs">
                  {bindings.basanos_engagement_id}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-2.5 rounded-xl p-3 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <SlidersHorizontal className="size-3.5 text-primary" />
              <span>Mission Resource Bindings ({mission.mission_id})</span>
            </div>
            <div className="grid gap-2">
              <label className="space-y-1">
                <span className="text-xxs text-muted-foreground">Repository Path</span>
                <Input
                  value={bindingsDraft.repo_path ?? ''}
                  onChange={(e) => setBindingsDraft({ ...bindingsDraft, repo_path: e.target.value })}
                  placeholder="KrasForge/Basanos"
                  className="h-7 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xxs text-muted-foreground">Git Branch</span>
                <Input
                  value={bindingsDraft.git_branch ?? ''}
                  onChange={(e) => setBindingsDraft({ ...bindingsDraft, git_branch: e.target.value })}
                  placeholder="feat/cpg-v2"
                  className="h-7 font-mono text-xs"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-xxs text-muted-foreground">Audit Engagement</span>
                  <Input
                    value={bindingsDraft.basanos_engagement_id ?? ''}
                    onChange={(e) =>
                      setBindingsDraft({ ...bindingsDraft, basanos_engagement_id: e.target.value })
                    }
                    placeholder="ENG-2026-19"
                    className="h-7 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xxs text-muted-foreground">Hardware / Client ID</span>
                  <Input
                    value={bindingsDraft.morphe_design_id ?? bindingsDraft.client_id ?? ''}
                    onChange={(e) =>
                      setBindingsDraft({ ...bindingsDraft, morphe_design_id: e.target.value })
                    }
                    placeholder="SKY130-DMA / ACME"
                    className="h-7 font-mono text-xs"
                  />
                </label>
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={() => onUpdateBindings(mission.mission_id, bindingsDraft)}
              >
                Save bindings
              </Button>
            </div>
          </PopoverContent>
        </Popover>

        <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />

        {/* Pinned Tool Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {pinnedIds.slice(0, 6).map((pluginId) => {
            const meta = PLUGIN_BY_ID.get(pluginId);
            const label = meta ? displayPluginName(meta) : pluginId.split('.').pop() ?? pluginId;
            return (
              <button
                key={pluginId}
                type="button"
                data-testid={`pinned-tool-chip-${pluginId}`}
                onClick={() => onOpenToolWithContext(pluginId, mission)}
                className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-xxs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5"
              >
                <span>{label}</span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="open-tool-catalog-btn"
            onClick={() => setCatalogOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1 text-xxs font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Plus className="size-3" aria-hidden="true" />
            <span>Pin / Tools ({FOLDED_WORK_PLUGINS.length})</span>
          </button>
        </div>
      </div>

      {/* Categorized 72-Plugin Catalog Drawer (0 new plugins, ADR-0020 closed-world registry) */}
      {catalogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mission Tool Catalog"
          data-testid="tool-catalog-drawer"
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l border-border bg-background shadow-2xl">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Work Tool Catalog ({FOLDED_WORK_PLUGINS.length})
                </h2>
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close tool catalog"
                onClick={() => setCatalogOpen(false)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="space-y-2 border-b border-border p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                <Input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search folded plugins by name, capability, or pack…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setPackFilter('all')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-xxs font-medium transition-colors',
                    packFilter === 'all'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                  )}
                >
                  All ({FOLDED_WORK_PLUGINS.length})
                </button>
                {[...WORK_CATALOG_PACKS].map((pack) => (
                  <button
                    key={pack}
                    type="button"
                    onClick={() => setPackFilter(pack)}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-xxs font-medium transition-colors',
                      packFilter === pack
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {PACK_LABELS[pack] ?? pack}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto px-3 py-1">
              {filteredCatalog.map((plugin) => {
                const pinned = pinnedIds.includes(plugin.id);
                const pluginLabel = displayPluginName(plugin);
                const pluginTlp = plugin.tlp ?? plugin.custody?.default_tlp;
                return (
                  <div
                    key={plugin.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-foreground">{pluginLabel}</span>
                        <span className="rounded bg-surface-2 px-1.5 py-px text-xxs text-muted-foreground">
                          {PACK_LABELS[plugin.pack] ?? plugin.pack}
                        </span>
                        {pluginTlp && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-surface-2 px-1.5 py-px font-mono text-xxs text-muted-foreground">
                            <Shield className="size-2.5" />
                            {pluginTlp}
                          </span>
                        )}
                      </div>
                      {plugin.description && (
                        <p className="mt-0.5 line-clamp-1 text-xxs text-muted-foreground">
                          {plugin.description}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onOpenToolWithContext(plugin.id, mission);
                          setCatalogOpen(false);
                        }}
                        className="h-7 px-2 text-xxs"
                      >
                        Open with Context
                      </Button>
                      <Button
                        size="icon-sm"
                        variant={pinned ? 'secondary' : 'ghost'}
                        title={pinned ? 'Unpin from Mission' : 'Pin to Mission'}
                        aria-label={pinned ? `Unpin ${pluginLabel}` : `Pin ${pluginLabel}`}
                        onClick={() => onTogglePinTool(mission.mission_id, plugin.id)}
                      >
                        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Sticky breadcrumb bar pinned at the top of any workbench opened from a Mission (`UI-INV-07`).
 */
export function MissionContextBar({
  mission,
  onBackToOverview,
}: {
  mission: MissionEntityV1;
  onBackToOverview: () => void;
}) {
  const b = mission.resource_bindings ?? {};
  return (
    <div
      data-testid="mission-context-bar"
      className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-border bg-primary/5 px-4 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onBackToOverview}
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Back to {mission.mission_id} Overview (1)</span>
        </button>
        <span className="text-muted-foreground">·</span>
        <span className="truncate font-medium text-foreground">{mission.title}</span>
      </div>
      <div className="hidden items-center gap-2 font-mono text-xxs text-muted-foreground sm:flex">
        {b.repo_path && <span>{b.repo_path}</span>}
        {b.git_branch && <span>@{b.git_branch}</span>}
        {b.basanos_engagement_id && <span>{b.basanos_engagement_id}</span>}
        {b.morphe_design_id && <span>{b.morphe_design_id}</span>}
        {b.client_id && <span>{b.client_id}</span>}
      </div>
    </div>
  );
}
