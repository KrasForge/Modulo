import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useServerWorkspaceStore, type StoreUpdate } from '../useWorkspaceStore';
import { missionsApi } from '../missions/missionsApi';
import { capture, inProgress, isFull, leave, NO_CONTEXTS, park, readChord, restore, runIdOf, SLOTS, start, validateContexts, type ContextExtras, type FocusContexts, type Place } from './focusContexts';
import { capsules, type WorktreeState } from './capsule';
import type { Resumed } from './CapsuleNotice';

export const CONTEXTS_VIEW = 'contexts';

interface Shell {
  root: RefObject<HTMLElement | null>;
  where: Pick<Place, 'path' | 'label' | 'noteId' | 'editMode' | 'search'>;
  /** Opens the view of a place. */
  open: (place: Place) => void;
  openOverview: () => void;
  notify: (title: string, description?: string, failed?: boolean) => void;
}

export interface ContextActions {
  state: FocusContexts;
  ready: boolean;
  update: (next: StoreUpdate<FocusContexts>) => void;
  resume: (slot: number) => void;
  /** Puts a context aside, the active one with the place on screen. `nextVerification` replaces the check that was noted. */
  parkContext: (slot: number, nextVerification?: string) => void;
  /** Runs `go` once there is room for one more; above the limit it first asks to park one. */
  withRoom: (what: string, go: () => void) => void;
  /** What waits for room. */
  waiting: { what: string; cancel: () => void } | null;
  /** Begins a context at a place that is not open yet, and opens it. */
  begin: (name: string, path: string, extras?: ContextExtras) => void;
  /** The working copy of the context resumed last, compared with how it was parked. */
  resumed: Resumed | null;
  compareAgain: () => void;
  closeResumed: () => void;
  /** A context for the place that was open before the overview. */
  startHere: () => void;
  /** To be called before the overview is opened. */
  beforeOverview: () => void;
}

