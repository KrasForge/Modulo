import { ArrowUpRight, Cpu, KeyRound, Lock, Radio, ShieldCheck, Workflow } from 'lucide-react';
import { Badge, Button } from '@/ui';
import { LifeCollectionView } from './LifeCollectionView';
import type { ClosedWorldPluginDefinition } from './closedWorld200Plugins';
import type { WorkspaceViewProps } from './plugins/types';

export interface ClosedWorldPluginViewProps {
  definition: ClosedWorldPluginDefinition;
  workspace?: WorkspaceViewProps;
}

function runtimeLabel(definition: ClosedWorldPluginDefinition): string {
  const { plugin_type, wasm_fuel_limit, external_nats_subject_prefix } = definition.runtime;
  if (plugin_type === 'WASM_SANDBOX') {
    return wasm_fuel_limit ? `WASM_SANDBOX · ${wasm_fuel_limit.toLocaleString()} fuel` : 'WASM_SANDBOX';
  }
  if (plugin_type === 'EXTERNAL') {
    return external_nats_subject_prefix ? `EXTERNAL · ${external_nats_subject_prefix}` : 'EXTERNAL';
  }
  return 'INTERNAL';
}

export function ClosedWorldPluginView({ definition, workspace }: ClosedWorldPluginViewProps) {
  const Icon = definition.icon;
  const isRed = definition.custody.default_tlp === 'TLP:RED';

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background" data-testid={`cw-plugin-${definition.id}`}>
      <header className="shrink-0 border-b border-border bg-muted/15 px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex size-6 items-center justify-center rounded-md border border-border bg-background text-foreground">
                <Icon className="size-3.5" />
              </span>
              <h2 className="text-sm font-semibold tracking-tight text-foreground">{definition.name}</h2>
              <Badge variant="outline" className="max-w-full whitespace-normal break-all font-mono text-xxs">
                {definition.id}
              </Badge>
              <Badge
                variant={isRed ? 'destructive' : 'secondary'}
                className="text-xxs"
              >
                <ShieldCheck className="mr-1 size-3" />
                {definition.custody.default_tlp}
              </Badge>
              <Badge variant="secondary" className="max-w-full whitespace-normal break-all font-mono text-xxs">
                <Cpu className="mr-1 size-3 shrink-0" />
                {runtimeLabel(definition)}
              </Badge>
              {definition.custody.requires_ed25519_signature && (
                <Badge variant="outline" className="text-xxs">
                  <KeyRound className="mr-1 size-3" />
                  Ed25519 Signer Required
                </Badge>
              )}
              {!definition.custody.allow_cloud_llm && (
                <Badge variant="outline" className="text-xxs">
                  <Lock className="mr-1 size-3" />
                  No Cloud LLM
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{definition.description}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xxs text-muted-foreground">
              <span>Pack: <strong className="font-medium text-foreground">{definition.packLabel}</strong></span>
              <span>Role: <code className="font-mono">{definition.custody.role}</code></span>
              <span>Enclaves: <code className="font-mono">{definition.custody.allowed_enclaves.join(', ')}</code></span>
              <span>Surfaces: <code className="font-mono">{definition.surfaces.declared.join(', ')}</code></span>
              {definition.surfaces.workflow_nodes.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Workflow className="size-3" />
                  <code className="font-mono">{definition.surfaces.workflow_nodes.join(', ')}</code>
                </span>
              )}
              {definition.surfaces.mcp_tools.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Radio className="size-3" />
                  <code className="font-mono">{definition.surfaces.mcp_tools.join(', ')}</code>
                </span>
              )}
            </div>
          </div>
          {workspace && definition.companionViewId && definition.companionViewId !== 'governance-cockpit' && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 text-xs"
              onClick={() => workspace.navigateView(definition.companionViewId!)}
            >
              Open Companion View
              <ArrowUpRight className="ml-1 size-3.5" />
            </Button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <LifeCollectionView config={definition.config} />
      </div>
    </div>
  );
}
