// Questions: the curiosity backlog on its own page. Explore opens Explore with the question filled in.
import { HelpCircle } from 'lucide-react';
import type { WorkspaceViewProps } from '../types';
import { ToolPage } from '../../workspaceTools/ToolPage';
import { exploreRoute } from '../../explore';
import { CuriosityBacklog } from './ExplorationExtras';

export function ExplorationQuestionsView({ navigateView }: WorkspaceViewProps) {
  return <ToolPage title="Questions" icon={HelpCircle} description="Things you want to look into someday. Pick one when you start an Exploration.">
    <div className="mx-auto max-w-3xl"><CuriosityBacklog draft="" onExplore={(question) => navigateView(exploreRoute(question))} /></div>
  </ToolPage>;
}
