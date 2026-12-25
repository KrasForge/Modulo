/**
 * Contexts: up to nine pieces of work, each with the exact place where it was left. Everything here
 * is plain data and DOM access; useFocusContexts.ts keeps the list and moves between them.
 */

import type { Kit } from '../kits/kitsApi';
import type { WorktreeState } from './capsule';

/** Where somebody was in the workspace. */
export interface Place {
  /** Route below the app's base, with its query. */
  path: string;
  label: string;
  noteId: number | null;
  editMode: boolean;
  search: string;
  /** Scrolled elements, by their path below the content area. */
  scroll: [string, number][];
  focus: { at: string; start: number | null; end: number | null } | null;
  /** Text typed but not sent, for example the reason for a decision in the inbox. */
  drafts: [string, string][];
  /** The same inside the frame of a plugin, by the name of its view. */
  inner?: InnerPlace & { view: string };
}
export type InnerPlace = Pick<Place, 'scroll' | 'focus' | 'drafts'>;
/** The frame of a plugin, which only the frame itself can read. It reports where somebody is whenever that changes. */
export interface PlaceKeeper { place?: InnerPlace; ready: boolean; restore: (place: InnerPlace) => void }
let keeperOf: (element: Element) => PlaceKeeper | undefined = () => undefined;
export function setPlaceKeepers(find: typeof keeperOf): void { keeperOf = find; }
const frameIn = (root: Element) => root.querySelector<HTMLIFrameElement>('iframe[data-surface]');

export interface FocusContext {
  /** 1 to 9: its key. It never changes, so the hand can learn it. */
  slot: number;
  name: string;
  nextStep: string;
  place: Place;
  leftAt: string;
  /** When it was parked. Parked work keeps its key and place, but takes no slot of the limit. */
  parked?: string;
  /** The kit it began with. `id` is what its notes carry in the property `workspace`. */
  workspace?: { id: string; kit: Kit };
  /** The name of its git working copy at Techne, and the check that comes next. */
  repository?: string;
  nextVerification?: string;
  /** Canonical Context capsule fields for parked Techne runs and git snapshots (optional for backward compatibility). */
  runId?: string;
  gitDiffHash?: string;
  nextVerificationCommand?: string;
  /** The working copy as it was when this was parked last. */
  worktree?: WorktreeState;
}

export type ContextExtras = Pick<FocusContext, 'workspace' | 'runId' | 'repository' | 'gitDiffHash' | 'nextVerification' | 'nextVerificationCommand'>;

/** Extracts the active/parked mission run id from the capsule or legacy `/app/praxis-tasks?task=...` path. */
export function runIdOf(context: Pick<FocusContext, 'runId' | 'place'>): string | undefined {
  const explicit = context.runId?.trim();
  if (explicit) return explicit;
  const queryIndex = context.place.path.indexOf('?');
  if (queryIndex < 0 || !context.place.path.startsWith('/app/praxis-tasks')) return undefined;
  const fromPath = new URLSearchParams(context.place.path.slice(queryIndex + 1)).get('task')?.trim();
  return fromPath || undefined;
}

export interface FocusContexts {
  active: number | null;
  /** At most so many in progress at a time; null is no limit but the nine keys. */
  limit: number | null;
  contexts: FocusContext[];
}

export const SLOTS = 9;
export const NO_CONTEXTS: FocusContexts = { active: null, limit: null, contexts: [] };
const MOST_DRAFTS = 20, MOST_DRAFT_CHARS = 2000, MOST_SCROLLED = 10;

const isSlot = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= SLOTS;

export function validateContexts(value: unknown): FocusContexts {
  const raw = value as FocusContexts | null;
  const wrong = !raw || typeof raw !== 'object' || !Array.isArray(raw.contexts)
    || (raw.active !== null && !isSlot(raw.active)) || (raw.limit !== null && !isSlot(raw.limit))
    || new Set(raw.contexts.map((one) => one?.slot)).size !== raw.contexts.length
    || raw.contexts.some((one) => !isSlot(one?.slot) || typeof one.name !== 'string' || typeof one.nextStep !== 'string'
      || typeof one.leftAt !== 'string' || (one.parked !== undefined && typeof one.parked !== 'string')
      || (one.runId !== undefined && typeof one.runId !== 'string')
      || (one.gitDiffHash !== undefined && typeof one.gitDiffHash !== 'string')
      || (one.nextVerificationCommand !== undefined && typeof one.nextVerificationCommand !== 'string')
      || (one.workspace !== undefined && (typeof one.workspace?.id !== 'string' || typeof one.workspace.kit?.name !== 'string')) || typeof one.place?.path !== 'string' || !one.place.path.startsWith('/app')
      || !Array.isArray(one.place.scroll) || !Array.isArray(one.place.drafts));
  if (wrong) throw new Error('Invalid contexts');
  return raw;
}

/** The state after leaving `place`, which belongs to the active context. */
export function leave(state: FocusContexts, place: Place, now: string): FocusContexts {
  return { ...state, contexts: state.contexts.map((one) => (one.slot === state.active ? { ...one, place, leftAt: now } : one)) };
}

export const inProgress = (state: FocusContexts): FocusContext[] => state.contexts.filter((one) => !one.parked);
export const isFull = (state: FocusContexts): boolean => inProgress(state).length >= (state.limit ?? SLOTS);

/** Puts one aside. With `place`, that is where it was left. */
export function park(state: FocusContexts, slot: number, place: Place | null, now: string): FocusContexts {
  return { ...state, active: state.active === slot ? null : state.active,
    contexts: state.contexts.map((one) => (one.slot === slot ? { ...one, ...(place ? { place, leftAt: now } : {}), parked: now, worktree: undefined } : one)) };
}

