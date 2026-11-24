// Workspace modes (#369). Fine-grained plugin modes are aliases of a small set
// of durable sidebar hubs. The original ids remain valid routes and storage
// keys, while the main rail stays compact as more plugins are installed.

import { BookMarked, BookOpen, BriefcaseBusiness, CalendarCheck, Gamepad2, HeartPulse, House, Wallet, Wrench, type LucideIcon } from 'lucide-react';
import type { ViewContribution } from './types';

export interface ModeInfo {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Position among nav entries, same scale as view `order`. */
  order: number;
}

export const HUB_MODES: ModeInfo[] = [
  { id: 'knowledge', label: 'Knowledge', icon: BookMarked, order: 35 },
  // Planning right after Knowledge: calendar, focus and PARA (projects, tasks, arcs, review).
  { id: 'productivity', label: 'Planning', icon: CalendarCheck, order: 36 },
  // Health and Money were split out of Life (2026-11-23); Life is now Home (household and wardrobe only):
  // People & Places and Travel & Mobility moved to Planning, Security & Identity to Tools.
  { id: 'health', label: 'Health', icon: HeartPulse, order: 37 },
  { id: 'money', label: 'Money', icon: Wallet, order: 38 },
  { id: 'life', label: 'Home', icon: House, order: 40 },
  { id: 'media', label: 'Media', icon: BookOpen, order: 41 },
  { id: 'hobbies', label: 'Hobbies', icon: Gamepad2, order: 43 },
  { id: 'work', label: 'Work', icon: BriefcaseBusiness, order: 48 },
  { id: 'tools', label: 'Tools', icon: Wrench, order: 60 },
];

export interface ModeSection {
  id: string;
  label: string;
}

/** Fine-grained domains shown as headings in each hub's secondary sidebar. */
export const HUB_SECTIONS: Record<string, readonly ModeSection[]> = {
  knowledge: [
    { id: 'knowledge-tools', label: 'Notes & Tools' },
    { id: 'reading-capture', label: 'Awareness' },
    { id: 'exploration', label: 'Exploration' },
    { id: 'evidence', label: 'Deep Research' },
    { id: 'decisions', label: 'Decision Support' },
    { id: 'problem-solving', label: 'Problem-Solving' },
    { id: 'writing', label: 'Creation' },
    { id: 'externalization', label: 'Externalization' },
    { id: 'education', label: 'Internalization' },
    { id: 'iteration', label: 'Iteration' },
    { id: 'maintenance', label: 'Maintenance' },
  ],
  health: [{ id: 'health', label: 'Health' }],
  money: [{ id: 'wealth', label: 'Finance & Wealth' }],
  life: [
    { id: 'life-home', label: 'Home' },
    // Wardrobe & Style moved from Hobbies (2026-11-23): clothes are household inventory.
    { id: 'style', label: 'Wardrobe & Style' },
  ],
  media: [
    { id: 'media-library', label: 'Library' },
    // One tab per family (Written, Watched, …) with type chips; the per-type views fold into it (2026-11-23).
    { id: 'media-formats', label: 'By format' },
  ],
  // PARA and planning are one list (2026-11-23): calendar, then capture → tasks → projects → areas → arcs → resources.
  // People & Places and Travel & Mobility moved from Home (2026-11-23): contacts, places and trips are planned.
  productivity: [
    { id: 'productivity', label: 'Planning' },
    { id: 'life-personal', label: 'People & Places' },
    { id: 'mobility', label: 'Travel & Mobility' },
  ],
  hobbies: [
    { id: 'hobbies', label: 'Hobby Studio' },
    // One heading per hobby stack, one tab per hobby (2026-11-24).
    { id: 'hobby-stack-deep-tech', label: 'Deep-Tech & Systems' },
    { id: 'hobby-stack-audio', label: 'Audio & Music' },
    { id: 'hobby-stack-visual', label: 'Visual, Design & Lifestyle' },
    { id: 'hobby-stack-physical', label: 'Physical & Exploration' },
    { id: 'hobby-stack-humanities', label: 'Humanities & Rhetoric' },
    { id: 'hobby-stack-language', label: 'Language' },
    { id: 'hobby-stack-gaming', label: 'Gaming & Digital Culture' },
    { id: 'hobby-stack-analog', label: 'Analog & Archival' },
    { id: 'hobby-stack-ritual', label: 'Ritual & Chemistry' },
    { id: 'hobby-stack-strategy', label: 'Abstract Strategy' },
    { id: 'hobby-stack-cinema', label: 'Repertory Cinema & Essay' },
    { id: 'music', label: 'Music' },
    { id: 'electronics', label: 'Electronics' },
    { id: 'homelab', label: 'Homelab' },
    // "Campaigns" separates running a game here from logging one you played (Media → Played → TTRPGs).
    { id: 'ttrpg', label: 'TTRPG Campaigns' },
  ],
  work: [
    { id: 'audit', label: 'Smart Contract Auditing' },
    { id: 'cti', label: 'Threat Intelligence' },
    { id: 'business', label: 'Business Admin' },
    { id: 'career', label: 'Career' },
  ],
  // Integrations and workspace administration gathered from Planning and Knowledge (2026-11-23).
  tools: [
    { id: 'integrations', label: 'Integrations' },
    // Life OS works across the whole workspace (explorer, relations, export), so it sits with the admin tools.
    { id: 'workspace-admin', label: 'Workspace' },
    // Security & Identity moved from Home (2026-11-23): account, key and recovery posture is admin, not household.
    { id: 'security', label: 'Security & Identity' },
    { id: 'files', label: 'Files' },
    { id: 'automation', label: 'Automation' },
  ],
};

