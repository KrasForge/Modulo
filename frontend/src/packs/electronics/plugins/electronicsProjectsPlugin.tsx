import { CircuitBoard, GitBranch } from 'lucide-react';
import { ElectronicsProjectsView } from '../ElectronicsWorkbenchViews';
import { PcbRevisionsView } from '../../../features/workspace/ElectronicsProViews';
import type { PluginModule } from '../../../features/workspace/plugins/types';
const plugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'electronics-projects', label: 'Electronics projects', icon: CircuitBoard, order: 20, mode: 'electronics', component: ElectronicsProjectsView }); ctx.addView({ id: 'electronics-boards', label: 'PCB revisions', icon: GitBranch, order: 25, mode: 'electronics', component: PcbRevisionsView }); } };
export default plugin;
