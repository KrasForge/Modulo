import {
  Clock,
  History,
  Inbox,
  Send,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/ui';
import type { InboxSectionId } from './inboxHubModel';

export interface InboxHubSidebarCounts {
  triage: number;
  captures: number;
  decisions: number;
  outbound: number;
  waiting: number;
}

export interface InboxHubSidebarProps {
  activeSection: InboxSectionId;
  onSelectSection: (section: InboxSectionId) => void;
  counts: InboxHubSidebarCounts;
  className?: string;
}

interface SidebarNavItem {
  id: InboxSectionId;
  label: string;
  icon: LucideIcon;
  shortcut: '1' | '2' | '3' | '4' | '5' | '6';
  countKey?: keyof InboxHubSidebarCounts;
}

const PRIMARY_ITEMS: readonly SidebarNavItem[] = [
  { id: 'triage', label: 'Inbox', icon: Inbox, shortcut: '1', countKey: 'triage' },
  { id: 'captures', label: 'Captures', icon: Sparkles, shortcut: '2', countKey: 'captures' },
  { id: 'decisions', label: 'Decisions', icon: ShieldCheck, shortcut: '3', countKey: 'decisions' },
  { id: 'outbound', label: 'Outbound Airlock', icon: Send, shortcut: '4', countKey: 'outbound' },
  { id: 'waiting', label: 'Waiting & Snoozed', icon: Clock, shortcut: '5', countKey: 'waiting' },
];

const SECONDARY_ITEMS: readonly SidebarNavItem[] = [
  { id: 'history', label: 'History & Ledger', icon: History, shortcut: '6' },
];

export function InboxHubSidebar({
  activeSection,
  onSelectSection,
  counts,
  className,
}: InboxHubSidebarProps) {
  return (
    <aside
      aria-label="Inbox navigation"
      data-testid="inbox-hub-sidebar"
      className={cn(
        'hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex',
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onSelectSection('triage')}
        className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/50"
      >
        <Inbox className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">Inbox</span>
      </button>

      <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
        <div className="flex flex-col gap-0.5">
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            const count = item.countKey ? counts[item.countKey] : 0;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                data-testid={`inbox-nav-${item.id}`}
                onClick={() => onSelectSection(item.id)}
                className={cn(
                  'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
                  active
                    ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {count > 0 && (
                  <span
                    data-testid={`inbox-count-${item.id}`}
                    className={cn(
                      'shrink-0 text-xs font-medium tabular-nums',
                      active ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="border-t border-border pt-2">
          {SECONDARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                data-testid={`inbox-nav-${item.id}`}
                onClick={() => onSelectSection(item.id)}
                className={cn(
                  'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
                  active
                    ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </aside>
  );
}