/**
 * Tabs placed in another hub section than their plugin declares (view id → section mode id), or hidden
 * (null). Lets the navigation change without touching plugin ids, routes or stored data.
 */
const VIEW_PLACEMENT: Record<string, string | null> = {
  'routines-habits': 'health', 'meal-planner': 'health', 'workout-planner': 'health', 'health-tracker': 'health',
  // Health Tracker is one store with a tab per job (2026-11-23).
  'health-medications': 'health', 'health-symptoms': 'health',
  'health-appointments': 'health', 'health-profile': 'health', 'health-care-items': 'health',
  'finance-subscriptions': 'wealth', 'wishlist-purchases': 'wealth',
  'home-maintenance': 'life-home', 'home-inventory': 'life-home', 'paperless-records': 'life-home',
  // Household tabs (2026-11-24); documents sit with identity, and replace the empty Permits & Transport Passes list.
  'home-meters': 'life-home', 'home-housing': 'life-home', 'home-supplies': 'life-home', 'home-emergency': 'life-home',
  'home-documents': 'security', 'mobility-documents': null,
  'personal-crm': 'life-personal', 'places-library': 'life-personal',
  'travel-planner': 'mobility',
  // Journal joins the planning rhythm and covers reviews: PARA Review and Weekly Review are hidden (both were empty).
  'journal-reflection': 'productivity', 'para-review': null, 'life-os-review': null,
  // Capture lives in the Planner toolbar; the route stays for deep links.
  'para-capture': null, 'para-tasks': 'productivity', 'para-projects': 'productivity', 'para-areas': 'productivity',
  'para-goals': 'productivity', 'para-resources': 'productivity',
  // Archived records sit under each list ("Show archived"); the Archive route stays.
  'para-archive': null,
  // Integrations, files and workspace administration live in Tools.
  'caldav-sync': 'integrations', 'remote-notification-gateway': 'integrations', 'local-folder-bridge': 'integrations',
  'browser-extension': 'integrations', 'github-sync': 'integrations', 'web3-id': 'integrations',
  'workspace-capsules': 'workspace-admin', 'workspace-health': 'workspace-admin', 'workspace-time-machine': 'workspace-admin',
  'workspace-briefings': 'workspace-admin', 'graph-stats': 'workspace-admin', 'para-migration': 'workspace-admin',
  'life-os-explorer': 'workspace-admin', 'life-os-relations': 'workspace-admin', 'life-os-portability': 'workspace-admin',
  'universal-attachments': 'files', 'pdf-toolkit': 'files', 'managed-files': 'files',
  'praxis-tasks': 'automation',
  'semantic-search': 'knowledge-tools',
  // Audio DSP benchmarking lives with the hardware it runs on (2026-11-24).
  'hobby-audio-dsp': 'electronics',
  // Duplicates: PARA Tasks and PARA Capture hold the data; Todo and Universal Inbox stay addressable by route.
  // The Hobbies tab duplicated the Hobbies hub.
  todo: null, 'universal-inbox': null, 'hobby-studio': null,
};

