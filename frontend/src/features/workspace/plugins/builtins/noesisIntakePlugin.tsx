import { BookOpenText, Compass, FlaskConical, HelpCircle, KanbanSquare, Map as MapIcon } from 'lucide-react';
import { lazy, Suspense, type ComponentType } from 'react';
import type { PluginModule, WorkspaceViewProps } from '../types';

// Exploration's secondary views (and the graph layout library) load when first opened.
const deferred = (load: () => Promise<{ default: ComponentType<WorkspaceViewProps> }>) => {
  const View = lazy(load);
  return (props: WorkspaceViewProps) => <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading…</p>}><View {...props} /></Suspense>;
};
const ExplorationMapView = deferred(() => import('./ExplorationMapView').then((module) => ({ default: module.ExplorationMapView })));
const ExplorationLogView = deferred(() => import('./ExplorationLogView').then((module) => ({ default: module.ExplorationLogView })));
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
    // Exploration's own views: the trail map (questions → pages across sessions), the log and the question backlog.
    ctx.addView({ id: 'exploration-map', label: 'Trail map', icon: MapIcon, order: 21, mode: 'research', section: 'Exploration', component: ExplorationMapView });
    ctx.addView({ id: 'exploration-log', label: 'Exploration log', icon: BookOpenText, order: 22, mode: 'research', section: 'Exploration', component: ExplorationLogView });
    ctx.addView({ id: 'exploration-questions', label: 'Questions', icon: HelpCircle, order: 23, mode: 'research', section: 'Exploration', component: ExplorationQuestionsView });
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
