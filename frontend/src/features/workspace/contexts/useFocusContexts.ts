import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useServerWorkspaceStore, type StoreUpdate } from '../useWorkspaceStore';
import { capture, inProgress, isFull, leave, NO_CONTEXTS, park, readChord, restore, start, validateContexts, type FocusContexts, type Place } from './focusContexts';

export const CONTEXTS_VIEW = 'contexts';

interface Shell {
  root: RefObject<HTMLElement | null>;
  where: Pick<Place, 'path' | 'label' | 'noteId' | 'editMode' | 'search'>;
  /** Opens the view of a place. */
  open: (place: Place) => void;
  openOverview: () => void;
  notify: (title: string, description?: string) => void;
}

export interface ContextActions {
  state: FocusContexts;
  ready: boolean;
  update: (next: StoreUpdate<FocusContexts>) => void;
  resume: (slot: number) => void;
  /** Puts a context aside, the active one with the place on screen. */
  parkContext: (slot: number) => void;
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
      return now.notify('No room to resume it', `Park or finish one of the ${inProgress(list).length} in progress first.`);
    }
    const place = overview ? null : here();
    const at = new Date().toISOString();
    update((current) => {
      const left = place ? leave(current, place, at) : current;
      return { ...left, active: slot, contexts: left.contexts.map((one) => (one.slot === slot ? { ...one, parked: undefined } : one)) };
    });
    stopRestoring.current();
    now.open(target.place);
    if (now.root.current) stopRestoring.current = restore(now.root.current, target.place);
    now.notify(`${slot}: ${target.name}`, target.nextStep || undefined);
  }, [here, update]);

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

  const parkContext = useCallback((slot: number) => {
    const { shell: now, state: list, ready: loaded } = latest.current;
    const target = list.contexts.find((one) => one.slot === slot);
    if (!loaded || !target || target.parked) return;
    const place = slot === list.active ? here() : null;
    update((current) => park(current, slot, place, new Date().toISOString()));
    now.notify(`Parked: ${target.name}`, `Alt+Shift+${slot} brings it back.`);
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

  return { state, ready, update, resume, parkContext, startHere, beforeOverview: remember };
}
