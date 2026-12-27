import { Bookmark, CalendarClock, FileCheck2, FolderOpen, Gauge, Gavel, Inbox, LayoutDashboard, Package, PackageOpen, Play, Rocket, SearchCheck, ShieldCheck, Store, Undo2, Zap, type LucideIcon } from 'lucide-react';
import type { ViewContribution } from '../plugins/types';

/** The shell renders these itself (Workspace.tsx); here they only take their place in the hubs. */
const builtin = (id: string, label: string, icon: LucideIcon, order: number): ViewContribution => ({ id, label, icon, order, mode: 'builtin', component: () => null });

export const BUILTIN_VIEWS: readonly ViewContribution[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, order: 35, mode: 'time-tasks', component: () => null },
  builtin('triage', 'Triage', Inbox, 1),
  builtin('approvals', 'Decisions', Gavel, 10),
  builtin('audit-pack', 'Audit pack', ShieldCheck, 90),
  builtin('executions', 'Workflow runs', Play, 20),
  builtin('flight-deck', 'Flight Deck', Gauge, 0),
  builtin('workspaces', 'Workspaces', FolderOpen, 1),
  builtin('missions', 'Missions', Rocket, 10),
  builtin('triggers', 'Triggers', Zap, 15),
  builtin('scheduled-runs', 'Scheduled runs', CalendarClock, 95),
  builtin('contexts', 'Contexts', Bookmark, 10),
  builtin('dossiers', 'Dossiers & Receipts', FileCheck2, 5),
  builtin('property-queries', 'Property queries', SearchCheck, 98),
  builtin('marketplace', 'Marketplace', Store, 10),
  builtin('packs', 'Packs', Package, 20),
  builtin('pack-studio', 'Pack Studio', PackageOpen, 30),
  builtin('recovery', 'Recovery', Undo2, 95),
];
export const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_VIEWS.map((view) => view.id));
