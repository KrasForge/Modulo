/* eslint-disable react-refresh/only-export-components -- the group surface is private; the module exports the group table and its transform */
// Tab groups (2026-11-24): several related tabs share one sidebar entry with a switcher on top.
// Members keep their plugin, route and data; they fold into the group through `parentViewId`,
// and the group renders whichever member the route names (HubView passes it as `currentView`).
import {
  ArrowLeftRight, BookOpenCheck, BookOpenText, Brain, Briefcase, Bug, Building2, Camera, Car, CircuitBoard, Clapperboard, ClipboardCheck, Compass, CookingPot,
  Dices, Dumbbell, Eye, Feather, FlaskConical, Gamepad2, GraduationCap, Guitar, Home, IdCard, KanbanSquare, Landmark, Languages, Layers3, Microscope, Network, PackageSearch, Palette,
  Radar, Receipt, Repeat, Rss, Scale, ScrollText, Server, ShieldAlert, ShieldCheck, Shirt, SlidersHorizontal, Terminal, UserRound, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/ui';
import { useInHubTopBar } from './hubChrome';
import type { ViewContribution, WorkspaceViewProps } from './types';

export interface TabGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Member view ids; the first one opens by default and decides where the group sits. */
  members: readonly string[];
  /** Secondary view ids folded into the group (routable directly without taking a top-bar tab). */
  folded?: readonly string[];
  /** Views with records of the user that belong here without a tab of their own: a menu at the end of the switcher. */
  records?: readonly string[];
}

