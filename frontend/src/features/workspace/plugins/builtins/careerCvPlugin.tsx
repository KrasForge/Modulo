import { FileUser } from 'lucide-react';
import { CvView } from '../../CvView';
import type { PluginModule } from '../types';

/**
 * Career → CV: the career-portfolio collection laid out as a printable CV page
 * (header, Experience, Education, Skills, …). Entries stay in the
 * career-portfolio life collection; "All entries" opens the generic editor.
 */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'career-portfolio', label: 'CV', icon: FileUser, order: 20, mode: 'career', component: CvView });
  },
};
export default plugin;
