import { CircleParking, LogOut, Moon, Settings, Sun } from 'lucide-react';
import {
  Avatar, AvatarFallback, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui';
import { inProgress, SLOTS } from '../contexts/focusContexts';
import type { ContextActions } from '../contexts/useFocusContexts';
import type { Lens } from '../plugins/modes';
import { describeHost, hostTone, type HostStatus, type HostTone } from './hostStatus';
import { RAIL_TARGET } from './railTarget';
import type { SyncState } from './syncState';

const MENU_ITEM = 'min-h-12 gap-3 text-sm';

const TONES: Record<HostTone, string> = { calm: 'bg-success', busy: 'bg-warning', full: 'bg-destructive' };

/** Work in progress and load of the host. */
export function WorkPill({ contexts, host, onOpen }: { contexts: ContextActions; host: HostStatus | null; onOpen: () => void }) {
  const working = inProgress(contexts.state);
  const limit = contexts.state.limit ?? SLOTS;
  const active = working.find((one) => one.slot === contexts.state.active);
  const label = `Work in progress: ${working.length} of ${limit}${host ? `. Host: ${describeHost(host)}` : ''}`;
  return <>
    <button type="button" onClick={onOpen} aria-label={label} title={label}
      className={cn(RAIL_TARGET, 'flex-col gap-1 border border-border text-muted-foreground hover:text-foreground')}>
      <span className="text-[10px] font-medium leading-none">WIP</span>
      <span className={cn('font-mono text-xs leading-none', working.length >= limit && 'text-warning')}>{working.length}/{limit}</span>
      {host && <span aria-hidden="true" data-tone={hostTone(host)} className={cn('h-1 w-6 rounded-full', TONES[hostTone(host)])} />}
    </button>
    {active && <button type="button" onClick={() => contexts.parkContext(active.slot)} aria-label={`Park ${active.name}`} title={`Park ${active.name}`}
      className={cn(RAIL_TARGET, 'text-muted-foreground hover:text-foreground')}><CircleParking className="size-5" aria-hidden="true" /></button>}
  </>;
}

/** Off-Hours leaves creative work, Media, Life and personal captures; engineering work and gates are out of sight. */
export function LensSwitch({ lens, onChange, className }: { lens: Lens; onChange: (next: Lens) => void; className?: string }) {
  const off = lens === 'off-hours';
  return <button type="button" role="switch" aria-checked={off} aria-label="Off-Hours" title={off ? 'Off-Hours: engineering work and gates are hidden' : 'Standard: everything is shown'}
    onClick={() => onChange(off ? 'standard' : 'off-hours')} className={cn(RAIL_TARGET, off ? 'text-primary' : 'text-muted-foreground hover:text-foreground', className)}>
    {off ? <Moon className="size-5" aria-hidden="true" /> : <Sun className="size-5" aria-hidden="true" />}
  </button>;
}

export interface Identity { label: string; sub?: string; initials: string }

/** Who is signed in, the profile of the installation and the state of the queue. */
export function IdentityPill({ identity, profile, sync, onSettings, onLogout }: { identity: Identity; profile?: string; sync: SyncState; onSettings: () => void; onLogout: () => void }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" aria-label={`Account: ${identity.label}. ${sync.text}`} className={RAIL_TARGET}>
        <Avatar className="size-8"><AvatarFallback className="text-xxs">{identity.initials || '?'}</AvatarFallback></Avatar>
        <span aria-hidden="true" data-tone={sync.tone} className={cn('absolute bottom-2 right-2 size-2.5 rounded-full border-2 border-background', TONES[sync.tone])} />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="right" align="end" className="min-w-56">
      <DropdownMenuLabel>
        <span className="block truncate text-xs">{identity.label}</span>
        {identity.sub && <span className="block truncate text-xxs font-normal text-muted-foreground">{identity.sub}</span>}
        <span className="mt-1 block text-xxs font-normal text-muted-foreground">{profile ? `Profile ${profile} · ` : ''}{sync.text}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem className={MENU_ITEM} onClick={onSettings}><Settings className="size-4" aria-hidden="true" />Settings, plugins and recovery</DropdownMenuItem>
      <DropdownMenuItem className={cn(MENU_ITEM, 'mt-2')} onClick={onLogout}><LogOut className="size-4" aria-hidden="true" />Log out</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
