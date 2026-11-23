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
  // Health and Money were split out of Life (2026-11-23); Life is now Home (household, people, admin).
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
    { id: 'life-personal', label: 'People & Places' },
    { id: 'security', label: 'Security & Identity' },
    { id: 'mobility', label: 'Travel & Mobility' },
  ],
  media: [
    { id: 'media-library', label: 'Library' },
    { id: 'Written', label: 'Written' },
    { id: 'Seen', label: 'Seen' },
    { id: 'Watched', label: 'Watched' },
    { id: 'Listened', label: 'Listened' },
    { id: 'Spoken', label: 'Spoken' },
    { id: 'Played', label: 'Played' },
    { id: 'Live', label: 'Live' },
  ],
  productivity: [
    { id: 'productivity', label: 'Planning' },
    // PARA moved from Life (2026-11-23): its projects, tasks and reviews are planning; Life keeps the areas.
    { id: 'para', label: 'PARA' },
  ],
  hobbies: [
    { id: 'hobbies', label: 'Hobby Studio' },
    { id: 'music', label: 'Music' },
    { id: 'electronics', label: 'Electronics' },
    { id: 'homelab', label: 'Homelab' },
    { id: 'style', label: 'Wardrobe & Style' },
    { id: 'ttrpg', label: 'TTRPG' },
  ],
  work: [
    { id: 'audit', label: 'Smart Contract Auditing' },
    { id: 'cti', label: 'Threat Intelligence' },
    { id: 'business', label: 'Business Admin' },
    { id: 'career', label: 'Career' },
  ],
  tools: [
    { id: 'tools', label: 'Tools' },
    // Life OS works across the whole workspace (explorer, relations, export), so it lives with the tools.
    { id: 'life-os', label: 'Life OS' },
  ],
};

/**
 * Tabs placed in another hub section than their plugin declares (view id → section mode id), or hidden
 * (null). Lets the navigation change without touching plugin ids, routes or stored data.
 */
const VIEW_PLACEMENT: Record<string, string | null> = {
  'routines-habits': 'health', 'meal-planner': 'health', 'workout-planner': 'health', 'health-tracker': 'health',
  'finance-subscriptions': 'wealth', 'wishlist-purchases': 'wealth',
  'home-maintenance': 'life-home', 'home-inventory': 'life-home', 'paperless-records': 'life-home',
  'personal-crm': 'life-personal', 'travel-planner': 'life-personal', 'places-library': 'life-personal', 'journal-reflection': 'life-personal',
  // Weekly Review sits with PARA's Review in Planning; the Hobbies tab duplicated the Hobbies hub.
  'life-os-review': 'productivity',
  'hobby-studio': null,
};
/** The mode a view is shown under, after placement; null when hidden from the navigation. */
export function placedMode(view: ViewContribution): string | undefined | null {
  return view.id in VIEW_PLACEMENT ? VIEW_PLACEMENT[view.id] : view.mode;
}

const MODE_TO_HUB = new Map<string, string>();
for (const hub of HUB_MODES) {
  MODE_TO_HUB.set(hub.id, hub.id);
  for (const section of HUB_SECTIONS[hub.id] ?? []) MODE_TO_HUB.set(section.id, hub.id);
}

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
  if (view.mode === 'audit') return view.id.startsWith('audit-core-') ? 'Audit Core Output' : 'Audit Workspace';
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
    .filter((v) => { const mode = placedMode(v); return Boolean(mode) && (!v.parentViewId || !viewIds.has(v.parentViewId)) && canonicalMode(mode!) === canonical; })
    .sort((a, b) => {
      const aSection = viewSectionLabel(a);
      const bSection = viewSectionLabel(b);
      const sectionDifference = (sectionOrder.get(aSection ?? '') ?? sectionOrder.get(placedMode(a)!) ?? 0)
        - (sectionOrder.get(bSection ?? '') ?? sectionOrder.get(placedMode(b)!) ?? 0);
      if (sectionDifference !== 0) return sectionDifference;
      return a.order - b.order;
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
