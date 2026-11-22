import { Plug, Workflow } from 'lucide-react';
import type { PluginModule } from '../types';
import { BrowserExtensionView } from '../../BrowserExtensionView';
import { KnowledgeFlowView } from '../../KnowledgeFlowView';

// Owns the knowledge-flow state namespace (handoffs between stages, extension captures, flow status).
const knowledgeFlowPlugin: PluginModule = {
  activate(ctx) {
    // The Knowledge home: the stage diagram with what waits, moves and is stuck.
    ctx.addView({ id: 'knowledge-flow', label: 'Knowledge flow', icon: Workflow, order: 1, mode: 'knowledge-tools', section: 'Notes', component: KnowledgeFlowView });
    ctx.addView({ id: 'browser-extension', label: 'Browser extension', icon: Plug, order: 90, mode: 'research', section: 'Awareness', component: BrowserExtensionView });
  },
};
export default knowledgeFlowPlugin;
