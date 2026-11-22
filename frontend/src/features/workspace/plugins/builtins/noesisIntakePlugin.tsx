import { Compass, FlaskConical } from 'lucide-react';
import type { PluginModule } from '../types';
import { NoesisIntakeView } from './NoesisIntakeView';
import { NoesisStageView } from './NoesisStageView';
import { NOESIS_STAGE_VIEWS } from './noesisStages';
import { ExploreNotePanel } from '../../ExploreButton';
import ResearchProjectsView from './ResearchProjectsView';

const noesisIntakePlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'information-intake', label: 'Explore', icon: Compass,
      order: 20, mode: 'research', section: 'Exploration', component: NoesisIntakeView });
    ctx.addView({ id: 'deep-research-projects', label: 'Research projects', icon: FlaskConical,
      order: 15, mode: 'research', section: 'Deep Research', component: ResearchProjectsView });
    ctx.addNotePanel({ id: 'explore-note', title: 'Explore', order: 40, component: ExploreNotePanel });
    // Each remaining Noesis mode sits in its own Knowledge stage.
    NOESIS_STAGE_VIEWS.forEach((view, index) => ctx.addView({ id: view.id, label: view.label, icon: view.icon,
      order: 30 + index, mode: 'research', section: view.section, component: () => <NoesisStageView stage={view.stage} /> }));
  },
};

export default noesisIntakePlugin;
