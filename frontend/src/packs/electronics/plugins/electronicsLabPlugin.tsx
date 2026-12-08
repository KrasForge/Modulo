import { Cpu, FlaskConical } from 'lucide-react';
import { ElectronicsLabView } from '../ElectronicsWorkbenchViews';
import { FpgaBuildsView } from '../../../features/workspace/ElectronicsProViews';
import type { PluginModule } from '../../../features/workspace/plugins/types';
const plugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'electronics-lab', label: 'Build & Test', icon: FlaskConical, order: 40, mode: 'electronics', component: ElectronicsLabView }); ctx.addView({ id: 'electronics-fpga', label: 'FPGA builds', icon: Cpu, order: 45, mode: 'electronics', component: FpgaBuildsView }); } };
export default plugin;
