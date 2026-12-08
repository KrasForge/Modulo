import { PackageSearch } from 'lucide-react';
import { InventoryView } from '../../../features/workspace/HouseholdViews';
import type { PluginModule } from '../../../features/workspace/plugins/types';

/** Searchable household inventory with warranties and insured value (household store). */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'home-inventory', label: 'Inventory', icon: PackageSearch, order: 51, mode: 'life', component: InventoryView });
  },
};
export default plugin;
