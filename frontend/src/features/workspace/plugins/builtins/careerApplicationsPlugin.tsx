import { UserRoundSearch } from 'lucide-react';
import { JobApplicationsView } from '../../JobApplicationsView';
import type { PluginModule } from '../types';

/**
 * Career → Applications: vacancies with their URL, pipeline stage, and the CV
 * and Anschreiben sent for each (career-applications store). Keeps the former
 * Applications & Interviews collection id so the install and routes still work;
 * that collection was empty when it was replaced (2026-11-28).
 */
const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'career-opportunities', label: 'Applications', icon: UserRoundSearch, order: 30, mode: 'career', component: JobApplicationsView });
  },
};
export default plugin;
