import { Repeat } from 'lucide-react';
import { SubscriptionsView } from '../../../features/workspace/FinanceViews';
import type { PluginModule } from '../../../features/workspace/plugins/types';

/** Subscriptions & contracts, from the personal finance store (replaces the generic Subscriptions & Bills list). */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'finance-subscriptions', label: 'Subscriptions & contracts', icon: Repeat, order: 32, mode: 'wealth', component: SubscriptionsView });
  },
};
export default plugin;
