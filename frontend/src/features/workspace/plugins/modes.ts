// Workspace hubs. Six destinations hold every view of every plugin (docs/architecture/decisions.md, 0012).
// Plugins keep declaring their fine-grained modes: these tables say in which hub, sub-tab and section a
// view is shown, so the navigation changes without touching plugin ids, routes or stored data.

import { BookMarked, BriefcaseBusiness, CalendarCheck, Clapperboard, HeartPulse, Inbox, Settings, type LucideIcon } from 'lucide-react';
import type { ViewContribution } from './types';

export interface ModeInfo {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Position among nav entries, same scale as view `order`. */
  order: number;
}

/** The six hubs, in the order of their keys Alt+1 to Alt+6. */
export const HUBS: readonly ModeInfo[] = [
  // Not `time`: that is the address of the time tracking view.
  { id: 'time-tasks', label: 'Time & Tasks', icon: CalendarCheck, order: 1 },
  { id: 'inbox', label: 'Inbox', icon: Inbox, order: 2 },
  { id: 'work', label: 'Work & Missions', icon: BriefcaseBusiness, order: 3 },
  { id: 'knowledge', label: 'Knowledge', icon: BookMarked, order: 4 },
  { id: 'media', label: 'Media', icon: Clapperboard, order: 5 },
  { id: 'life', label: 'Life', icon: HeartPulse, order: 6 },
];
/** Administration of the workspace. It is not a hub: it opens from the account menu and the omnibar. */
export const SETTINGS_MODE: ModeInfo = { id: 'settings', label: 'Settings', icon: Settings, order: 90 };
export const HUB_MODES: readonly ModeInfo[] = [...HUBS, SETTINGS_MODE];

/** What a workspace is for. `engineering` disappears with the lens Off-Hours. */
export type WorkspaceKind = 'engineering' | 'creative';

export interface ModeSection {
  id: string;
  label: string;
  kind?: WorkspaceKind;
  /** Queues of agents and gates; hidden with the lens Off-Hours like engineering work. */
  queue?: boolean;
}

export interface SubTab {
  id: string;
  label: string;
  /** Headings inside the sub-tab. */
  sections: readonly ModeSection[];
}

