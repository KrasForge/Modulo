import {
  Clock,
  Inbox,
  Layers,
  Mail,
  MessageSquareLock,
  Radio,
  Rss,
  Scale,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/ui';
import type { InboxSectionId } from './inboxHubModel';
import type { Lens } from '../plugins/modes';

export interface InboxHubSidebarCounts {
  unifiedTriage: number;
  capturesDrops: number;
  approvalsOutbound: number;
  waitingClocks: number;
}

export interface InboxHubSidebarProps {
  activeSection: InboxSectionId;
  onSelectSection: (section: InboxSectionId) => void;
  counts: InboxHubSidebarCounts;
  lens?: Lens;
  className?: string;
}

interface SidebarNavItem {
  id: InboxSectionId;
  label: string;
  icon: LucideIcon;
  shortcut?: '1' | '2' | '3' | '4';
  countKey?: keyof InboxHubSidebarCounts;
}

const PRIMARY_ITEMS: readonly SidebarNavItem[] = [
  {
    id: 'unified_triage',
    label: 'Unified Triage',
    icon: Layers,
    shortcut: '1',
    countKey: 'unifiedTriage',
  },
  {
    id: 'captures_drops',
    label: 'Captures & Drops',
    icon: Sparkles,
    shortcut: '2',
    countKey: 'capturesDrops',
  },
  {
    id: 'approvals_outbound',
    label: 'Approvals & Outbound',
    icon: ShieldCheck,
    shortcut: '3',
    countKey: 'approvalsOutbound',
  },
  {
    id: 'waiting_clocks',
    label: 'Waiting & Clocks',
    icon: Clock,
    shortcut: '4',
    countKey: 'waitingClocks',
  },
];

const CHANNEL_ITEMS: readonly SidebarNavItem[] = [
  { id: 'mail_letters', label: 'Mail & Letters', icon: Mail },
  { id: 'matrix_drops', label: 'Matrix & Intake Drops', icon: MessageSquareLock },
  { id: 'people_crm', label: 'People & CRM', icon: Users },
  { id: 'posse_briefings', label: 'POSSE & Briefings', icon: Send },
];

const SIGNAL_RADAR_ITEMS: readonly SidebarNavItem[] = [
  { id: 'feeds_forums', label: 'Feeds & Forums', icon: Rss },
  { id: 'bounty_cves', label: 'Bounty & CVE Radar', icon: ShieldAlert },
];

const GOVERNANCE_ITEMS: readonly SidebarNavItem[] = [
  { id: 'decision_ledger', label: 'Decision Ledger', icon: Scale },
  { id: 'routing_rules', label: 'Routing & Quiet Rules', icon: SlidersHorizontal },
];

/**
 * Calm standard w-52 Inbox Hub sidebar matching WorkProjectHub.tsx.
 * - Primary Views carry 1-4 shortcut hints and live counts.
 * - Signal Radar is hidden under Off-Hours Focus Lens (INBOX-INV-05)
 *   and intentionally renders zero badge numbers (INBOX-INV-04).
 */
export function InboxHubSidebar({
  activeSection,
  onSelectSection,
  counts,
  lens = 'standard',
  className,
}: InboxHubSidebarProps) {
  const showSignalRadar = lens !== 'off-hours';

  return (
    <aside
      aria-label="Inbox Hub navigation"
      data-testid="inbox-hub-sidebar"
      className={cn(
        'hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex',
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onSelectSection('unified_triage')}
        className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/50"
      >
        <Inbox className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">Inbox</span>
      </button>

      <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
        {/* Primary Views (1-4) */}
        <div className="flex flex-col gap-0.5 border-b border-border pb-2">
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
                  'flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors',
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
                      'shrink-0 rounded-full px-1.5 py-0.5 text-xxs font-medium tabular-nums',
                      active
                        ? 'bg-primary/15 text-primary'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {count}
                  </span>
                )}
                {item.shortcut && (
                  <kbd className="shrink-0 rounded border border-border/80 bg-background/60 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                    {item.shortcut}
                  </kbd>
                )}
              </button>
            );
          })}
        </div>

        {/* Channels */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Channels
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            {CHANNEL_ITEMS.map((item) => {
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
                    'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Signal Radar: Hidden when lens === 'off-hours' (INBOX-INV-05), zero badge numbers (INBOX-INV-04) */}
        {showSignalRadar && (
          <div data-testid="inbox-sidebar-signal-radar">
            <div className="mb-1 flex items-center gap-1.5 px-2">
              <Radio className="size-3 text-muted-foreground/80" aria-hidden="true" />
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                Signal Radar
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              {SIGNAL_RADAR_ITEMS.map((item) => {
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
                      'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                      active
                        ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Governance */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Governance
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            {GOVERNANCE_ITEMS.map((item) => {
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
                    'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>
    </aside>
  );
}
