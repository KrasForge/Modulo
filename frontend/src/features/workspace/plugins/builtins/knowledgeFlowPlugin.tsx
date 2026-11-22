import { Plug } from 'lucide-react';
import type { PluginModule } from '../types';
import { BrowserExtensionView } from '../../BrowserExtensionView';

// Owns the knowledge-flow state namespace (handoffs between stages, extension captures, flow status).
const knowledgeFlowPlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'browser-extension', label: 'Browser extension', icon: Plug, order: 90, mode: 'research', section: 'Awareness', component: BrowserExtensionView });
  },
};
export default knowledgeFlowPlugin;
