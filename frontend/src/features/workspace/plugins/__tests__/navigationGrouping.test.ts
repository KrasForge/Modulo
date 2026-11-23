import { PLUGINS } from '../../plugins';
import { replaceRetiredInstallations } from '../installationState';
import { beforeEach, describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog';
import { activeModes, hubTabs, sidebarViews, viewSectionLabel, modeInfo, canonicalMode, placedMode, HUB_SECTIONS } from '../modes';
import { PluginRuntime } from '../runtime';

beforeEach(() => localStorage.clear());

describe('installed-plugin navigation grouping', () => {
  it('replaces retired local research installations with the Noesis Information Intake', async () => {
    const records = replaceRetiredInstallations([
      { id: 'research-workflow-engine', enabled: false },
      { id: 'decision-cases', enabled: true },
      { id: 'information-workbench', enabled: false },
    ]);
    expect(records).toEqual([{ id: 'information-intake', enabled: true }]);
    const runtime = new PluginRuntime(CATALOG, undefined, {
      load: () => records as { id: string; enabled: boolean }[],
      save: async () => {},
    });
    await runtime.init();
    expect(runtime.isActive('information-intake')).toBe(true);
    expect(runtime.contributions().views.some(view => view.id.startsWith('research-'))).toBe(false);
    await runtime.dispose();
  });

  it('keeps the main rail compact when the entire catalog is installed', async () => {
    const runtime = new PluginRuntime(CATALOG);
    await runtime.init();
    for (const plugin of CATALOG) await runtime.install(plugin.id);

    const views = runtime.contributions().views;
    expect(sidebarViews(views)).toEqual([]);
    expect(activeModes(views).map((mode) => mode.id)).toEqual([
      'knowledge',
      'productivity',
      'health',
      'money',
      'life',
      'media',
      'hobbies',
      'work',
      'tools',
    ]);
    expect(modeInfo('knowledge')?.label).toBe('Knowledge');
    const researchTabs = hubTabs(views, 'research');
    const separateIds = ['knowledge-flow', 'notes', 'tags', 'saved-searches'];
    expect(researchTabs.slice(0, 4).map(view => view.id)).toEqual(separateIds);
    expect(researchTabs.slice(0, 4).map(viewSectionLabel)).toEqual(separateIds.map(() => 'Notes & Tools'));
    expect(modeInfo('knowledge-tools')?.id).toBe('knowledge');
    for (const [id, section] of [
      ['daily-briefing', 'Awareness'],
      ['topic-watchlists', 'Awareness'],
      ['newsletter-inbox', 'Awareness'],
      ['information-intake', 'Exploration'],
      ['exploration-map', 'Exploration'],
      ['exploration-log', 'Exploration'],
      ['exploration-questions', 'Exploration'],
      ['graph', 'Notes & Tools'],
      ['canvas', 'Notes & Tools'],
      ['noesis-decision', 'Decision Support'],
      ['noesis-problem', 'Problem-Solving'],
      ['noesis-playbooks', 'Externalization'],
      ['personal-sops', 'Externalization'],
      ['project-workspaces', 'Creation'],
      ['noesis-practice', 'Internalization'],
      ['noesis-creation', 'Creation'],
      ['noesis-maintenance', 'Maintenance'],
      ['noesis-iteration', 'Iteration'],
      ['decision-journal', 'Decision Support'],
      ['executable-runbooks', 'Externalization'],
      ['timeline', 'Maintenance'],
      ['feeds-reading-inbox', 'Awareness'],
      ['education-core', 'Internalization'],
      ['flashcards-spaced-repetition', 'Internalization'],
      ['evidence-library', 'Deep Research'],
      ['evidence-reproducibility', 'Deep Research'],
    ]) {
      const tab = researchTabs.find((view) => view.id === id);
      expect(tab, `${id} should be directly accessible`).toBeDefined();
      expect(viewSectionLabel(tab!)).toBe(section);
    }
    // Cover every installed contribution, including views nested under a
    // workflow overview, so new plugins cannot restore the old groupings.
    const workflowStages = HUB_SECTIONS.knowledge.map((stage) => stage.label);
    for (const view of views.filter((view) => { const mode = placedMode(view); return mode && canonicalMode(mode) === 'knowledge'; })) {
      expect(workflowStages, `${view.id} must belong to a workflow stage`).toContain(viewSectionLabel(view));
    }
    expect(workflowStages).toEqual(['Notes & Tools', 'Awareness', 'Exploration', 'Deep Research', 'Decision Support',
      'Problem-Solving', 'Creation', 'Externalization', 'Internalization', 'Iteration', 'Maintenance']);
    expect(views.some(view => ['research-overview', 'research-signals', 'information-dashboard'].includes(view.id))).toBe(false);
    expect(PLUGINS.some(plugin => ['research-workflow-engine', 'information-dashboard'].includes(plugin.id))).toBe(false);
    expect(workflowStages).not.toContain('Notes');
    expect(workflowStages).not.toContain('Organize');
    const sections = researchTabs.map(viewSectionLabel).filter(Boolean);
    expect(sections).not.toContain('Research Workflow');
    // Each stage is one contiguous group on desktop and in the phone menu.
    const headings = sections.filter((section, index) => section !== sections[index - 1]);
    expect(headings.length).toBe(new Set(headings).size);
    const planningTabs = hubTabs(views, 'productivity');
    expect(planningTabs.some((view) => view.id === 'calendar')).toBe(false);
    expect(planningTabs.find((view) => view.id === 'planner')?.label).toBe('Planner & Calendar');

    // Per-type media views fold into one tab per family; their routes stay addressable.
    expect(hubTabs(views, 'media').map((view) => view.id)).toEqual([
      'media-library',
      'media-diary-reviews',
      'lists-rankings',
      'metadata-artwork-resolver',
      'media-family-written',
      'media-family-seen',
      'media-family-watched',
      'media-family-listened',
      'media-family-spoken',
      'media-family-played',
      'media-family-live',
    ]);
    expect(views.find((view) => view.id === 'media-courses')?.parentViewId).toBe('media-family-watched');

    const dailyLifeSections = hubTabs(views, 'life')
      .filter((view) => view.mode === 'life')
      .map(viewSectionLabel)
      .filter((section, index, sections) => section && section !== sections[index - 1]);
    expect(dailyLifeSections).toEqual(['Home']);
    // Home holds household and wardrobe only; people, places and trips sit in Planning, security posture in Tools.
    const sectionsOf = (hub: string) => hubTabs(views, hub).map(viewSectionLabel)
      .filter((section, index, sections) => section && section !== sections[index - 1]);
    expect(sectionsOf('life')).toEqual(['Home', 'Wardrobe & Style']);
    expect(sectionsOf('productivity')).toEqual(['Planning', 'People & Places', 'Travel & Mobility']);
    expect(hubTabs(views, 'health').map((view) => view.label)).toEqual(['Routines', 'Meals', 'Workouts', 'Measurements', 'Medications', 'Symptoms', 'Appointments', 'Health profile', 'Care items']);
    expect(hubTabs(views, 'money').map((view) => view.label)).toEqual(['Net worth', 'Transactions', 'Budget', 'Subscriptions & contracts', 'Investments', 'Savings goals', 'Tax & business', 'Wishlist']);
    expect(hubTabs(views, 'life').some((view) => view.id === 'hobby-studio')).toBe(false);
    expect(hubTabs(views, 'productivity').some((view) => ['life-os-review', 'para-review'].includes(view.id))).toBe(false);
    // Section dashboards leave the navigation; their routes stay addressable.
    for (const mode of activeModes(views)) {
      expect(hubTabs(views, mode.id).filter((view) => view.label === 'Dashboard').map((view) => view.id), mode.id).toEqual([]);
    }
    expect(views.some((view) => view.id === 'para-dashboard')).toBe(true);
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'career').map((view) => view.label))
      .toEqual(['CV', 'Portfolio', 'Profiles', 'Opportunities']);
    // Planning and PARA are one list in one section, followed by People & Places and Travel & Mobility;
    // Capture and Focus live in the Planner toolbar, archived records under each list.
    expect(hubTabs(views, 'productivity').map((view) => [viewSectionLabel(view), view.id])).toEqual([
      ...['planner', 'para-tasks', 'para-projects', 'para-areas', 'para-goals', 'para-resources', 'journal-reflection']
        .map((id) => ['Planning', id]),
      ...['personal-crm', 'places-library'].map((id) => ['People & Places', id]),
      ...['mobility-vehicles', 'mobility-operations', 'mobility-documents', 'travel-planner'].map((id) => ['Travel & Mobility', id]),
    ]);
    expect(views.find((view) => view.id === 'focus')?.parentViewId).toBe('planner');
    for (const id of ['para-capture', 'para-archive', 'focus']) expect(views.some((view) => view.id === id), id).toBe(true);
    // Reminders fold into Planner & Calendar, like Calendar itself.
    expect(views.find((view) => view.id === 'reminders-notifications')?.parentViewId).toBe('planner');
    expect(hubTabs(views, 'productivity').some((view) => view.id === 'reminders-notifications')).toBe(false);
    // Duplicates leave the navigation: PARA Tasks and Capture hold the data.
    expect(hubTabs(views, 'productivity').some((view) => ['todo', 'universal-inbox'].includes(view.id))).toBe(false);
    expect(hubTabs(views, 'knowledge').some((view) => view.id === 'universal-inbox')).toBe(false);
    // Integrations and workspace administration live in Tools.
    const toolSections = hubTabs(views, 'tools').map(viewSectionLabel)
      .filter((section, index, sections) => section !== sections[index - 1]);
    expect(toolSections).toEqual(['Integrations', 'Workspace', 'Security & Identity', 'Files', 'Automation']);
    for (const id of ['caldav-sync', 'remote-notification-gateway', 'local-folder-bridge', 'workspace-capsules', 'browser-extension', 'workspace-health']) {
      expect(hubTabs(views, 'tools').some((view) => view.id === id), id).toBe(true);
    }
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'audit').map(viewSectionLabel)
      .every((section) => section === 'Smart Contract Auditing')).toBe(true);

    expect(hubTabs(views, 'para').filter((view) => view.mode === 'para').map((view) => [view.id, view.label])).toEqual([
      ['para-tasks', 'Tasks'],
      ['para-projects', 'Projects'],
      ['para-areas', 'Areas'],
      ['para-goals', 'Arcs'],
      ['para-resources', 'Resources'],
    ]);
    expect(hubTabs(views, 'tools').some((view) => view.id === 'para-migration')).toBe(true);
  }, 30_000);
});