export const SUB_TABS: Record<string, readonly SubTab[]> = {
  'time-tasks': [
    { id: 'calendar', label: 'Calendar & Timeblocks', sections: [
      { id: 'planning', label: 'Calendar' },
      // Contacts, places and trips are things to plan.
      { id: 'life-personal', label: 'People & Places' },
      { id: 'mobility', label: 'Travel' },
      { id: 'agent-runs', label: 'Agent runs', queue: true },
    ] },
    { id: 'tasks', label: 'Tasks & Projects', sections: [{ id: 'para', label: 'Tasks & Projects' }] },
    { id: 'routines', label: 'Routines & Habits', sections: [{ id: 'routines', label: 'Routines' }] },
    { id: 'focus-timer', label: 'Focus Timer', sections: [{ id: 'focus-timer', label: 'Focus' }] },
  ],
  inbox: [
    { id: 'triage', label: 'Personal Triage', sections: [{ id: 'triage', label: 'Captures' }] },
    { id: 'gates', label: 'System Gates', sections: [{ id: 'gates', label: 'Decisions', queue: true }] },
  ],
  work: [
    { id: 'workspaces', label: 'Workspaces', sections: [
      { id: 'workspaces', label: 'Your workspaces' },
      { id: 'creative', label: 'Creative', kind: 'creative' },
      { id: 'hobbies', label: 'Hobby Studio', kind: 'creative' },
      { id: 'hobby-tech', label: 'Tech & Making', kind: 'engineering' },
      { id: 'audit', label: 'Smart Contract Auditing', kind: 'engineering' },
      { id: 'cti', label: 'Threat Intelligence', kind: 'engineering' },
      { id: 'business', label: 'Business Admin', kind: 'engineering' },
      { id: 'career', label: 'Career', kind: 'engineering' },
    ] },
    { id: 'missions', label: 'Mission Launcher', sections: [{ id: 'missions', label: 'Missions', queue: true }] },
    { id: 'runs', label: 'Live Runs', sections: [{ id: 'automation', label: 'Runs', queue: true }] },
    { id: 'parked', label: 'Parked Capsules', sections: [{ id: 'parked', label: 'Parked work' }] },
  ],
  knowledge: [
    { id: 'notes-wiki', label: 'Notes & Wiki', sections: [
      { id: 'knowledge-tools', label: 'Notes & Tools' },
      { id: 'writing', label: 'Creation' },
      { id: 'externalization', label: 'Externalization' },
    ] },
    { id: 'library', label: 'Library & Reader', sections: [
      { id: 'reading-capture', label: 'Awareness' },
      { id: 'exploration', label: 'Exploration' },
      { id: 'theory', label: 'Theory Reading' },
      { id: 'files', label: 'Files' },
    ] },
    { id: 'dossiers', label: 'Dossiers & Packs', sections: [
      { id: 'evidence', label: 'Deep Research' },
      { id: 'decisions', label: 'Decision Support' },
      { id: 'problem-solving', label: 'Problem-Solving' },
      { id: 'iteration', label: 'Iteration' },
      { id: 'maintenance', label: 'Maintenance' },
    ] },
    { id: 'drills', label: 'Drills', sections: [
      { id: 'education', label: 'Internalization' },
      { id: 'practice', label: 'Practice' },
    ] },
  ],
  media: [
    { id: 'music', label: 'Music & Albums', sections: [{ id: 'media-listened', label: 'Music & Audio' }] },
    { id: 'films', label: 'Films & Series', sections: [{ id: 'media-watched', label: 'Films & Series' }] },
    { id: 'fiction', label: 'Fiction & Comics', sections: [{ id: 'media-written', label: 'Reading' }] },
    { id: 'games', label: 'Games Backlog', sections: [{ id: 'media-played', label: 'Games' }] },
    { id: 'feeds', label: 'Leisure Feeds', sections: [
      { id: 'media-library', label: 'All media' },
      { id: 'media-formats', label: 'More formats' },
    ] },
  ],
  life: [
    { id: 'fitness-food', label: 'Fitness & Food', sections: [
      { id: 'health', label: 'Health' },
      { id: 'hobby-body', label: 'Body & Outdoors' },
      { id: 'kitchen', label: 'Kitchen' },
    ] },
    { id: 'finance', label: 'Finance', sections: [{ id: 'wealth', label: 'Finance & Wealth' }] },
    { id: 'inventory', label: 'Inventory', sections: [
      { id: 'life-home', label: 'Home' },
      { id: 'stock', label: 'Parts & Equipment' },
      { id: 'style', label: 'Wardrobe & Style' },
    ] },
    { id: 'journal', label: 'Journal', sections: [{ id: 'journal', label: 'Journal' }] },
  ],
  settings: [
    { id: 'plugins', label: 'Plugins & Packs', sections: [{ id: 'plugins', label: 'Plugins & Packs' }] },
    { id: 'integrations', label: 'Integrations', sections: [{ id: 'integrations', label: 'Integrations' }] },
    // Life OS works across the whole workspace (explorer, relations, export), so it sits with the admin tools.
    { id: 'workspace-admin', label: 'Workspace', sections: [{ id: 'workspace-admin', label: 'Workspace' }] },
    // Account, key and recovery posture is administration, not household.
    { id: 'security', label: 'Security & Identity', sections: [{ id: 'security', label: 'Security & Identity' }] },
  ],
};

/** The headings of each hub, over all its sub-tabs. */
export const HUB_SECTIONS: Record<string, readonly ModeSection[]> =
  Object.fromEntries(Object.entries(SUB_TABS).map(([hub, tabs]) => [hub, tabs.flatMap((tab) => tab.sections)]));

