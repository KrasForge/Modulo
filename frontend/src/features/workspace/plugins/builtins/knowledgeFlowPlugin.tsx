import { Activity, BookOpenCheck, MessageSquareQuote, Plug, Waypoints, Workflow } from 'lucide-react';
import type { PluginModule } from '../types';
import { BrowserExtensionView } from '../../BrowserExtensionView';
import { KnowledgeFlowView } from '../../KnowledgeFlowView';
import { TopicThreadsView } from '../../TopicThreadsView';
import { SourceCheckNotePanel } from '../../SourceCheckNotePanel';
import { SourceSignalView } from '../../awareness/SourceSignalView';
import { LiteratureView } from '../../LiteratureView';
import { ReviewCommentsView } from '../../ReviewCommentsView';
import { CitationsNotePanel } from '../../CitationsNotePanel';

// Owns the knowledge-flow state namespace (handoffs between stages, extension captures, flow status).
const knowledgeFlowPlugin: PluginModule = {
  activate(ctx) {
    // The Knowledge home: the stage diagram with what waits, moves and is stuck.
    ctx.addView({ id: 'knowledge-flow', label: 'Knowledge flow', icon: Workflow, order: 1, mode: 'knowledge-tools', section: 'Notes', component: KnowledgeFlowView });
    // Iteration: follow one topic through every stage it passed.
    ctx.addView({ id: 'topic-threads', label: 'Topic threads', icon: Waypoints, order: 5, mode: 'research', section: 'Iteration', component: TopicThreadsView });
    // Creation: flag factual sentences in a draft that have no source behind them.
    ctx.addNotePanel({ id: 'source-check', title: 'Source check', order: 35, component: SourceCheckNotePanel });
    // Academic work: literature search and screening (Deep Research), reviewer comments (Iteration),
    // and the citations of a draft with bibliography export and a pre-submission check (Creation).
    ctx.addView({ id: 'literature-search', label: 'Literature', icon: BookOpenCheck, order: 16, mode: 'research', section: 'Deep Research', component: LiteratureView });
    ctx.addView({ id: 'review-comments', label: 'Reviewer comments', icon: MessageSquareQuote, order: 6, mode: 'research', section: 'Iteration', component: ReviewCommentsView });
    ctx.addNotePanel({ id: 'citations', title: 'Citations', order: 34, component: CitationsNotePanel });
    ctx.addView({ id: 'source-signal', label: 'Source signal', icon: Activity, order: 85, mode: 'research', section: 'Awareness', component: SourceSignalView });
    ctx.addView({ id: 'browser-extension', label: 'Browser extension', icon: Plug, order: 90, mode: 'research', section: 'Awareness', component: BrowserExtensionView });
  },
};
export default knowledgeFlowPlugin;
