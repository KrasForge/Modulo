import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { capture, restore, type Place } from '../contexts/focusContexts';
import { HUBS } from '../plugins/modes';

const TYPING = 'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';

/**
 * Alt and 1–6 open the hubs, by the position of the key. Never while typing: on many layouts Alt with a digit
 * writes a character. Contexts use Alt+Shift, which stays free here.
 */
export function readHubKey(event: KeyboardEvent): string | null {
  if (!event.altKey || event.shiftKey || event.ctrlKey || event.metaKey || event.repeat || event.isComposing || event.defaultPrevented) return null;
  const digit = /^(?:Digit|Numpad)([1-6])$/.exec(event.code)?.[1];
  if (!digit) return null;
  if (event.target instanceof Element && event.target.closest(TYPING)) return null;
  return HUBS[Number(digit) - 1].id;
}

interface Shell {
  root: RefObject<HTMLElement | null>;
  /** The hub on screen. */
  hub: string;
  where: Pick<Place, 'path' | 'label' | 'noteId' | 'editMode' | 'search'>;
  open: (place: Place) => void;
  /** Opens a hub that was not visited yet. */
  openHub: (hub: string) => void;
}

/** Moves between hubs and keeps, until the page is closed, where each of them was left. */
export function useHubNavigation(shell: Shell): { goToHub: (hub: string) => void; leaving: () => void } {
  const latest = useRef(shell);
  latest.current = shell;
  const places = useRef(new Map<string, Place>());
  const stopRestoring = useRef<() => void>(() => undefined);

  const leaving = useCallback(() => {
    const { root, hub, where } = latest.current;
    stopRestoring.current();
    if (root.current) places.current.set(hub, capture(root.current, where));
  }, []);
  const goToHub = useCallback((hub: string) => {
    const now = latest.current;
    if (hub === now.hub) return;
    leaving();
    const place = places.current.get(hub);
    if (!place) return now.openHub(hub);
    now.open(place);
    if (now.root.current) stopRestoring.current = restore(now.root.current, place);
  }, [leaving]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const hub = readHubKey(event);
      if (!hub || document.querySelector('[role="alertdialog"]')) return;
      // Inside Work & Missions, Alt+1 / Alt+2 / Alt+3 switch Flight Deck / Mission Dossier / Deep-Work Focus;
      // Alt+4..Alt+6 and the rail icons continue to jump across global hubs.
      if (latest.current.hub === 'work' && (hub === 'time-tasks' || hub === 'inbox' || hub === 'work')) return;
      event.preventDefault();
      goToHub(hub);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [goToHub]);
  useEffect(() => () => stopRestoring.current(), []);
  return { goToHub, leaving };
}
