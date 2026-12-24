import { useEffect, useReducer } from 'react';
import { authService } from '../../auth/authService';
import { offlineNotes, OFFLINE_NOTES_EVENT } from '../../../services/workspaceOfflineNotes';
import { useWaitingCaptures } from '../inbox/useWaitingCaptures';
import type { HostTone } from './hostStatus';

export interface SyncState { text: string; tone: HostTone }

/** State of the queue of changes that this device still has to send. */
export function useSyncState(waiting?: { pending: number; conflicts: number }): SyncState {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = authService.subscribeSession?.(redraw);
    window.addEventListener(OFFLINE_NOTES_EVENT, redraw);
    return () => { stop?.(); window.removeEventListener(OFFLINE_NOTES_EVENT, redraw); };
  }, []);
  const captures = useWaitingCaptures();
  let notes: { conflict?: unknown; error?: unknown }[] = [];
  try { notes = Object.values(offlineNotes()?.snapshot().pending ?? {}); } catch { /* the notice about the note cache tells it */ }
  const pending = notes.length + captures.length + (waiting?.pending ?? 0);
  const conflicts = notes.filter((edit) => edit.conflict || edit.error).length + captures.filter((one) => one.refused).length + (waiting?.conflicts ?? 0);
  const changes = `${pending} change${pending === 1 ? '' : 's'}`;
  if (conflicts) return { text: `${conflicts} of ${changes} need${conflicts === 1 ? 's' : ''} a decision`, tone: 'full' };
  if (authService.isOffline?.()) return { text: pending ? `Offline, ${changes} waiting` : 'Offline', tone: 'busy' };
  return pending ? { text: `Sending ${changes}`, tone: 'busy' } : { text: 'Everything is saved', tone: 'calm' };
}
