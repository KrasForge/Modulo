// The education tools (overview, courses, curriculum, study plan, assignments) share one store; they
// appear as a single "Courses" entry in Internalization. The other education views are nested under it
// (their routes still work), and this hub renders whichever one the route names, with tabs to switch.
import { cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { useOptionalPlugins } from './plugins/PluginProvider';
import { EducationAssignmentsView } from '../../packs/education/EducationAssignmentsView';
import { EducationCoreView } from '../../packs/education/EducationCoreView';
import { EducationCurriculumView } from '../../packs/education/EducationCurriculumView';
import { EducationDashboardView } from '../../packs/education/EducationDashboardView';
import { EducationStudyPlannerView } from '../../packs/education/EducationStudyPlannerView';

const TABS = [
  { id: 'education-dashboard', label: 'Overview', render: (props: WorkspaceViewProps) => <EducationDashboardView {...props} /> },
  { id: 'education-core', label: 'Courses', render: () => <EducationCoreView /> },
  { id: 'education-curriculum', label: 'Curriculum', render: () => <EducationCurriculumView /> },
  { id: 'education-study', label: 'Study plan', render: () => <EducationStudyPlannerView /> },
  { id: 'education-assignments', label: 'Assignments', render: () => <EducationAssignmentsView /> },
];

export function EducationHub(props: WorkspaceViewProps) {
  const plugins = useOptionalPlugins();
  const tabs = TABS.filter((tab) => tab.id === 'education-core' || !plugins || plugins.isEnabled(tab.id));
  const active = tabs.find((tab) => tab.id === props.currentView) ?? tabs.find((tab) => tab.id === 'education-core')!;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    {tabs.length > 1 && <nav aria-label="Courses sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-1.5">
      {tabs.map((tab) => <button key={tab.id} type="button" aria-current={tab.id === active.id ? 'page' : undefined} onClick={() => props.navigateView(tab.id)}
        className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors', tab.id === active.id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>{tab.label}</button>)}
    </nav>}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{active.render(props)}</div>
  </div>;
}
