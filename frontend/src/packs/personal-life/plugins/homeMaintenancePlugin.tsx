import { Gauge, IdCard, KeyRound, ShoppingBasket, Siren, Wrench } from 'lucide-react';
import { DocumentsView, EmergencyView, HousingView, MaintenanceView, MetersView, SuppliesView } from '../../../features/workspace/HouseholdViews';
import type { PluginModule } from '../../../features/workspace/plugins/types';

/**
 * The household tabs (one store, `household/data`). `home-maintenance` keeps
 * its route; Documents & IDs is placed under Security & Identity.
 */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'home-maintenance', label: 'Maintenance', icon: Wrench, order: 50, mode: 'life', component: MaintenanceView });
    ctx.addView({ id: 'home-meters', label: 'Meters & utilities', icon: Gauge, order: 52, mode: 'life', component: MetersView });
    ctx.addView({ id: 'home-housing', label: 'Housing', icon: KeyRound, order: 53, mode: 'life', component: HousingView });
    ctx.addView({ id: 'home-supplies', label: 'Supplies', icon: ShoppingBasket, order: 54, mode: 'life', component: SuppliesView });
    ctx.addView({ id: 'home-emergency', label: 'Emergency sheet', icon: Siren, order: 55, mode: 'life', component: EmergencyView });
    ctx.addView({ id: 'home-documents', label: 'Documents & IDs', icon: IdCard, order: 5, mode: 'life', component: DocumentsView });
  },
};
export default plugin;
