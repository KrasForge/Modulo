import { FileUser, ListChecks } from 'lucide-react';
import { CvView } from '../../CvView';
import { CareerRecordsView } from '../../CareerRecordsView';
import type { PluginModule } from '../types';

/**
 * Career → CV: the career-portfolio collection laid out as a printable CV page
 * (header, Experience, Education, Skills, …). Entries stay in the
 * career-portfolio life collection; "All entries" opens the generic editor.
 * There can be several CVs. Career → Records shows which record is on which.
 */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'career-portfolio', label: 'CV', icon: FileUser, order: 20, mode: 'career', component: CvView });
    ctx.addView({ id: 'career-records', label: 'Records', icon: ListChecks, order: 21, mode: 'career', component: CareerRecordsView });
  },
};
export default plugin;
