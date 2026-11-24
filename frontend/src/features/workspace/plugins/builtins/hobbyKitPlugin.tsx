import { HobbyKitView } from '../../HobbyKitView';
import { HOBBY_KITS, STACK_SECTION_IDS, hobbyKit } from '../../hobbyKits';
import type { PluginModule, WorkspaceViewProps } from '../types';

/** The plugin for one hobby: a tab under its stack's heading in Hobbies. */
export function kitPlugin(kitId: string): PluginModule {
  const kit = hobbyKit(kitId);
  if (!kit) throw new Error(`Unknown hobby kit: ${kitId}`);
  const order = 100 + HOBBY_KITS.indexOf(kit);
  const component = (props: WorkspaceViewProps) => <HobbyKitView kitId={kitId} {...props} />;
  return { activate(ctx) { ctx.addView({ id: kit.id, label: kit.title, icon: kit.icon, order, mode: STACK_SECTION_IDS[kit.stack], component }); } };
}