/**
 * Views placed in another section than their plugin declares (view id → section id), or hidden (null).
 * Consuming goes to Media, studying to Knowledge, producing to Work.
 */
const VIEW_PLACEMENT: Record<string, string | null> = {
  // Time & Tasks. Calendar and Reminders open inside the Planner.
  dashboard: 'planning', planner: 'planning', calendar: 'planning', 'reminders-notifications': 'planning',
  'scheduled-runs': 'agent-runs',
  'personal-crm': 'life-personal', 'places-library': 'life-personal', 'travel-planner': 'mobility',
  'para-tasks': 'para', 'para-projects': 'para', 'para-areas': 'para', 'para-goals': 'para', 'para-resources': 'para',
  'routines-habits': 'routines', focus: 'focus-timer',
  // PARA Review and Weekly Review were empty; the Journal covers them. Archived records sit under each list.
  'para-review': null, 'life-os-review': null, 'para-archive': null,
  // Duplicates of PARA Tasks and of the Hobby Studio; their addresses stay.
  todo: null, 'hobby-studio': null,
  // Inbox
  triage: 'triage', 'para-capture': 'triage', 'universal-inbox': 'triage', approvals: 'gates',
  // Work & Missions
  workspaces: 'workspaces', missions: 'missions', 'audit-pack': 'audit', simulations: 'hobby-tech', 'praxis-tasks': 'automation', triggers: 'automation', executions: 'automation', contexts: 'parked',
  'hobby-production': 'creative', 'music-track-lab': 'creative',
  // Audio DSP benchmarking lives with the hardware it runs on.
  'hobby-audio-dsp': 'hobby-tech',
  // Knowledge
  dossiers: 'evidence', 'property-queries': 'knowledge-tools', 'semantic-search': 'knowledge-tools',
  'universal-attachments': 'files', 'pdf-toolkit': 'files', 'managed-files': 'files',
  'hobby-debating': 'practice', 'hobby-applied-math': 'practice', 'music-practice': 'practice',
  // Media: one tab per family with type chips; the per-type views fold into it.
  'music-library': 'media-listened', 'hobby-rock-bands': 'media-listened',
  'media-library': 'media-library', 'media-diary-reviews': 'media-library', 'lists-rankings': 'media-library', 'metadata-artwork-resolver': 'media-library',
  'media-family-listened': 'media-listened', 'media-family-watched': 'media-watched',
  'media-family-written': 'media-written', 'media-family-played': 'media-played',
  'media-family-seen': 'media-formats', 'media-family-spoken': 'media-formats', 'media-family-live': 'media-formats',
  // Life. Health Tracker is one store with a tab per job.
  'meal-planner': 'health', 'workout-planner': 'health', 'health-tracker': 'health',
  'health-medications': 'health', 'health-symptoms': 'health',
  'health-appointments': 'health', 'health-profile': 'health', 'health-care-items': 'health',
  'hobby-cooking': 'kitchen', 'hobby-alt-fashion': 'style', 'hobby-charta': 'style',
  'finance-subscriptions': 'wealth', 'wishlist-purchases': 'wealth',
  'home-maintenance': 'life-home', 'home-inventory': 'life-home', 'paperless-records': 'life-home',
  'home-meters': 'life-home', 'home-housing': 'life-home', 'home-supplies': 'life-home', 'home-emergency': 'life-home',
  // Documents & IDs replace the empty Permits & Transport Passes list.
  'home-documents': 'life-home', 'mobility-documents': null,
  'mobility-vehicles': 'stock', 'mobility-operations': 'stock',
  'electronics-parts': 'stock', 'electronics-orders': 'stock', 'homelab-assets': 'stock',
  'journal-reflection': 'journal',
  // Settings
  marketplace: 'plugins', packs: 'plugins', 'pack-studio': 'plugins', recovery: 'workspace-admin',
  'caldav-sync': 'integrations', 'remote-notification-gateway': 'integrations', 'local-folder-bridge': 'integrations',
  'browser-extension': 'integrations', 'github-sync': 'integrations', 'web3-id': 'integrations',
  'workspace-capsules': 'workspace-admin', 'workspace-health': 'workspace-admin', 'workspace-time-machine': 'workspace-admin',
  'workspace-briefings': 'workspace-admin', 'graph-stats': 'workspace-admin', 'para-migration': 'workspace-admin',
  'life-os-explorer': 'workspace-admin', 'life-os-relations': 'workspace-admin', 'life-os-portability': 'workspace-admin',
};

