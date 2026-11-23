import { BookOpenCheck, Eye, FlaskConical, GraduationCap, MessageSquareQuote, Plug, Repeat, Waypoints, Workflow } from 'lucide-react';
import type { PluginModule } from '../types';
import { BrowserExtensionView } from '../../BrowserExtensionView';
import { KnowledgeFlowView } from '../../KnowledgeFlowView';
import { TopicThreadsView } from '../../TopicThreadsView';
import { SourceCheckNotePanel } from '../../SourceCheckNotePanel';
import { LiteratureView } from '../../LiteratureView';
import { ReviewCommentsView } from '../../ReviewCommentsView';
import { CitationsNotePanel } from '../../CitationsNotePanel';
import { lazy, Suspense, type ComponentType } from 'react';
import type { WorkspaceViewProps } from '../types';

const deferred = (load: () => Promise<{ default: ComponentType<WorkspaceViewProps> }>) => {
  const View = lazy(load);
  return (props: WorkspaceViewProps) => <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading…</p>}><View {...props} /></Suspense>;
};
const AnalysisDecisionsView = deferred(() => import('../../AnalysisDecisionsView').then((module) => ({ default: module.AnalysisDecisionsView })));
const PersonalCurriculumView = deferred(() => import('../../PersonalCurriculumView').then((module) => ({ default: module.PersonalCurriculumView })));
const WatchedPagesView = deferred(() => import('../../WatchedPagesView').then((module) => ({ default: module.WatchedPagesView })));
const RecurringProblemsView = deferred(() => import('../../RecurringProblemsView').then((module) => ({ default: module.RecurringProblemsView })));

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
    // Decision Support: method choices of a research project, logged as they are made.
    ctx.addView({ id: 'analysis-decisions', label: 'Analysis decisions', icon: FlaskConical, order: 45, mode: 'research', section: 'Decision Support', component: AnalysisDecisionsView });
    // Iteration: root causes of resolved problems that keep coming back.
    ctx.addView({ id: 'recurring-problems', label: 'Recurring problems', icon: Repeat, order: 7, mode: 'research', section: 'Iteration', component: RecurringProblemsView });
    // Internalization: self-designed learning tracks (units, resources, key questions → flashcards).
    ctx.addView({ id: 'personal-curriculum', label: 'Personal curriculum', icon: GraduationCap, order: 3, mode: 'research', section: 'Internalization', component: PersonalCurriculumView });
    // Awareness: pages checked for changes (split from Bookmarks & Read Later, which moved to Exploration).
    ctx.addView({ id: 'watched-pages', label: 'Watched pages', icon: Eye, order: 60, mode: 'research', section: 'Awareness', component: WatchedPagesView });
    ctx.addView({ id: 'browser-extension', label: 'Browser extension', icon: Plug, order: 90, mode: 'research', section: 'Maintenance', component: BrowserExtensionView });
  },
};
export default knowledgeFlowPlugin;
