/* eslint-disable react-refresh/only-export-components -- the group surface is private; the module exports the group table and its transform */
// Tab groups (2026-11-24): several related tabs share one sidebar entry with a switcher on top.
// Members keep their plugin, route and data; they fold into the group through `parentViewId`,
// and the group renders whichever member the route names (HubView passes it as `currentView`).
import {
  BookOpenText, CircuitBoard, Clapperboard, CookingPot, Cpu, Dices, Gamepad2, Guitar, Languages, Layers3,
  Palette, ShoppingCart, Shirt, SlidersHorizontal, Camera, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/ui';
import type { ViewContribution, WorkspaceViewProps } from './types';

export interface TabGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Member view ids; the first one opens by default and decides where the group sits. */
  members: readonly string[];
}

export const TAB_GROUPS: readonly TabGroup[] = [
  // Hobby Studio
  { id: 'group-hobby-studio', label: 'Stack', icon: Layers3, members: ['hobby-stack', 'hobby-practice', 'hobby-fun'] },
  // Tech & Making
  { id: 'group-electronics-projects', label: 'Electronics projects', icon: CircuitBoard, members: ['electronics-projects', 'electronics-boards'] },
  { id: 'group-electronics-parts', label: 'Parts & orders', icon: ShoppingCart, members: ['electronics-parts', 'electronics-orders'] },
  { id: 'group-hardware-design', label: 'Hardware design', icon: Cpu, members: ['hobby-hardware-design', 'electronics-fpga'] },
  // Music
  { id: 'group-music-practice', label: 'Practice', icon: Guitar, members: ['music-practice', 'hobby-jazz-piano', 'hobby-guitar', 'hobby-music-theory'] },
  { id: 'group-music-production', label: 'Production', icon: SlidersHorizontal, members: ['music-track-lab', 'music-library', 'hobby-production'] },
  // Arts & Crafts
  { id: 'group-visual-art', label: 'Visual art', icon: Palette, members: ['hobby-drawing', 'hobby-design', 'hobby-art-appreciation'] },
  { id: 'group-style', label: 'Style', icon: Shirt, members: ['hobby-alt-fashion', 'hobby-charta'] },
  { id: 'group-analog', label: 'Analog', icon: Camera, members: ['hobby-film-photography', 'hobby-darkroom', 'hobby-zines'] },
  { id: 'group-kitchen', label: 'Kitchen', icon: CookingPot, members: ['hobby-cooking', 'hobby-gongfu-tea', 'hobby-fermentation'] },
  // Mind & Culture
  { id: 'group-theory-reading', label: 'Theory reading', icon: BookOpenText, members: ['hobby-psychoanalysis', 'hobby-critical-theory', 'hobby-social-science'] },
  { id: 'group-languages', label: 'Languages', icon: Languages, members: ['hobby-native-languages', 'hobby-french', 'hobby-mandarin'] },
  { id: 'group-cinema', label: 'Cinema & essays', icon: Clapperboard, members: ['hobby-arthouse', 'hobby-film-theory', 'hobby-video-essays'] },
  // Games
  { id: 'group-video-games', label: 'Video games', icon: Gamepad2, members: ['hobby-league', 'hobby-among-us', 'hobby-minecraft', 'hobby-pokemon', 'hobby-yugioh', 'hobby-rpg-maker', 'hobby-lets-plays'] },
  { id: 'group-ttrpg', label: 'TTRPG', icon: Dices, members: ['ttrpg-campaigns', 'ttrpg-world', 'ttrpg-sessions'] },
];

/** The switcher plus the member the route names (or the first member on the group's own route). */
function TabGroupSurface({ members, label, ...props }: WorkspaceViewProps & { members: ViewContribution[]; label: string }) {
  const active = members.find((member) => member.id === props.currentView) ?? members[0];
  const Active = active.component;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <nav aria-label={label} className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-1.5">
        {members.map((member) => {
          const Icon = member.icon;
          const current = member.id === active.id;
          return (
            <button
              key={member.id}
              type="button"
              aria-current={current ? 'page' : undefined}
              onClick={() => props.navigateView(member.id)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition-colors',
                current ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
              )}
            >
              <Icon className={cn('size-3.5', current && 'text-primary')} aria-hidden="true" />
              {member.label}
            </button>
          );
        })}
      </nav>
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <Active {...props} />
      </div>
    </div>
  );
}

const surfaces = new Map<string, { key: string; component: ViewContribution['component'] }>();

/**
 * Adds one view per group with at least two installed members and folds those members into it.
 * A group with a single installed member is skipped, so that member stays a plain tab.
 */
export function withTabGroups(views: ViewContribution[]): ViewContribution[] {
  const byId = new Map(views.map((view) => [view.id, view]));
  const parents = new Map<string, string>();
  const groups: ViewContribution[] = [];
  for (const group of TAB_GROUPS) {
    const members = group.members.map((id) => byId.get(id)).filter((view): view is ViewContribution => Boolean(view));
    if (members.length < 2) continue;
    // Rebuild the surface only when the installed members change, so the open tab keeps its state.
    const key = members.map((member) => member.id).join(',');
    let surface = surfaces.get(group.id);
    if (!surface || surface.key !== key) {
      const component = (props: WorkspaceViewProps) => <TabGroupSurface members={members} label={group.label} {...props} />;
      surface = { key, component };
      surfaces.set(group.id, surface);
    }
    const first = members[0];
    groups.push({ id: group.id, placeAs: first.id, label: group.label, icon: group.icon, order: first.order, mode: first.mode, section: first.section, component: surface.component });
    for (const member of members) parents.set(member.id, group.id);
  }
  if (groups.length === 0) return views;
  return [...views.map((view) => parents.has(view.id) ? { ...view, parentViewId: parents.get(view.id) } : view), ...groups];
}