/** Order overrides (view id → order) for tabs that must sit next to a tab from another plugin. */
const VIEW_ORDER: Record<string, number> = {
  // Planning: Planner & Calendar, the PARA flow, Focus and Journal, Archive last.
  planner: 30, dashboard: 35, 'para-capture': 41, 'para-tasks': 42, 'para-projects': 43, 'para-areas': 44, 'para-goals': 45,
  'para-resources': 46, focus: 50, 'journal-reflection': 55, 'para-archive': 60,
  'semantic-search': 99, // last in Notes & Tools
  // One auditing flow: engagement → scope and threats → findings → tests → reports → remediation → reference.
  'audit-core-browser': 10, 'audit-core-overview': 11, 'audit-core-scope': 12, 'audit-core-threats': 13, pipeline: 14,
  findings: 20, 'audit-core-findings': 21, 'audit-core-tests': 22,
  'audit-reports': 30, 'audit-core-report': 31, 'audit-core-remediation': 32, 'vuln-kb': 40,
};
const viewOrder = (view: ViewContribution): number => VIEW_ORDER[placedId(view)] ?? view.order;

/**
 * Modes that plugins declare and that are no section of their own, in the order they appear inside a
 * section. Plugins keep declaring them, so routes and stored data are unchanged.
 */
const MERGED_SECTIONS: Record<string, string> = {
  electronics: 'hobby-tech', 'hobby-stack-deep-tech': 'hobby-tech', homelab: 'hobby-tech',
  music: 'creative', 'hobby-stack-visual': 'creative', 'hobby-stack-analog': 'creative',
  'hobby-stack-audio': 'practice', 'hobby-stack-language': 'practice', 'hobby-stack-humanities': 'theory',
  'hobby-stack-physical': 'hobby-body', 'hobby-stack-ritual': 'kitchen',
  'hobby-stack-cinema': 'media-watched',
  'hobby-stack-strategy': 'media-played', 'hobby-stack-gaming': 'media-played', ttrpg: 'media-played',
  productivity: 'planning', 'life-os': 'workspace-admin',
  // Former headings and hubs, still used as addresses.
  'hobby-arts': 'creative', 'hobby-mind': 'theory', 'hobby-games': 'media-played',
  money: 'wealth', tools: 'integrations',
  Listened: 'media-listened', Watched: 'media-watched', Written: 'media-written', Played: 'media-played',
  Seen: 'media-formats', Spoken: 'media-formats', Live: 'media-formats',
};
const MERGED_RANK = new Map(Object.keys(MERGED_SECTIONS).map((id, index) => [id, index]));
const mergedSection = (id: string): string => MERGED_SECTIONS[id] ?? id;

/** A tab group stands where its first member stands. */
const placedId = (view: ViewContribution): string => view.placeAs ?? view.id;

function declaredPlacement(view: ViewContribution): string | undefined | null {
  if (placedId(view) in VIEW_PLACEMENT) return VIEW_PLACEMENT[placedId(view)];
  // Section dashboards are hidden: each section opens on its first working tab. Routes stay valid.
  if (view.mode && view.label === 'Dashboard') return null;
  return view.mode;
}
/** The mode a view is shown under, after placement; null when hidden from the navigation. */
export function placedMode(view: ViewContribution): string | undefined | null {
  const placed = declaredPlacement(view);
  return placed ? mergedSection(placed) : placed;
}
/** Keeps a merged group's former sections together (Electronics before Deep-Tech, …). */
const mergedRank = (view: ViewContribution): number => MERGED_RANK.get(declaredPlacement(view) ?? '') ?? -1;

