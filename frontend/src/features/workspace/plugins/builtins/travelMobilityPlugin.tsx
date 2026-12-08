import type { PluginModule } from '../types';
import { collectionPlugin, dashboardPlugin } from '../../../../packs/domain-collections/plugins/domainPackPlugins';
import travelPlanner from '../../../../packs/personal-life/plugins/travelPlannerPlugin';

// Travel & Mobility as one installable plugin. The tabs keep the view ids of the five plugins it
// replaced, so routes, placement and the stored collections (keyed by those ids) are unchanged.
const parts: PluginModule[] = [
  travelPlanner,
  collectionPlugin('mobility-vehicles', 'mobility', 20),
  collectionPlugin('mobility-operations', 'mobility', 30),
  collectionPlugin('mobility-documents', 'mobility', 40),
  dashboardPlugin('mobility'),
];

const plugin: PluginModule = {
  async activate(ctx) { for (const part of parts) await part.activate(ctx); },
};
export default plugin;