export const TAB_GROUPS: readonly TabGroup[] = [
  // Life → Hobbies & Play
  { id: 'group-hobby-studio', label: 'Hobby Stack', icon: Layers3, members: ['hobby-stack', 'hobby-practice', 'hobby-fun'] },
  { id: 'group-video-games', label: 'Games', icon: Gamepad2, members: ['hobby-league', 'hobby-among-us', 'hobby-minecraft', 'hobby-pokemon', 'hobby-yugioh', 'hobby-go', 'hobby-rpg-maker', 'hobby-lets-plays'] },
  { id: 'group-ttrpg', label: 'TTRPG', icon: Dices, members: ['ttrpg-campaigns', 'ttrpg-world', 'ttrpg-sessions'] },
  { id: 'group-cinema', label: 'Cinema & Culture', icon: Clapperboard, members: ['hobby-arthouse', 'hobby-film-theory', 'hobby-video-essays', 'hobby-rock-bands'] },
  // Work → Engineering & Lab (streamlined to 2–4 crisp tabs per workbench; secondary views stay routable via folded)
  { id: 'group-software-engineering', label: 'Software Engineering', icon: Terminal, members: ['swe-specs', 'swe-scope', 'swe-execution', 'swe-flow'], folded: ['swe-schedule', 'swe-worktrees', 'swe-governance', 'hobby-full-stack', 'hobby-low-level', 'hobby-security-research'] },
  { id: 'group-electronics-silicon', label: 'Electronics & Silicon', icon: CircuitBoard, members: ['hw-system', 'hw-fpga', 'hw-governance'], folded: ['hw-fab', 'hw-boards', 'hw-rtl'] },
  // Work → Infrastructure & Ops
  { id: 'group-homelab-oikos', label: 'Homelab & Oikos Ops', icon: Server, members: ['homelab-services', 'homelab-backups'], folded: ['homelab-slices', 'homelab-custody', 'homelab-operations', 'homelab-assets'] },
  { id: 'group-bench-lab-ops', label: 'Bench Lab & Test Ops', icon: Microscope, members: ['bench-bringup', 'bench-stock'], folded: ['bench-instruments', 'bench-dsp'] },
  // Life → Inventory (3 cohesive Home groups + Vehicles + unified Wardrobe & Style; engineering parts/homelab stay in Work)
  { id: 'group-home-items', label: 'Items & Supplies', icon: PackageSearch, members: ['home-inventory', 'home-supplies'] },
  { id: 'group-home-utilities', label: 'Home & Utilities', icon: Home, members: ['home-housing', 'home-meters', 'home-maintenance', 'home-emergency'] },
  { id: 'group-home-documents', label: 'Documents & Records', icon: IdCard, members: ['home-documents', 'paperless-records'] },
  { id: 'group-vehicles', label: 'Vehicles', icon: Car, members: ['mobility-vehicles', 'mobility-operations'] },
  // Work → Security & Auditing (Smart Contract Auditing flow)
  { id: 'group-audit-engagement', label: 'Engagement & Scope', icon: ShieldCheck, members: ['audit-core-browser', 'audit-core-overview', 'audit-core-scope', 'audit-core-threats', 'pipeline'] },
  { id: 'group-audit-findings', label: 'Findings & Tests', icon: Bug, members: ['findings', 'audit-core-findings', 'audit-core-tests'] },
  { id: 'group-audit-delivery', label: 'Reports & Remediation', icon: ScrollText, members: ['audit-reports', 'audit-core-report', 'audit-core-remediation'] },
  // Work → Security & Auditing (Threat Intelligence pillars)
  { id: 'group-cti-analysis', label: 'Graph & ATT&CK', icon: Network, members: ['cti-graph', 'cti-attack'] },
  { id: 'group-cti-entities', label: 'Threat Landscape', icon: ShieldAlert, members: ['cti-actors', 'cti-campaigns', 'cti-malware', 'cti-identities', 'cti-victims'] },
  { id: 'group-cti-observables', label: 'IOCs & Ops', icon: Radar, members: ['cti-indicators', 'cti-infrastructure', 'cti-transactions', 'cti-leads', 'cti-watches', 'cti-enrichment', 'cti-tasks'] },
  { id: 'group-cti-reporting', label: 'Findings & Exchange', icon: Briefcase, members: ['cti-findings', 'cti-disclosures', 'cti-exchange', 'cti-taxii'] },
  // Work → Business Ops & Career
  { id: 'group-business-ops', label: 'Client & Business Ops', icon: Building2, members: ['business-directory', 'business-contracts', 'business-obligations', 'business-operations', 'business-reconciliation', 'time'] },
  { id: 'group-career', label: 'Career & Portfolio', icon: UserRound, members: ['career-portfolio', 'career-records', 'career-projects', 'career-profiles', 'career-opportunities'] },
  // Life → Finance (4 focused groups replacing 11+ scattered tabs; Bank ledger folded into Cashflow/Transactions)
  { id: 'group-finance-cashflow', label: 'Cashflow', icon: ArrowLeftRight, members: ['finance-review', 'wealth-cashflow', 'finance-budget'], folded: ['finance-ledger'] },
  { id: 'group-finance-wealth', label: 'Wealth', icon: Landmark, members: ['wealth-balance-sheet', 'wealth-investments-goals', 'finance-goals'] },
  { id: 'group-finance-recurring', label: 'Recurring & Wishlist', icon: Repeat, members: ['finance-subscriptions', 'wishlist-purchases'] },
  { id: 'group-accounting', label: 'Taxes & Books', icon: Receipt, members: ['finance-tax', 'books', 'invoices', 'vault'] },
  // Music & Creative Studio
  { id: 'group-music-practice', label: 'Practice', icon: Guitar, members: ['music-practice', 'hobby-jazz-piano', 'hobby-guitar', 'hobby-music-theory'] },
  { id: 'group-music-production', label: 'Music Production', icon: SlidersHorizontal, members: ['music-track-lab', 'music-library', 'hobby-production'] },
  { id: 'group-visual-art', label: 'Visual Art', icon: Palette, members: ['hobby-drawing', 'hobby-design', 'hobby-art-appreciation'] },
  { id: 'group-analog', label: 'Analog & Print', icon: Camera, members: ['hobby-film-photography', 'hobby-darkroom', 'hobby-zines'] },
  // Life → Wardrobe, Training & Food
  { id: 'group-style', label: 'Wardrobe & Style', icon: Shirt, members: ['wardrobe-closet', 'style-studio', 'hobby-alt-fashion'] },
  { id: 'group-training', label: 'Training', icon: Dumbbell, members: ['workout-planner', 'hobby-weightlifting', 'hobby-running'] },
  { id: 'group-kitchen', label: 'Food & Kitchen', icon: CookingPot, members: ['meal-planner', 'hobby-cooking', 'hobby-gongfu-tea', 'hobby-fermentation'] },
  // Mind & Culture (Knowledge → Study & Practice)
  { id: 'group-theory-reading', label: 'Theory reading', icon: BookOpenText, members: ['hobby-psychoanalysis', 'hobby-critical-theory', 'hobby-social-science'] },
  { id: 'group-languages', label: 'Languages', icon: Languages, members: ['hobby-native-languages', 'hobby-french', 'hobby-mandarin'] },
  // Knowledge — Intake Modes (merge overlapping sibling views while preserving all tools & routes)
  { id: 'group-awareness-feeds', label: 'Feeds & Newsletters', icon: Rss, members: ['feeds-reading-inbox', 'newsletter-inbox'] },
  { id: 'group-awareness-watch', label: 'Watchlists & Pages', icon: Eye, members: ['topic-watchlists', 'watched-pages'] },
  { id: 'group-exploration-session', label: 'Explore', icon: Compass, members: ['information-intake', 'exploration-history', 'exploration-questions'] },
  { id: 'group-research-projects', label: 'Research & Literature', icon: FlaskConical, members: ['deep-research-projects', 'literature-search'] },
  { id: 'group-research-evidence', label: 'Sources & Claims', icon: BookOpenCheck, members: ['evidence-library', 'evidence-claims', 'evidence-reproducibility'] },
  { id: 'group-problem-solving', label: 'Problems', icon: KanbanSquare, members: ['problem-board', 'noesis-problem', 'recurring-problems'] },
  { id: 'group-decision-support', label: 'Decisions', icon: Scale, members: ['decision-journal', 'noesis-decision', 'analysis-decisions'] },
  { id: 'group-writing', label: 'Writing', icon: Feather, members: ['writing-manuscripts', 'writing-editorial', 'writing-publishing', 'review-comments'] },
  { id: 'group-procedures', label: 'Playbooks & SOPs', icon: ClipboardCheck, members: ['noesis-playbooks', 'personal-sops', 'executable-runbooks'] },
  { id: 'group-learning-tracks', label: 'Courses & Curriculum', icon: GraduationCap, members: ['education-core', 'personal-curriculum'] },
  { id: 'group-active-recall', label: 'Flashcards & Practice', icon: Brain, members: ['flashcards-spaced-repetition', 'noesis-practice'] },
];