const MODE_TO_HUB = new Map<string, string>();
for (const hub of HUB_MODES) {
  MODE_TO_HUB.set(hub.id, hub.id);
  for (const section of HUB_SECTIONS[hub.id] ?? []) if (!MODE_TO_HUB.has(section.id)) MODE_TO_HUB.set(section.id, hub.id);
}
for (const [id, section] of Object.entries(MERGED_SECTIONS)) MODE_TO_HUB.set(id, MODE_TO_HUB.get(section)!);
// Preserve the former organization route after replacing its sidebar section.
MODE_TO_HUB.set('organize', 'knowledge');
MODE_TO_HUB.set('research', 'knowledge');

export function canonicalMode(id: string): string {
  return MODE_TO_HUB.get(id) ?? id;
}

export function modeSectionLabel(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const hub = canonicalMode(id);
  if (id === 'knowledge') return 'Deep Research';
  if (id === 'organize') return 'Maintenance';
  const section = mergedSection(id);
  return HUB_SECTIONS[hub]?.find((item) => item.id === section)?.label;
}

/** The section a view is shown in. Views without one of their own stand in the first section of their hub. */
function sectionOf(view: ViewContribution): ModeSection | undefined {
  const mode = placedMode(view) ?? view.mode;
  if (!mode) return undefined;
  const sections = HUB_SECTIONS[canonicalMode(mode)] ?? [];
  const label = viewSectionLabel(view);
  return sections.find((section) => section.label === label) ?? sections.find((section) => section.id === mergedSection(mode)) ?? sections[0];
}

/** The sub-tab of its hub that a view belongs to. */
export function subTabOf(view: ViewContribution): SubTab | undefined {
  const mode = placedMode(view) ?? view.mode;
  const section = sectionOf(view);
  return mode && section ? SUB_TABS[canonicalMode(mode)]?.find((tab) => tab.sections.includes(section)) : undefined;
}

export const workspaceKind = (view: ViewContribution): WorkspaceKind | undefined => sectionOf(view)?.kind;

export type Lens = 'standard' | 'off-hours';
export const isLens = (value: unknown): value is Lens => value === 'standard' || value === 'off-hours';

/** The views a lens leaves in the navigation. The addresses of the others still work. */
export function throughLens(views: ViewContribution[], lens: Lens): ViewContribution[] {
  if (lens === 'standard') return views;
  return views.filter((view) => { const section = sectionOf(view); return section?.kind !== 'engineering' && !section?.queue; });
}

/** Which section an old hub or section address opens: `/app/money` is Finance in Life, not the last tab of Life. */
export function sectionOfAddress(id: string): string | undefined {
  if (HUB_MODES.some((hub) => hub.id === id)) return undefined;
  const section = mergedSection(id);
  return HUB_SECTIONS[canonicalMode(id)]?.some((item) => item.id === section) ? section : undefined;
}

/** The first view of a section, in the order of the hub. */
export const firstOfSection = (tabs: ViewContribution[], section: string): ViewContribution | undefined =>
  tabs.find((tab) => sectionOf(tab)?.id === section);

/** Section label for one contributed view. Audit has two intentionally
 * different workflows that would otherwise expose duplicate Findings/Reports
 * labels in one undifferentiated list. */
