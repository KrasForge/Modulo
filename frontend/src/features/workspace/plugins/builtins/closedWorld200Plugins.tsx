import { DataTypes, type NodeDescriptor } from '../../../blueprint/nodeModel';
import { closedWorldPluginDefinition } from '../../closedWorld200Plugins';
import { ClosedWorldPluginView } from '../../ClosedWorldPluginView';
import type { PluginModule, WorkspaceViewProps } from '../types';

/**
 * Lazy plugin factory for all 200 canonical ADR-0020 closed-world plugins (#001–#200).
 * Each plugin mounts into its canonical 6-Hub / Settings destination, owns a durable
 * owner-scoped collection in PostgreSQL plugin_state, and registers any declared
 * workflow blueprint nodes.
 */
export function closedWorld200Plugin(pluginId: string): PluginModule {
  const definition = closedWorldPluginDefinition(pluginId);
  if (!definition) throw new Error(`Unknown closed-world plugin: ${pluginId}`);

  const view = (workspace: WorkspaceViewProps) => (
    <ClosedWorldPluginView definition={definition} workspace={workspace} />
  );

  return {
    activate(ctx) {
      ctx.addView({
        id: definition.id,
        label: definition.shortLabel,
        icon: definition.icon,
        order: definition.order,
        mode: definition.mode,
        section: definition.section,
        parentViewId: definition.parentViewId,
        commands: [
          {
            verb: `Open ${definition.shortLabel}`,
            does: 'open',
          },
        ],
        component: view,
      });

      for (const nodeType of definition.surfaces.workflow_nodes) {
        const descriptor: NodeDescriptor = {
          type: nodeType,
          version: 1,
          category: 'action',
          title: definition.shortLabel,
          description: definition.description,
          execIn: true,
          execOut: ['then'],
          inputs: [
            { id: 'payload', name: 'Payload', type: DataTypes.Any, description: `Input payload for ${definition.id}` },
          ],
          outputs: [
            { id: 'result', name: 'Result', type: DataTypes.Any, description: `Structured output from ${definition.id}` },
          ],
          capability: definition.custody.requires_ed25519_signature ? 'ed25519.sign' : undefined,
        };
        ctx.addBlueprintNode(descriptor);
      }
    },
  };
}
