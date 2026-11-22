import { GraduationCap } from 'lucide-react';
import type { PluginModule } from '../types';
import { EducationHub } from '../../EducationTabs';

const plugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'education-core', label: 'Courses', icon: GraduationCap, order: 40, mode: 'education', component: EducationHub }); } };
export default plugin;