/** The switcher plus the member the route names (or the first member on the group's own route). */
function TabGroupSurface({ members, folded, records, label, ...props }: WorkspaceViewProps & { members: ViewContribution[]; folded: ViewContribution[]; records: ViewContribution[]; label: string }) {
  const inHubTopBar = useInHubTopBar();
  const visible = [...members, ...records];
  const all = [...members, ...folded, ...records];
  const active = all.find((member) => member.id === props.currentView) ?? members[0];
  const Active = active.component;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!inHubTopBar && (
        <nav aria-label={label} className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-1">
          {visible.map((member) => {
            const Icon = member.icon;
            const current = member.id === active.id;
            return (
              <button
                key={member.id}
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => props.navigateView(member.id)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors',
                  current ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                )}
              >
                <Icon className={cn('size-3.5', current && 'text-primary')} aria-hidden="true" />
                {member.label}
              </button>
            );
          })}
        </nav>
      )}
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
    const folded = (group.folded ?? []).map((id) => byId.get(id)).filter((view): view is ViewContribution => Boolean(view));
    const records = (group.records ?? []).map((id) => byId.get(id)).filter((view): view is ViewContribution => Boolean(view));
    const key = [...members, ...folded, ...records].map((member) => member.id).join(',');
    let surface = surfaces.get(group.id);
    if (!surface || surface.key !== key) {
      const component = (props: WorkspaceViewProps) => <TabGroupSurface members={members} folded={folded} records={records} label={group.label} {...props} />;
      surface = { key, component };
      surfaces.set(group.id, surface);
    }
    const first = members[0];
    groups.push({ id: group.id, placeAs: first.id, groupMembers: members, ...(records.length && { groupRecords: records }), label: group.label, icon: group.icon, order: first.order, mode: first.mode, section: first.section, component: surface.component });
    for (const member of [...members, ...folded, ...records]) parents.set(member.id, group.id);
  }
  if (groups.length === 0) return views;
  return [...views.map((view) => parents.has(view.id) ? { ...view, parentViewId: parents.get(view.id) } : view), ...groups];
}