export function viewSectionLabel(view: ViewContribution): string | undefined {
  if (placedId(view) in VIEW_PLACEMENT) { const placed = VIEW_PLACEMENT[placedId(view)]; return placed ? modeSectionLabel(placed) : undefined; }
  // Notes tools (notes, tags, the notes Graph and Canvas) stay together; Exploration maps its own history.
  if (view.mode === 'knowledge-tools') return 'Notes & Tools';
  if (view.mode && canonicalMode(view.mode) === 'knowledge') {
    const stages: Record<string, string> = {
      timeline: 'Maintenance',
      'information-intake': 'Exploration',
      // Read later is the queue you explore from; watched pages (a separate view) stay in Awareness.
      'bookmark-read-later': 'Exploration',
      'reading-annotations': 'Deep Research',
      'evidence-reproducibility': 'Deep Research',
    };
    if (stages[view.id]) return stages[view.id];
    if (HUB_SECTIONS.knowledge.some(stage => stage.label === view.section)) return view.section;
    if (['education', 'evidence', 'writing', 'reading-capture'].includes(view.mode)) return modeSectionLabel(view.mode);
    if (view.section === 'Reading & Capture') return 'Awareness';
    if (view.section === 'Explore') return 'Exploration';
    if (view.section === 'Organize') return 'Maintenance';
    // Contributions may explicitly select a stage; older/general knowledge
    // tools belong with the notes and evidence they operate on.
    if (HUB_SECTIONS.knowledge.some((stage) => stage.label === view.section)) return view.section;
    return modeSectionLabel(view.mode) ?? 'Deep Research';
  }
  if (view.section && !modeSectionLabel(view.mode)) return view.section;
  // Audit Core and the audit workspace share one section, ordered as one flow by VIEW_ORDER.
  if (view.mode === 'audit') return modeSectionLabel('audit');
  return modeSectionLabel(view.mode);
}

export function modeInfo(id: string): ModeInfo | undefined {
  const canonical = canonicalMode(id);
  return HUB_MODES.find((m) => m.id === canonical);
}

export const isHubMode = (id: string): boolean => HUB_MODES.some((m) => m.id === canonicalMode(id));

/** Views that render in the classic Workspace sidebar (no mode declared). */
export function sidebarViews(views: ViewContribution[]): ViewContribution[] {
  return views.filter((v) => !v.mode);
}

/** One mode's hub tabs, ordered by the contribution `order`. */
export function hubTabs(views: ViewContribution[], mode: string): ViewContribution[] {
  const canonical = canonicalMode(mode);
  const sectionOrder = new Map<string, number>();
  for (const [index, section] of (HUB_SECTIONS[canonical] ?? []).entries()) {
    sectionOrder.set(section.id, index);
    sectionOrder.set(section.label, index);
  }
  const viewIds = new Set(views.map((view) => view.id));
  return views
    .filter((v) => {
      const mode = placedMode(v);
      if (!mode || canonicalMode(mode) !== canonical) return false;
      if (v.parentViewId && viewIds.has(v.parentViewId)) return false;
      return !v.hideWithoutChildren || views.some((child) => child.parentViewId === v.id);
    })
    .sort((a, b) => {
      const aSection = viewSectionLabel(a);
      const bSection = viewSectionLabel(b);
      const sectionDifference = (sectionOrder.get(aSection ?? '') ?? sectionOrder.get(placedMode(a)!) ?? 0)
        - (sectionOrder.get(bSection ?? '') ?? sectionOrder.get(placedMode(b)!) ?? 0);
      if (sectionDifference !== 0) return sectionDifference;
      const mergedDifference = mergedRank(a) - mergedRank(b);
      if (mergedDifference !== 0) return mergedDifference;
      return viewOrder(a) - viewOrder(b);
    });
}

/** Mode of a view id, or undefined for sidebar views and unknown ids. */
export function modeOfView(views: ViewContribution[], viewId: string): string | undefined {
  const view = views.find((v) => v.id === viewId);
  const mode = view ? placedMode(view) ?? view.mode : undefined;
  return mode ? canonicalMode(mode) : undefined;
}

/** The tab a hub should open on: last active if still present, else first. */
export function resolveHubTab(tabs: ViewContribution[], _mode: string, last: string | null = null): ViewContribution | undefined {
  return tabs.find((t) => t.id === last) ?? tabs[0];
}

export {
  allTaxonomyManifests,
  isTaxonomyPluginVisibleInLens,
  taxonomyEntriesByArchetype,
  taxonomyEntriesForHub,
  taxonomyEntryFor,
  taxonomyRegistryForLens,
} from './taxonomyRegistryLookup';