/** Keeps the contexts of the account and listens to their keys. */
export function useFocusContexts(shell: Shell): ContextActions {
  const [state, setState, ready = false] = useServerWorkspaceStore('contexts', 'list', 'modulo.workspace.contexts', NO_CONTEXTS, validateContexts);
  const latest = useRef({ shell, state, ready });
  latest.current = { shell, state, ready };
  const last = useRef<Place | null>(null);
  const stopRestoring = useRef<() => void>(() => undefined);

  const [waiting, setWaiting] = useState<{ what: string; go: () => void } | null>(null);
  const [resumed, setResumed] = useState<Resumed | null>(null);

  const compare = useCallback((slot: number, name: string, parked: WorktreeState) => {
    setResumed({ slot, name, parked, result: null });
    const show = (result: Resumed['result']) => setResumed((current) => (current?.parked === parked ? { ...current, result } : current));
    void capsules.compare(parked).then(show, (error: unknown) => show(error instanceof Error ? error : new Error('Techne did not answer.')));
  }, []);

  /** The place on screen. In the overview it is the one before it. */
  const here = useCallback((): Place | null => {
    const { root, where } = latest.current.shell;
    if (where.path.startsWith(`/app/${CONTEXTS_VIEW}`)) return last.current;
    return root.current ? capture(root.current, where) : null;
  }, []);

  const update = useCallback((next: StoreUpdate<FocusContexts>) => {
    if (!latest.current.ready) return;
    setState(next);
  }, [setState]);

  const remember = useCallback(() => {
    const place = here();
    last.current = place;
    if (place && latest.current.state.active !== null) update((current) => leave(current, place, new Date().toISOString()));
  }, [here, update]);

  const resume = useCallback((slot: number) => {
    const { shell: now, state: list, ready: loaded } = latest.current;
    if (!loaded) return;
    const target = list.contexts.find((one) => one.slot === slot);
    if (!target) return now.notify(`There is no context ${slot}`, 'Alt+Shift+S starts one here.');
    const overview = now.where.path.startsWith(`/app/${CONTEXTS_VIEW}`);
    if (slot === list.active && !overview) return now.notify(`This is context ${slot}: ${target.name}`);
    if (target.parked && isFull({ ...list, contexts: list.contexts.filter((one) => one.slot !== slot) })) {
      return now.notify('No room to resume it', `WIP ceiling (${inProgress(list).length}/${list.limit ?? SLOTS}) reached. Run /park or finish one in progress first.`);
    }
    const place = overview ? null : here();
    const at = new Date().toISOString();
    const runId = target.parked ? runIdOf(target) : undefined;
    update((current) => {
      const left = place ? leave(current, place, at) : current;
      return { ...left, active: slot, contexts: left.contexts.map((one) => (one.slot === slot ? { ...one, parked: undefined } : one)) };
    });
    stopRestoring.current();
    now.open(target.place);
    if (now.root.current) stopRestoring.current = restore(now.root.current, target.place);
    now.notify(`${slot}: ${target.name}`, target.nextStep || undefined);
    if (target.parked && target.worktree) compare(slot, target.name, target.worktree);
    else setResumed(null);
    if (runId) {
      void missionsApi.resume(runId).then(
        (result) => {
          if (result.resumed) latest.current.shell.notify(`Resumed run for ${target.name}`, `Run ${runId} is active again.`);
        },
        () => {
          // Degrade gracefully when Praxis/Techne is offline or the run already finished.
        },
      );
    }
  }, [compare, here, update]);

  const startHere = useCallback(() => {
    const { shell: now, state: list, ready: loaded } = latest.current;
    const place = here();
    if (!loaded || !place) return;
    // The context before keeps the place it had: this one begins where somebody went from it.
    const next = start(list, place.label, place, new Date().toISOString());
    if (!next) return now.notify('No room for another context', isFull(list) ? `Park or finish one of the ${inProgress(list).length} in progress first.` : 'All nine keys are taken. Finish one first.');
    update(next);
    now.notify(`Context ${next.active} started`, place.label);
  }, [here, update]);

  const parkContext = useCallback((slot: number, nextVerification?: string) => {
    const { shell: now, state: list, ready: loaded } = latest.current;
    const target = list.contexts.find((one) => one.slot === slot);
    if (!loaded || !target || target.parked) return;
    const place = slot === list.active ? here() : null;
    const at = new Date().toISOString();
    const check = nextVerification?.trim() || target.nextVerificationCommand || target.nextVerification || '';
    const runId = runIdOf(target);
    update((current) => {
      const parked = park(current, slot, place, at);
      return {
        ...parked,
        contexts: parked.contexts.map((one) => (one.slot === slot
          ? {
            ...one,
            ...(runId ? { runId } : {}),
            nextVerification: check || undefined,
            nextVerificationCommand: check || undefined,
          }
          : one)),
      };
    });
    setResumed((current) => (current?.slot === slot ? null : current));
    now.notify(`Parked: ${target.name}`, `Alt+Shift+${slot} brings it back.`);
    if (runId) {
      void missionsApi.pause(runId).then(
        (result) => {
          if (result.paused) latest.current.shell.notify(`Paused run for ${target.name}`, 'Checkpointed at turn boundary (harness_paused).');
        },
        () => {
          // Degrade gracefully when Praxis/Techne is offline or no active run exists: the WIP slot is already freed.
        },
      );
    }
    if (!target.repository) return;
    // Only this parking may be completed: it could have been resumed or parked again in the meantime.
    void capsules.record(target.repository, check).then(
      (worktree) => update((current) => ({
        ...current,
        contexts: current.contexts.map((one) => (one.slot === slot && one.parked === at
          ? { ...one, worktree, gitDiffHash: worktree.changes_sha256 }
          : one)),
      })),
      (error: unknown) => latest.current.shell.notify(`The working copy of ${target.name} was not recorded`, error instanceof Error ? error.message : undefined, true));
  }, [here, update]);

  const withRoom = useCallback((what: string, go: () => void) => {
    const { shell: now, state: list, ready: loaded } = latest.current;
    if (!loaded) return now.notify('Contexts are still loading', 'Try again in a moment.');
    if (list.contexts.length >= SLOTS) return now.notify('All nine keys are taken', 'Finish a context first.');
    if (isFull(list)) setWaiting({ what, go });
    else go();
  }, []);
  useEffect(() => {
    if (!waiting || isFull(state)) return;
    setWaiting(null);
    waiting.go();
  }, [state, waiting]);

  const begin = useCallback((name: string, path: string, extras?: ContextExtras) => {
    const { shell: now, state: list } = latest.current;
    const left = here();
    const at = new Date().toISOString();
    const place: Place = { path, label: name, noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] };
    const next = start(left && list.active !== null ? leave(list, left, at) : list, name.slice(0, 200), place, at, extras);
    if (!next) return now.notify('No room for another context', 'Park or finish one first.');
    update(next);
    setResumed(null);
    now.open(place);
    now.notify(`Context ${next.active} started`, name);
  }, [here, update]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const chord = readChord(event);
      // An open record is a dialog as well, and part of the place. Only a question has to be answered first.
      if (!chord || document.querySelector('[role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (chord.kind === 'switch') resume(chord.slot);
      else if (chord.kind === 'start') startHere();
      else {
        remember();
        latest.current.shell.openOverview();
      }
    };
    // Closing the laptop is the usual way to leave.
    const hidden = () => { if (document.visibilityState === 'hidden') remember(); };
    window.addEventListener('keydown', keydown, true);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [remember, resume, startHere]);
  useEffect(() => () => stopRestoring.current(), []);

  return {
    state, ready, update, resume, parkContext, startHere, beforeOverview: remember, withRoom, begin, resumed,
    waiting: waiting && { what: waiting.what, cancel: () => setWaiting(null) },
    compareAgain: () => { if (resumed) compare(resumed.slot, resumed.name, resumed.parked); },
    closeResumed: () => setResumed(null),
  };
}