/** Order overrides (view id → order) for tabs that must sit next to a tab from another plugin. */
const VIEW_ORDER: Record<string, number> = {
  // Planning: Planner & Calendar, the PARA flow, Focus and Journal, Archive last.
  planner: 30, 'para-capture': 41, 'para-tasks': 42, 'para-projects': 43, 'para-areas': 44, 'para-goals': 45,
  'para-resources': 46, focus: 50, 'journal-reflection': 55, 'para-archive': 60,
  'semantic-search': 99, // last in Notes & Tools
  // One auditing flow: engagement → scope and threats → findings → tests → reports → remediation → reference.
  'audit-core-browser': 10, 'audit-core-overview': 11, 'audit-core-scope': 12, 'audit-core-threats': 13, pipeline: 14,
  findings: 20, 'audit-core-findings': 21, 'audit-core-tests': 22,
  'audit-reports': 30, 'audit-core-report': 31, 'audit-core-remediation': 32, 'vuln-kb': 40,
};
const viewOrder = (view: ViewContribution): number => VIEW_ORDER[view.id] ?? view.order;
/** The mode a view is shown under, after placement; null when hidden from the navigation. */
export function placedMode(view: ViewContribution): string | undefined | null {
  if (view.id in VIEW_PLACEMENT) return VIEW_PLACEMENT[view.id];
  // Section dashboards are hidden (2026-11-23): each section opens on its first working tab. Routes stay valid.
  if (view.mode && view.label === 'Dashboard') return null;
  return view.mode;
}

const MODE_TO_HUB = new Map<string, string>();
for (const hub of HUB_MODES) {
  MODE_TO_HUB.set(hub.id, hub.id);
  for (const section of HUB_SECTIONS[hub.id] ?? []) MODE_TO_HUB.set(section.id, hub.id);
}

// Preserve the former organization route after replacing its sidebar section.
MODE_TO_HUB.set('organize', 'knowledge');
MODE_TO_HUB.set('research', 'knowledge');
// Former section ids, still declared by plugins as their mode.
MODE_TO_HUB.set('life-os', 'tools');
MODE_TO_HUB.set('para', 'productivity');
for (const family of ['Written', 'Seen', 'Watched', 'Listened', 'Spoken', 'Played', 'Live']) MODE_TO_HUB.set(family, 'media');

export function canonicalMode(id: string): string {
  return MODE_TO_HUB.get(id) ?? id;
}

export function modeSectionLabel(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const hub = canonicalMode(id);
  if (id === 'knowledge') return 'Deep Research';
  if (id === 'organize') return 'Maintenance';
  return HUB_SECTIONS[hub]?.find((section) => section.id === id)?.label;
}

/** Section label for one contributed view. Audit has two intentionally
 * different workflows that would otherwise expose duplicate Findings/Reports
 * labels in one undifferentiated list. */
export function viewSectionLabel(view: ViewContribution): string | undefined {
  if (view.id in VIEW_PLACEMENT) { const placed = VIEW_PLACEMENT[view.id]; return placed ? modeSectionLabel(placed) : undefined; }
  // Notes tools (notes, tags, the notes Graph and Canvas) stay together; Exploration has its own trail map.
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
  if (view.section) return view.section;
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
      return viewOrder(a) - viewOrder(b);
    });
}

/** The modes that currently have at least one active view, in nav order. */
export function activeModes(views: ViewContribution[]): ModeInfo[] {
  return HUB_MODES.filter((m) => views.some((v) => { const mode = placedMode(v); return Boolean(mode) && canonicalMode(mode!) === m.id; }));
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