/** A new context in the first free slot, or null if there is no room. */
export function start(state: FocusContexts, name: string, place: Place, now: string, extras: ContextExtras = {}): FocusContexts | null {
  const slot = Array.from({ length: SLOTS }, (_, n) => n + 1).find((n) => !state.contexts.some((one) => one.slot === n));
  if (!slot || isFull(state)) return null;
  return { ...state, active: slot, contexts: [...state.contexts, { slot, name, nextStep: '', place, leftAt: now, ...extras }].sort((a, b) => a.slot - b.slot) };
}

export type Chord = { kind: 'switch'; slot: number } | { kind: 'start' } | { kind: 'overview' };

/**
 * Alt+Shift and 1–9, 0 or S. It has to work while typing, so it uses no plain keys. Alt with a digit
 * alone changes the tab in Firefox and Chrome on Linux, and Ctrl+Alt is AltGr on Windows. The digit is taken from
 * the key's position, because with Shift most layouts give another character.
 */
export function readChord(event: KeyboardEvent): Chord | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.repeat || event.isComposing) return null;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
  if (digit === '0') return { kind: 'overview' };
  if (digit) return { kind: 'switch', slot: Number(digit) };
  return event.code === 'KeyS' ? { kind: 'start' } : null;
}

const isStable = (id: string) => /^(?!_r_)[\w-]+$/.test(id); // React makes ids like «r1», :r1: or _r_1_ anew for each page

/** The way to an element below `root`: the nearest id that stays the same, if any, and tags with positions from there. */
function locate(root: Element, element: Element): string {
  const steps: string[] = [];
  let one = element;
  for (; one !== root && !isStable(one.id); one = one.parentElement!) steps.unshift(`${one.tagName}:${[...one.parentElement!.children].indexOf(one)}`);
  return [one === root ? '' : one.id, ...steps].join('/');
}

function find(root: Element, at: string): Element | null {
  const [id, ...steps] = at.split('/');
  let one: Element | null | undefined = id ? root.querySelector(`[id="${CSS.escape(id)}"]`) : root;
  for (const step of steps) {
    const [tag, position] = step.split(':');
    one = one?.children[Number(position)];
    if (one?.tagName !== tag) return null; // the page is still loading, or it is another one now
  }
  return one ?? null;
}

const isText = (element: Element | null): element is HTMLTextAreaElement | HTMLInputElement =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel'].includes(element.type));

/** What the content area shows now. */
export function capture(root: Element, where: Pick<Place, 'path' | 'label' | 'noteId' | 'editMode' | 'search'>): Place {
  const active = document.activeElement;
  const focused = active && active !== root && root.contains(active) && !(active instanceof HTMLIFrameElement) ? active : null;
  const frame = frameIn(root), inner = frame && keeperOf(frame)?.place;
  return {
    ...where,
    ...(inner ? { inner: { ...inner, view: frame.dataset.surface! } } : {}),
    scroll: [...root.querySelectorAll('*')].filter((one) => one.scrollTop > 0).slice(0, MOST_SCROLLED)
      .map((one) => [locate(root, one), Math.round(one.scrollTop)]),
    focus: focused && {
      at: locate(root, focused),
      start: isText(focused) ? focused.selectionStart : null,
      end: isText(focused) ? focused.selectionEnd : null,
    },
    // Only fields with a name of their own: a note saves itself, and a position could mean another card next time.
    drafts: [...root.querySelectorAll('textarea[id], input[id]')]
      .filter((one): one is HTMLTextAreaElement | HTMLInputElement => isText(one) && isStable(one.id) && one.value.trim() !== '').slice(0, MOST_DRAFTS)
      .map((one) => [one.id, one.value.slice(0, MOST_DRAFT_CHARS)]),
  };
}

/** Sets a field that React controls, as if it had been typed. */
function type(field: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Puts drafts, scroll positions and the cursor back while the page appears. It stops when all is done, after
 * `patience` ms, or as soon as somebody does something. Returns a function that stops it.
 */
export function restore(root: Element, place: Place, patience = 5000): () => void {
  let drafts = [...place.drafts], scroll = [...place.scroll], focus = place.focus, inner = place.inner;
  const end = performance.now() + patience;
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    for (const event of ['pointerdown', 'wheel', 'keydown']) window.removeEventListener(event, stop, true);
  };
  const step = () => {
    if (inner) {
      const frame = frameIn(root), keeper = frame?.dataset.surface === inner.view ? keeperOf(frame) : undefined;
      if (keeper?.ready) { frame!.focus({ preventScroll: true }); keeper.restore(inner); inner = undefined; }
    }
    drafts = drafts.filter(([id, value]) => {
      const field = root.querySelector(`[id="${CSS.escape(id)}"]`);
      if (isText(field) && field.value === '') type(field, value);
      return !field;
    });
    if (focus && !drafts.length) {
      const element = find(root, focus.at);
      if (element instanceof HTMLElement) {
        element.focus({ preventScroll: true });
        if (isText(element) && focus.start !== null) {
          if (element.value.length < focus.start && performance.now() < end) element.blur(); // its text is not there yet
          else {
            element.setSelectionRange(focus.start, focus.end);
            focus = null;
          }
        } else focus = null;
      }
    }
    scroll = scroll.filter(([at, top]) => {
      const element = find(root, at);
      if (element) element.scrollTop = top;
      return !element || Math.abs(element.scrollTop - top) > 1;
    });
    if ((drafts.length || scroll.length || focus || inner) && performance.now() < end) timer = window.setTimeout(step, 50);
    else stop();
  };
  for (const event of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(event, stop, true);
  timer = window.setTimeout(step, 0);
  return stop;
}
