import { Activity, Plug, Waypoints, Workflow } from 'lucide-react';
import type { PluginModule } from '../types';
import { BrowserExtensionView } from '../../BrowserExtensionView';
import { KnowledgeFlowView } from '../../KnowledgeFlowView';
import { TopicThreadsView } from '../../TopicThreadsView';
import { SourceCheckNotePanel } from '../../SourceCheckNotePanel';
import { SourceSignalView } from '../../awareness/SourceSignalView';

// Owns the knowledge-flow state namespace (handoffs between stages, extension captures, flow status).
const knowledgeFlowPlugin: PluginModule = {
  activate(ctx) {
    // The Knowledge home: the stage diagram with what waits, moves and is stuck.
    ctx.addView({ id: 'knowledge-flow', label: 'Knowledge flow', icon: Workflow, order: 1, mode: 'knowledge-tools', section: 'Notes', component: KnowledgeFlowView });
    // Iteration: follow one topic through every stage it passed.
    ctx.addView({ id: 'topic-threads', label: 'Topic threads', icon: Waypoints, order: 5, mode: 'research', section: 'Iteration', component: TopicThreadsView });
    // Creation: flag factual sentences in a draft that have no source behind them.
    ctx.addNotePanel({ id: 'source-check', title: 'Source check', order: 35, component: SourceCheckNotePanel });
    ctx.addView({ id: 'source-signal', label: 'Source signal', icon: Activity, order: 85, mode: 'research', section: 'Awareness', component: SourceSignalView });
    ctx.addView({ id: 'browser-extension', label: 'Browser extension', icon: Plug, order: 90, mode: 'research', section: 'Awareness', component: BrowserExtensionView });
  },
};
export default knowledgeFlowPlugin;
