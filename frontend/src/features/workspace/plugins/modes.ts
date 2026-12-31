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
    ] },
    { id: 'tasks', label: 'Tasks & Projects', sections: [{ id: 'para', label: 'Tasks & Projects' }] },
  ],
  inbox: [
    { id: 'triage', label: 'Personal Triage', sections: [{ id: 'triage', label: 'Captures' }] },
    { id: 'gates', label: 'System Gates', sections: [{ id: 'gates', label: 'Decisions', queue: true }] },
  ],
  work: [
    { id: 'workspaces', label: 'Workspaces', sections: [
      { id: 'workspaces', label: 'Your workspaces' },
    ] },
    { id: 'workbenches', label: 'Workbenches', sections: [
      { id: 'audit', label: 'Security & Assurance', kind: 'engineering' },
      { id: 'cti', label: 'Threat Intelligence', kind: 'engineering' },
      { id: 'hobby-tech', label: 'Engineering & Lab', kind: 'engineering' },
      { id: 'infra', label: 'Infrastructure & Ops', kind: 'engineering' },
      { id: 'business', label: 'Business Ops', kind: 'engineering' },
      { id: 'career', label: 'Career', kind: 'engineering' },
      { id: 'creative', label: 'Music Studio', kind: 'creative' },
    ] },
    { id: 'runs', label: 'Missions & Runs', sections: [
      { id: 'missions', label: 'Missions', queue: true },
      { id: 'automation', label: 'Runs', queue: true },
    ] },
  ],
  knowledge: [
    { id: 'notes-wiki', label: 'Notes & Files', sections: [
      { id: 'knowledge-tools', label: 'Notes' },
      { id: 'search-organize', label: 'Search & Organize' },
      { id: 'files', label: 'Files' },
    ] },
    { id: 'intake', label: 'Intake Modes', sections: [
      { id: 'reading-capture', label: 'Awareness' },
      { id: 'exploration', label: 'Exploration' },
      { id: 'evidence', label: 'Deep Research' },
      { id: 'problem-solving', label: 'Problem-Solving' },
      { id: 'decisions', label: 'Decision Support' },
      { id: 'writing', label: 'Creation' },
      { id: 'externalization', label: 'Externalization' },
      { id: 'education', label: 'Internalization' },
      { id: 'iteration', label: 'Iteration' },
      { id: 'maintenance', label: 'Maintenance' },
    ] },
    { id: 'study-practice', label: 'Study & Practice', sections: [
      { id: 'study-practice', label: 'Study & Practice' },
    ] },
  ],
  media: [
    { id: 'library', label: 'Library', sections: [
      { id: 'media-library', label: 'Media' },
    ] },
  ],
  life: [
    { id: 'fitness-food', label: 'Fitness & Food', sections: [
      { id: 'hobby-body', label: 'Body & Outdoors' },
      { id: 'kitchen', label: 'Kitchen' },
      { id: 'health', label: 'Health' },
    ] },
    { id: 'people-places', label: 'People & Places', sections: [
      { id: 'life-personal', label: 'People & Places' },
    ] },
    { id: 'finance', label: 'Finance', sections: [{ id: 'wealth', label: 'Finance & Wealth' }] },
    { id: 'inventory', label: 'Inventory', sections: [
      { id: 'life-home', label: 'Home' },
      { id: 'stock', label: 'Vehicles & Gear' },
      { id: 'style', label: 'Wardrobe & Style' },
    ] },
    { id: 'hobbies', label: 'Hobbies & Studio', sections: [
      { id: 'hobbies', label: 'Hobby Studio', kind: 'creative' },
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
  // Main menu (/app/dashboard) opens from the top-left Modulo mark, not inside Time & Tasks.
  dashboard: null,
  // Time & Tasks. Calendar and Reminders open inside the Planner; Focus sits alongside Routines.
  planner: 'planning', calendar: 'planning', 'reminders-notifications': 'planning',
  'routines-habits': 'planning', focus: 'planning',
  'para-tasks': 'para', 'para-projects': 'para', 'para-areas': 'para', 'para-goals': 'para', 'para-resources': 'para',
  // Scheduled runs live with Work -> Live Runs alongside Triggers and Executions.
  'scheduled-runs': 'automation',
  // People, Places & Travel live under Life -> People & Places.
  'personal-crm': 'life-personal', 'places-library': 'life-personal', 'travel-planner': 'life-personal',
  // PARA Review and Weekly Review were empty; the Journal covers them. Archived records sit under each list.
  'para-review': null, 'life-os-review': null, 'para-archive': null,
  // Duplicates of PARA Tasks and of the Hobby Studio; their addresses stay.
  todo: null, 'hobby-studio': null,
  // A lens of a tab in Electronics & Silicon or Bench Lab & Test Ops now; their addresses lead there.
  'electronics-projects': null, 'electronics-boards': null, 'hobby-hardware-design': null, 'electronics-fpga': null, 'electronics-lab': null, 'hobby-audio-dsp': null,
  // Inbox
  triage: 'triage', 'para-capture': 'triage', 'universal-inbox': 'triage', approvals: 'gates',
  // Work & Missions (perspective.work_missions Flight Deck is primary root view; cockpits & kits drill in)
  'flight-deck': 'workspaces', workspaces: 'workspaces', 'project-workspaces': 'workspaces', contexts: 'workspaces', missions: 'missions', 'audit-pack': 'audit', simulations: 'hobby-tech', 'praxis-tasks': 'automation', triggers: 'automation', executions: 'automation',
  time: 'business',
  'hobby-production': 'creative', 'music-track-lab': 'creative', 'music-library': 'creative',
  // Accounting & Bookkeeping live under Life -> Finance alongside Tax & business.
  books: 'wealth', invoices: 'wealth', vault: 'wealth',
  // Knowledge (Home opens by clicking the Knowledge sidebar header, not listed under Notes)
  'knowledge-flow': null,
  dossiers: 'evidence', 'living-documents': 'knowledge-tools',
  'semantic-search': 'search-organize', 'saved-searches': 'search-organize', 'property-queries': 'search-organize',
  tags: 'search-organize', timeline: 'search-organize',
  'recurring-problems': 'problem-solving', 'review-comments': 'writing',
  'universal-attachments': 'files', 'pdf-toolkit': 'files', 'managed-files': 'files',
  'hobby-debating': 'study-practice', 'hobby-applied-math': 'study-practice', 'music-practice': 'study-practice',
  // Media: strictly flat sidebar with All media + the 7 format families.
  'hobby-rock-bands': 'hobbies',
  'media-library': 'media-library', 'media-diary-reviews': 'media-library', 'lists-rankings': 'media-library', 'metadata-artwork-resolver': 'media-library',
  'media-family-written': 'media-library', 'media-family-watched': 'media-library',
  'media-family-listened': 'media-library', 'media-family-played': 'media-library',
  'media-family-seen': 'media-library', 'media-family-spoken': 'media-library', 'media-family-live': 'media-library',
  // Life. Training in Body & Outdoors, Meals in Kitchen, medical records in Health.
  'meal-planner': 'kitchen', 'workout-planner': 'hobby-body', 'health-tracker': 'health',
  'health-medications': 'health', 'health-symptoms': 'health',
  'health-appointments': 'health', 'health-profile': 'health', 'health-care-items': 'health',
  'hobby-cooking': 'kitchen', 'hobby-alt-fashion': 'style', 'hobby-charta': 'hobbies',
  'finance-subscriptions': 'wealth', 'wishlist-purchases': 'wealth',
  'home-maintenance': 'life-home', 'home-inventory': 'life-home', 'paperless-records': 'life-home',
  'home-meters': 'life-home', 'home-housing': 'life-home', 'home-supplies': 'life-home', 'home-emergency': 'life-home',
  // Documents & IDs replace the empty Permits & Transport Passes list.
  'home-documents': 'life-home', 'mobility-documents': null,
  'mobility-vehicles': 'stock', 'mobility-operations': 'stock',
  // Electronics parts/orders and Homelab assets belong to their Work workbenches (Bench Lab Stock & Homelab Ops), not Life.
  'electronics-parts': null, 'electronics-orders': null, 'homelab-assets': null,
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
  // Planning: Planner & Calendar, Routines & Habits, Focus; then PARA flow.
  planner: 30, 'routines-habits': 32, focus: 34, dashboard: 35, 'para-capture': 41, 'para-tasks': 42, 'para-projects': 43, 'para-areas': 44, 'para-goals': 45,
  'para-resources': 46, 'journal-reflection': 55, 'para-archive': 60,
  // Life -> People & Places: People, Places, Travel.
  'personal-crm': 10, 'places-library': 20, 'travel-planner': 30,
  // Notes & Files: Notes, Graph, Canvas, Living Documents; Search & Organize; Files; plus Study & Practice.
  notes: 10, graph: 15, canvas: 20, 'living-documents': 30,
  'semantic-search': 10, 'saved-searches': 20, 'property-queries': 30, tags: 40, timeline: 50,
  'managed-files': 10, 'universal-attachments': 20, 'pdf-toolkit': 30,
  'hobby-psychoanalysis': 10, 'hobby-native-languages': 20, 'music-practice': 30, 'hobby-applied-math': 40, 'hobby-debating': 50,
  // Awareness: Daily Briefing → Feeds & Newsletters → Watchlists & Pages.
  'daily-briefing': 1, 'feeds-reading-inbox': 2, 'topic-watchlists': 3,
  // Life → Fitness & Food: Workouts before Weightlifting/Running/Urbex; Meals before Kitchen; Health order.
  'workout-planner': 10, 'hobby-weightlifting': 20, 'hobby-running': 30, 'hobby-urbex': 40,
  'meal-planner': 10, 'hobby-cooking': 20,
  'health-tracker': 10, 'health-symptoms': 20, 'health-medications': 30, 'health-appointments': 40, 'health-care-items': 50, 'health-profile': 60,
  // Life → Inventory → Home: Inventory first, Emergency sheet last.
  'home-inventory': 10, 'home-supplies': 20, 'home-maintenance': 30, 'home-housing': 40,
  'home-meters': 50, 'home-documents': 60, 'paperless-records': 70, 'home-emergency': 80,
  // Work → Workspaces: Flight Deck (Composite Perspective), then Kit Workspaces, Project Workspaces, Parked Contexts.
  'flight-deck': 1, workspaces: 10, 'project-workspaces': 20, contexts: 30,
  // Work → Engineering & Lab: Simulations, Software Engineering, Electronics & Silicon.
  simulations: 10, 'swe-scope': 20, 'hobby-full-stack': 25, 'hw-system': 30,
  // One auditing flow: engagement → scope and threats → findings → tests → reports → remediation → reference.
  'audit-core-browser': 10, 'audit-core-overview': 11, 'audit-core-scope': 12, 'audit-core-threats': 13, pipeline: 14,
  findings: 20, 'audit-core-findings': 21, 'audit-core-tests': 22,
  'audit-reports': 30, 'audit-core-report': 31, 'audit-core-remediation': 32, 'vuln-kb': 40, 'audit-pack': 41,
  // Work → Business Ops + Career; Bookkeeping/Invoices/Vault in Life → Finance after Tax & business.
  'business-directory': 10, 'business-contracts': 11, 'business-obligations': 12, 'business-operations': 13, 'business-reconciliation': 14, time: 20,
  books: 95, invoices: 96, vault: 97, 'wishlist-purchases': 99,
  'career-portfolio': 10, 'career-records': 15, 'career-projects': 20, 'career-profiles': 30, 'career-opportunities': 40,
  // Work → Missions & Runs: Missions, Praxis Tasks, Workflow runs, Triggers, Scheduled runs.
  missions: 10, 'praxis-tasks': 20, executions: 30, triggers: 40, 'scheduled-runs': 50,
  // Media: All media first, then the 7 format families in a flat list.
  'media-library': 10,
  'media-family-written': 20, 'media-family-watched': 21, 'media-family-listened': 22, 'media-family-played': 23,
  'media-family-seen': 24, 'media-family-spoken': 25, 'media-family-live': 26,
};
const viewOrder = (view: ViewContribution): number => VIEW_ORDER[placedId(view)] ?? view.order;

/**
 * Modes that plugins declare and that are no section of their own, in the order they appear inside a
 * section. Plugins keep declaring them, so routes and stored data are unchanged.
 */
const MERGED_SECTIONS: Record<string, string> = {
  'hobby-stack-deep-tech': 'hobby-tech', electronics: 'hobby-tech', homelab: 'infra',
  music: 'creative',
  'hobby-stack-visual': 'hobbies', 'hobby-stack-analog': 'hobbies',
  'hobby-stack-audio': 'study-practice', 'hobby-stack-language': 'study-practice', 'hobby-stack-humanities': 'study-practice',
  theory: 'study-practice', practice: 'study-practice',
  'hobby-stack-physical': 'hobby-body', 'hobby-stack-ritual': 'kitchen',
  'hobby-stack-cinema': 'hobbies',
  'hobby-stack-strategy': 'hobbies', 'hobby-stack-gaming': 'hobbies', ttrpg: 'hobbies',
  productivity: 'planning', routines: 'planning', 'focus-timer': 'planning', 'life-os': 'workspace-admin',
  mobility: 'life-personal', 'agent-runs': 'automation',
  // Former headings and hubs, still used as addresses.
  parked: 'workspaces',
  'hobby-arts': 'hobbies', 'hobby-mind': 'study-practice', 'hobby-games': 'hobbies',
  money: 'wealth', tools: 'integrations',
  Listened: 'media-library', Watched: 'media-library', Written: 'media-library', Played: 'media-library',
  Seen: 'media-library', Spoken: 'media-library', Live: 'media-library',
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
  if (view.mode === 'knowledge-tools') return 'Notes';
  if (view.mode && canonicalMode(view.mode) === 'knowledge') {
    const stages: Record<string, string> = {
      'information-intake': 'Exploration',
      // Read later is the queue you explore from; watched pages (a separate view) stay in Awareness.
      'bookmark-read-later': 'Exploration',
      'reading-annotations': 'Deep Research',
      'evidence-reproducibility': 'Deep Research',
    };
    if (stages[placedId(view)]) return stages[placedId(view)];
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
