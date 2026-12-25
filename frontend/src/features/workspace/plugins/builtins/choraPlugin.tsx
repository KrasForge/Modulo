// Simulations: Chora's models, runs, recordings, and signed chora.receipt-v1 envelope blocks.
import { Waves } from 'lucide-react';
import { SimEnvelopeBlock } from '../../../chora/SimEnvelopeBlock';
import { SimulationsView } from '../../../chora/SimulationsView';
import type { PluginModule } from '../types';

const choraPlugin: PluginModule = {
  activate(ctx) {
    ctx.addNoteFence({ language: 'chora-sim-envelope', component: SimEnvelopeBlock });
    ctx.addNoteFence({ language: 'chora-receipt', component: SimEnvelopeBlock });
    ctx.addView({ id: 'simulations', label: 'Simulations', icon: Waves, order: 72, mode: 'knowledge-tools', section: 'Analysis', component: SimulationsView });
  },
};

export default choraPlugin;
