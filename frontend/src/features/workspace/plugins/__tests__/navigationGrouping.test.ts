import { PLUGINS } from '../../plugins';
import { replaceRetiredInstallations } from '../installationState';
import { beforeEach, describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog';
import { HUB_MODES, HUBS, hubTabs, sidebarViews, subTabOf, SUB_TABS, viewSectionLabel, modeInfo, canonicalMode, placedMode, HUB_SECTIONS } from '../modes';
import { BUILTIN_VIEWS } from '../../shell/builtinViews';
import { withTabGroups } from '../tabGroups';
import { WORKBENCH_VIEWS } from '../../shell/workbenchViews';
import { throughLens } from '../modes';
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
    expect(HUBS.map((hub) => hub.label)).toEqual(['Time & Tasks', 'Inbox', 'Work & Missions', 'Knowledge', 'Media', 'Life']);
    // Every view has exactly one place: a sub-tab of a hub or of Settings, or a parent that has one.
    const all = [...BUILTIN_VIEWS, ...withTabGroups([...WORKBENCH_VIEWS, ...views])];
    const listed = HUB_MODES.flatMap((hub) => hubTabs(all, hub.id).map((tab) => ({ hub: hub.id, tab })));
    expect(new Set(listed.map(({ tab }) => tab.id)).size).toBe(listed.length);
    for (const { hub, tab } of listed) expect(SUB_TABS[hub], tab.id).toContain(subTabOf(tab));
    const ids = new Set(listed.map(({ tab }) => tab.id));
    const lost = all.filter((view) => placedMode(view) !== null && !ids.has(view.id) && !ids.has(view.parentViewId ?? '') && !ids.has(all.find((one) => one.id === view.parentViewId)?.parentViewId ?? ''));
    expect(lost.map((view) => view.id)).toEqual([]);
    // Even the hidden ones (duplicates, empty lists) lead into a hub.
    for (const view of all) expect(modeInfo(placedMode(view) ?? view.mode!), view.id).toBeDefined();
    expect(modeInfo('knowledge')?.label).toBe('Knowledge');
    const researchTabs = hubTabs(views, 'research');
    const noteIds = ['notes', 'graph', 'canvas', 'living-documents'];
    expect(researchTabs.slice(0, 4).map(view => view.id)).toEqual(noteIds);
    expect(researchTabs.slice(0, 4).map(viewSectionLabel)).toEqual(noteIds.map(() => 'Notes'));
    expect(modeInfo('knowledge-tools')?.id).toBe('knowledge');
    for (const [id, section] of [
      ['daily-briefing', 'Awareness'],
      ['topic-watchlists', 'Awareness'],
      ['newsletter-inbox', 'Awareness'],
      ['information-intake', 'Exploration'],
      ['exploration-history', 'Exploration'],
      ['exploration-questions', 'Exploration'],
      ['canvas', 'Notes'],
      ['noesis-decision', 'Decision Support'],
      ['noesis-problem', 'Problem-Solving'],
      ['noesis-playbooks', 'Externalization'],
      ['personal-sops', 'Externalization'],
      ['noesis-practice', 'Internalization'],
      ['noesis-creation', 'Creation'],
      ['noesis-maintenance', 'Maintenance'],
      ['noesis-iteration', 'Iteration'],
      ['decision-journal', 'Decision Support'],
      ['executable-runbooks', 'Externalization'],
      ['timeline', 'Search & Organize'],
      ['tags', 'Search & Organize'],
      ['saved-searches', 'Search & Organize'],
      ['semantic-search', 'Search & Organize'],
      ['living-documents', 'Notes'],
      ['managed-files', 'Files'],
      ['recurring-problems', 'Problem-Solving'],
      ['review-comments', 'Creation'],
      ['feeds-reading-inbox', 'Awareness'],
      ['education-core', 'Internalization'],
      ['flashcards-spaced-repetition', 'Internalization'],
      ['evidence-library', 'Deep Research'],
      ['evidence-reproducibility', 'Deep Research'],
      ['hobby-applied-math', 'Study & Practice'],
    ]) {
      const tab = researchTabs.find((view) => view.id === id);
      expect(tab, `${id} should be directly accessible`).toBeDefined();
      expect(viewSectionLabel(tab!)).toBe(section);
    }
    expect(hubTabs(views, 'work').find((view) => view.id === 'project-workspaces')).toBeDefined();
    expect(viewSectionLabel(views.find((view) => view.id === 'project-workspaces')!)).toBe('Your workspaces');
    // Consolidated Intake Modes tab groups merge redundant sibling views without dropping routes.
    const groupedIntakeIds = hubTabs(all, 'knowledge').filter((tab) => subTabOf(tab)?.id === 'intake').map((tab) => tab.id);
    expect(groupedIntakeIds).toEqual([
      'daily-briefing',
      'group-awareness-feeds',
      'group-awareness-watch',
      'group-exploration-session',
      'bookmark-read-later',
      'dossiers',
      'group-research-projects',
      'group-research-evidence',
      'reading-annotations',
      'group-problem-solving',
      'group-decision-support',
      'group-writing',
      'noesis-creation',
      'group-procedures',
      'group-learning-tracks',
      'group-active-recall',
      'skill-tree',
      'topic-threads',
      'noesis-iteration',
      'noesis-maintenance',
    ]);
    // Cover every installed contribution, including views nested under a
    // workflow overview, so new plugins cannot restore the old groupings.
    const workflowStages = HUB_SECTIONS.knowledge.map((stage) => stage.label);
    for (const view of views.filter((view) => { const mode = placedMode(view); return mode && canonicalMode(mode) === 'knowledge'; })) {
      expect(workflowStages, `${view.id} must belong to a workflow stage`).toContain(viewSectionLabel(view));
    }
    expect(workflowStages).toEqual([
      'Notes', 'Search & Organize', 'Files',
      'Awareness', 'Exploration', 'Deep Research', 'Problem-Solving', 'Decision Support',
      'Creation', 'Externalization', 'Internalization', 'Iteration', 'Maintenance',
      'Study & Practice',
    ]);
    expect(views.some(view => ['research-overview', 'research-signals', 'information-dashboard'].includes(view.id))).toBe(false);
    expect(PLUGINS.some(plugin => ['research-workflow-engine', 'information-dashboard'].includes(plugin.id))).toBe(false);
    expect(workflowStages).not.toContain('Organize');
    const sections = researchTabs.map(viewSectionLabel).filter(Boolean);
    expect(sections).not.toContain('Research Workflow');
    // Each stage is one contiguous group on desktop and in the phone menu.
    const headings = sections.filter((section, index) => section !== sections[index - 1]);
    expect(headings.length).toBe(new Set(headings).size);
    const placed = (hub: string) => {
      const tabs: Record<string, string[]> = {};
      for (const view of hubTabs(views, hub)) (tabs[subTabOf(view)!.id] ??= []).push(view.id);
      return tabs;
    };
    // Calendar and Reminders open in the Planner; Routines & Focus live with Timeblocks; Tasks & Projects is pure PARA.
    expect(placed('time-tasks')).toEqual({
      calendar: ['planner', 'routines-habits', 'focus'],
      tasks: ['para-tasks', 'para-projects', 'para-areas', 'para-goals', 'para-resources'],
    });
    expect(views.find((view) => view.id === 'reminders-notifications')?.parentViewId).toBe('planner');
    expect(placed('inbox')).toEqual({ triage: ['para-capture', 'universal-inbox'] });
    // Media sidebar is strictly flat: All media + the 7 format families only; music production lives under Work -> Creative.
    expect(views.find((view) => view.id === 'media-courses')?.parentViewId).toBe('media-family-watched');
    expect(Object.keys(placed('media'))).toEqual(['library']);
    expect(placed('media').library).toEqual([
      'media-library',
      'media-family-written', 'media-family-watched', 'media-family-listened', 'media-family-played',
      'media-family-seen', 'media-family-spoken', 'media-family-live',
    ]);
    expect(Object.keys(placed('work'))).toEqual(['workspaces', 'workbenches', 'runs']);
    expect(placed('work').workspaces).toEqual(['project-workspaces']);
    expect(placed('work').workbenches).toContain('music-library');
    expect(viewSectionLabel(views.find((view) => view.id === 'music-library')!)).toBe('Music Studio');
    // Engineering & Lab stays compact (Simulations, Software Engineering, Electronics & Silicon) even with all 200 closed-world plugins installed.
    expect(
      hubTabs(all, 'work')
        .filter((tab) => viewSectionLabel(tab) === 'Engineering & Lab')
        .map((tab) => tab.id),
    ).toEqual(['simulations', 'group-software-engineering', 'group-electronics-silicon']);
    // Removing optional chora-simulations still never spills the 22 engineering/lab_bench closed-world plugins into Engineering & Lab.
    expect(
      hubTabs(all.filter((tab) => tab.id !== 'simulations'), 'work')
        .filter((tab) => viewSectionLabel(tab) === 'Engineering & Lab')
        .map((tab) => tab.id),
    ).toEqual(['group-software-engineering', 'group-electronics-silicon']);
    // SAB-SWE-01: operations of the server have a section of their own, no plugin was added, and Off-Hours hides both.
    const infrastructure = hubTabs(all, 'work').filter((tab) => viewSectionLabel(tab) === 'Infrastructure & Ops');
    expect(infrastructure.map((tab) => tab.id)).toEqual(['group-homelab-oikos', 'group-bench-lab-ops']);
    // SAB-HW-UI-01: the bench stands beside the server, without a new plugin, with streamlined tabs.
    expect(infrastructure[1].groupMembers?.map((view) => view.id)).toEqual(['bench-bringup', 'bench-stock']);
    expect(CATALOG).toHaveLength(471);
    expect(infrastructure[0].groupMembers?.map((view) => view.id)).toEqual(['homelab-services', 'homelab-backups']);
    const software = hubTabs(all, 'work').find((tab) => tab.id === 'group-software-engineering');
    expect(software?.groupMembers?.map((view) => view.id)).toEqual(['swe-specs', 'swe-scope', 'swe-execution', 'swe-flow']);
    const electronics = hubTabs(all, 'work').find((tab) => tab.id === 'group-electronics-silicon');
    expect(electronics?.groupMembers?.map((view) => view.id)).toEqual(['hw-system', 'hw-fpga', 'hw-governance']);
    expect(software?.groupRecords).toBeUndefined();
    expect(infrastructure[0].groupRecords).toBeUndefined();
    expect(CATALOG.some((plugin) => WORKBENCH_VIEWS.some((view) => view.id === plugin.id))).toBe(false);
    const offHours = hubTabs(throughLens(all, 'off-hours'), 'work').map(viewSectionLabel);
    expect(offHours).not.toContain('Engineering & Lab');
    expect(offHours).not.toContain('Infrastructure & Ops');
    expect(placed('life').hobbies).toEqual(expect.arrayContaining(['hobby-pokemon', 'ttrpg-campaigns', 'hobby-drawing', 'hobby-darkroom', 'hobby-charta', 'hobby-urbex']));
    expect(placed('life').finance).toEqual(['finance-review', 'wealth-balance-sheet', 'wealth-cashflow', 'finance-budget', 'finance-subscriptions', 'finance-ledger', 'wealth-investments-goals', 'finance-goals', 'finance-tax', 'books', 'invoices', 'vault', 'wishlist-purchases']);
    expect(placed('life')['fitness-food']).toEqual([
      'workout-planner', 'hobby-weightlifting', 'hobby-running',
      'meal-planner', 'hobby-cooking', 'hobby-gongfu-tea', 'hobby-fermentation',
      'health-profile',
    ]);
    expect(placed('life')['people-places']).toEqual(['personal-crm', 'places-library', 'travel-planner']);
    expect(placed('life').inventory.slice(0, 8)).toEqual([
      'home-inventory', 'home-supplies', 'home-maintenance', 'home-housing',
      'home-meters', 'home-documents', 'paperless-records', 'home-emergency',
    ]);
    expect(placed('life').inventory).toEqual(expect.arrayContaining(['home-inventory', 'mobility-vehicles', 'wardrobe-closet', 'home-documents']));
    expect(placed('life').inventory).not.toContain('electronics-parts');
    expect(placed('life').inventory).not.toContain('electronics-orders');
    expect(placed('life').inventory).not.toContain('homelab-assets');
    // Grouped Life → Fitness & Food, Finance, and Inventory keep navigation compact without redundant subsection headers.
    const lifeTabs = hubTabs(all, 'life');
    const fitnessTabs = lifeTabs.filter((tab) => subTabOf(tab)?.id === 'fitness-food');
    expect(fitnessTabs.map((tab) => tab.id)).toEqual([
      'group-training',
      'group-kitchen',
      'health-profile',
    ]);
    expect(new Set(fitnessTabs.map(viewSectionLabel))).toEqual(new Set(['Fitness & Food']));
    expect(lifeTabs.filter((tab) => subTabOf(tab)?.id === 'finance').map((tab) => tab.id)).toEqual([
      'group-finance-cashflow',
      'group-finance-wealth',
      'group-finance-recurring',
      'group-accounting',
    ]);
    const inventoryTabs = lifeTabs.filter((tab) => subTabOf(tab)?.id === 'inventory');
    expect(inventoryTabs.map((tab) => tab.id)).toEqual([
      'group-home-items',
      'group-home-utilities',
      'group-home-documents',
      'group-vehicles',
      'group-style',
    ]);
    // Single flat section under Life → Inventory so HubView renders no single-item subsection headings.
    expect(new Set(inventoryTabs.map(viewSectionLabel))).toEqual(new Set(['Inventory']));
    expect(placed('life').journal).toEqual(['journal-reflection']);
    expect(Object.keys(placed('settings'))).toEqual(['integrations', 'workspace-admin', 'security']);
    // Section dashboards leave the navigation; their routes stay addressable.
    expect(listed.filter(({ tab }) => tab.label === 'Dashboard')).toEqual([]);
    expect(views.some((view) => view.id === 'para-dashboard')).toBe(true);
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'career').map((view) => view.label)).toEqual(['CV', 'Records', 'Portfolio', 'Profiles', 'Applications']);
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'audit').map(viewSectionLabel).every((section) => section === 'Security & Assurance')).toBe(true);
  }, 30_000);
});
