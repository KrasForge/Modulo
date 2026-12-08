import { Compass, FlaskConical, HelpCircle, History, KanbanSquare } from 'lucide-react';
import { lazy, Suspense, type ComponentType } from 'react';
import type { PluginModule, WorkspaceViewProps } from '../types';

// Exploration's secondary views load when first opened.
const deferred = (load: () => Promise<{ default: ComponentType<WorkspaceViewProps> }>) => {
  const View = lazy(load);
  return (props: WorkspaceViewProps) => <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading…</p>}><View {...props} /></Suspense>;
};
const ExplorationHistoryView = deferred(() => import('./ExplorationHistoryView').then((module) => ({ default: module.ExplorationHistoryView })));
const ProblemBoardView = deferred(() => import('./ProblemBoardView').then((module) => ({ default: module.ProblemBoardView })));
const ExplorationQuestionsView = deferred(() => import('./ExplorationQuestionsView').then((module) => ({ default: module.ExplorationQuestionsView })));
import { NoesisIntakeView } from './NoesisIntakeView';
import { NoesisStageView } from './NoesisStageView';
import { NOESIS_STAGE_VIEWS } from './noesisStages';
import { ExploreNotePanel } from '../../ExploreButton';
import ResearchProjectsView from './ResearchProjectsView';

const noesisIntakePlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'information-intake', label: 'Explore', icon: Compass,
      order: 20, mode: 'research', section: 'Exploration', component: NoesisIntakeView });
    // Exploration's own views: past sessions (as a list or a map) and the question backlog.
    ctx.addView({ id: 'exploration-history', label: 'History', icon: History, order: 21, mode: 'research', section: 'Exploration', component: ExplorationHistoryView });
    ctx.addView({ id: 'exploration-questions', label: 'Questions', icon: HelpCircle, order: 22, mode: 'research', section: 'Exploration', component: ExplorationQuestionsView });
    ctx.addView({ id: 'deep-research-projects', label: 'Research projects', icon: FlaskConical,
      order: 15, mode: 'research', section: 'Deep Research', component: ResearchProjectsView });
    ctx.addNotePanel({ id: 'explore-note', title: 'Explore', order: 40, component: ExploreNotePanel });
    // Problem-Solving: every open and resolved problem, next to "Solve a problem".
    ctx.addView({ id: 'problem-board', label: 'Problems', icon: KanbanSquare, order: 29, mode: 'research', section: 'Problem-Solving', component: ProblemBoardView });
    // Each remaining Noesis mode sits in its own Knowledge stage.
    NOESIS_STAGE_VIEWS.forEach((view, index) => ctx.addView({ id: view.id, label: view.label, icon: view.icon,
      order: 30 + index, mode: 'research', section: view.section, component: () => <NoesisStageView stage={view.stage} /> }));
  },
};

export default noesisIntakePlugin;
