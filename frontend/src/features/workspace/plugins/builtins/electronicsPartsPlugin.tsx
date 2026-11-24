import { Cpu, ShoppingCart } from 'lucide-react';
import { ElectronicsPartsView } from '../../ElectronicsWorkbenchViews';
import { BomOrdersView } from '../../ElectronicsProViews';
import type { PluginModule } from '../types';
const plugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'electronics-parts', label: 'Parts & BOM', icon: Cpu, order: 30, mode: 'electronics', component: ElectronicsPartsView }); ctx.addView({ id: 'electronics-orders', label: 'BOM & orders', icon: ShoppingCart, order: 35, mode: 'electronics', component: BomOrdersView }); } };
export default plugin;
