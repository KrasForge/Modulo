import { PLUGINS } from '../../plugins';
import { replaceRetiredInstallations } from '../installationState';
import { beforeEach, describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog';
import { HUB_MODES, HUBS, hubTabs, sidebarViews, subTabOf, SUB_TABS, viewSectionLabel, modeInfo, canonicalMode, placedMode, HUB_SECTIONS } from '../modes';
import { BUILTIN_VIEWS } from '../../shell/builtinViews';
import { withTabGroups } from '../tabGroups';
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
    const all = [...BUILTIN_VIEWS, ...withTabGroups(views)];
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
    const separateIds = ['knowledge-flow', 'notes', 'tags', 'saved-searches'];
    expect(researchTabs.slice(0, 4).map(view => view.id)).toEqual(separateIds);
    expect(researchTabs.slice(0, 4).map(viewSectionLabel)).toEqual(separateIds.map(() => 'Notes & Tools'));
    expect(modeInfo('knowledge-tools')?.id).toBe('knowledge');
    for (const [id, section] of [
      ['daily-briefing', 'Awareness'],
      ['topic-watchlists', 'Awareness'],
      ['newsletter-inbox', 'Awareness'],
      ['information-intake', 'Exploration'],
      ['exploration-history', 'Exploration'],
      ['exploration-questions', 'Exploration'],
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
    expect(workflowStages).toEqual(['Notes & Tools', 'Creation', 'Externalization', 'Awareness', 'Exploration', 'Theory Reading', 'Files',
      'Deep Research', 'Decision Support', 'Problem-Solving', 'Iteration', 'Maintenance', 'Internalization', 'Practice']);
    expect(views.some(view => ['research-overview', 'research-signals', 'information-dashboard'].includes(view.id))).toBe(false);
    expect(PLUGINS.some(plugin => ['research-workflow-engine', 'information-dashboard'].includes(plugin.id))).toBe(false);
    expect(workflowStages).not.toContain('Notes');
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
    // Calendar and Reminders open in the Planner; Capture is personal triage, duplicates are hidden.
    expect(placed('time-tasks')).toEqual({
      calendar: ['planner', 'personal-crm', 'places-library', 'travel-planner'],
      tasks: ['para-tasks', 'para-projects', 'para-areas', 'para-goals', 'para-resources'],
      routines: ['routines-habits'],
      'focus-timer': ['focus'],
    });
    expect(views.find((view) => view.id === 'reminders-notifications')?.parentViewId).toBe('planner');
    expect(placed('inbox')).toEqual({ triage: ['para-capture', 'universal-inbox'] });
    // Per-type media views fold into one flat Media sidebar; music production lives under Work -> Creative.
    expect(views.find((view) => view.id === 'media-courses')?.parentViewId).toBe('media-family-watched');
    expect(Object.keys(placed('media'))).toEqual(['library']);
    expect(placed('media').library).toEqual(expect.arrayContaining([
      'media-library', 'media-diary-reviews', 'lists-rankings', 'metadata-artwork-resolver',
      'media-family-written', 'media-family-watched', 'media-family-listened', 'media-family-played',
      'media-family-seen', 'media-family-spoken', 'media-family-live',
    ]));
    expect(placed('media').library).not.toContain('music-library');
    expect(placed('work').workspaces).toContain('music-library');
    expect(viewSectionLabel(views.find((view) => view.id === 'music-library')!)).toBe('Creative');
    expect(placed('life').finance).toEqual(['finance-review', 'wealth-balance-sheet', 'wealth-cashflow', 'finance-budget', 'finance-subscriptions', 'finance-ledger', 'wealth-investments-goals', 'finance-goals', 'finance-tax', 'wishlist-purchases']);
    expect(placed('life').inventory).toEqual(expect.arrayContaining(['home-inventory', 'electronics-parts', 'homelab-assets', 'wardrobe-closet', 'home-documents']));
    expect(placed('life').journal).toEqual(['journal-reflection']);
    expect(Object.keys(placed('settings'))).toEqual(['integrations', 'workspace-admin', 'security']);
    // Section dashboards leave the navigation; their routes stay addressable.
    expect(listed.filter(({ tab }) => tab.label === 'Dashboard')).toEqual([]);
    expect(views.some((view) => view.id === 'para-dashboard')).toBe(true);
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'career').map((view) => view.label)).toEqual(['CV', 'Portfolio', 'Profiles', 'Applications']);
    expect(hubTabs(views, 'work').filter((view) => view.mode === 'audit').map(viewSectionLabel).every((section) => section === 'Smart Contract Auditing')).toBe(true);
  }, 30_000);
});
