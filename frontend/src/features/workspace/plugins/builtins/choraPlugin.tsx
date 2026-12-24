// Simulations: Chora's models, runs and recordings.
import { Waves } from 'lucide-react';
import { SimulationsView } from '../../../chora/SimulationsView';
import type { PluginModule } from '../types';

const choraPlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'simulations', label: 'Simulations', icon: Waves, order: 72, mode: 'knowledge-tools', section: 'Analysis', component: SimulationsView });
  },
};

export default choraPlugin;
