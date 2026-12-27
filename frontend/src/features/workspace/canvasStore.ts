// Pure Canvas board operations. The active view persists individual boards
// through the server-backed canvasSync client and its explicit migration path.
//
// Supports note cards (resizable, colorable), freeform text/sticky cards,
// spatial groups/frames, labeled solid/dashed Bezier edges across any node,
// grid snapping, and tidy auto-layout while staying 100% backward compatible
// with legacy `{ id, name, cards, connections }` boards.

export const CANVAS_COLORS = ['default', 'primary', 'info', 'success', 'warning', 'destructive'] as const;
export type CanvasColor = (typeof CANVAS_COLORS)[number];

export type CanvasEdgeStyle = 'solid' | 'dashed';

export const DEFAULT_NOTE_W = 260;
export const DEFAULT_NOTE_H = 136;
export const DEFAULT_TEXT_W = 240;
export const DEFAULT_TEXT_H = 148;
export const DEFAULT_GROUP_W = 460;
export const DEFAULT_GROUP_H = 320;
export const SNAP_STEP = 22;

/** A note placed on a canvas at a world position. Keyed by note id, so a note
 *  appears at most once per canvas. */
export interface CanvasCard {
  noteId: number;
  x: number;
  y: number;
  w?: number;
  h?: number;
  color?: CanvasColor;
}

/** A freeform sticky/text card directly editable on the canvas. */
export interface CanvasTextCard {
  id: string;
  title?: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color?: CanvasColor;
}

/** A visual spatial frame grouping cards behind them. */
export interface CanvasGroup {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color?: CanvasColor;
}

/** A legacy note-to-note connection (kept for 100% backward compatibility). */
export interface CanvasConnection {
  id: string;
  from: number;
  to: number;
  label?: string;
  style?: CanvasEdgeStyle;
  color?: CanvasColor;
}

/** A rich connection between any two canvas nodes (`note:<id>` or `text:<id>`). */
export interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: CanvasEdgeStyle;
  color?: CanvasColor;
}

export interface CanvasBoard {
  id: string;
  name: string;
  cards: CanvasCard[];
  connections: CanvasConnection[];
  textCards?: CanvasTextCard[];
  groups?: CanvasGroup[];
  edges?: CanvasEdge[];
}

export interface CanvasState {
  boards: CanvasBoard[];
  /** Id of the last-open board, restored on reload. */
  activeId: string;
}

export const noteNodeKey = (noteId: number): string => `note:${noteId}`;
export const textNodeKey = (id: string): string => `text:${id}`;
export const groupNodeKey = (id: string): string => `group:${id}`;

export const snapCoord = (value: number, enabled: boolean): number =>
  enabled ? Math.round(value / SNAP_STEP) * SNAP_STEP : value;

// ── Ids ──────────────────────────────────────────────────────────────────────

let seq = 0;
export function newId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through to the counter */
  }
  seq += 1;
  return `${prefix}_${seq}_${Math.floor(Math.random() * 1e9).toString(36)}`;
}

// ── Construction ─────────────────────────────────────────────────────────────

export function emptyBoard(name: string): CanvasBoard {
  return { id: newId('cv'), name, cards: [], connections: [] };
}

export function defaultState(): CanvasState {
  const board = emptyBoard('Canvas 1');
  return { boards: [board], activeId: board.id };
}

// ── Board-level operations ───────────────────────────────────────────────────

export function updateBoard(state: CanvasState, id: string, fn: (b: CanvasBoard) => CanvasBoard): CanvasState {
  return { ...state, boards: state.boards.map((b) => (b.id === id ? fn(b) : b)) };
}

export function addBoard(state: CanvasState, name: string): CanvasState {
  const board = emptyBoard(name);
  return { boards: [...state.boards, board], activeId: board.id };
}

export function duplicateBoard(state: CanvasState, id: string): CanvasState {
  const source = state.boards.find((b) => b.id === id);
  if (!source) return state;
  const copy: CanvasBoard = {
    ...JSON.parse(JSON.stringify(source)),
    id: newId('cv'),
    name: `${source.name} (Copy)`,
  };
  return { boards: [...state.boards, copy], activeId: copy.id };
}

export function renameBoard(state: CanvasState, id: string, name: string): CanvasState {
  return updateBoard(state, id, (b) => ({ ...b, name }));
}

/** Remove a board, always keeping at least one. */
export function removeBoard(state: CanvasState, id: string): CanvasState {
  if (state.boards.length <= 1) return state;
  const boards = state.boards.filter((b) => b.id !== id);
  const activeId = state.activeId === id ? boards[0].id : state.activeId;
  return { boards, activeId };
}

export function setActiveBoard(state: CanvasState, id: string): CanvasState {
  return state.boards.some((b) => b.id === id) ? { ...state, activeId: id } : state;
}

// ── Note card operations ─────────────────────────────────────────────────────

export function addCard(board: CanvasBoard, noteId: number, x: number, y: number): CanvasBoard {
  if (board.cards.some((c) => c.noteId === noteId)) return board;
  return { ...board, cards: [...board.cards, { noteId, x, y }] };
}

export function moveCard(board: CanvasBoard, noteId: number, x: number, y: number): CanvasBoard {
  return { ...board, cards: board.cards.map((c) => (c.noteId === noteId ? { ...c, x, y } : c)) };
}

export function patchCard(board: CanvasBoard, noteId: number, patch: Partial<Omit<CanvasCard, 'noteId'>>): CanvasBoard {
  return { ...board, cards: board.cards.map((c) => (c.noteId === noteId ? { ...c, ...patch } : c)) };
}

/** Remove a note card and any connections or edges touching it. */
export function removeCard(board: CanvasBoard, noteId: number): CanvasBoard {
  const key = noteNodeKey(noteId);
  const nextEdges = board.edges?.filter((e) => e.from !== key && e.to !== key);
  return {
    ...board,
    cards: board.cards.filter((c) => c.noteId !== noteId),
    connections: board.connections.filter((cn) => cn.from !== noteId && cn.to !== noteId),
    ...(board.edges ? { edges: nextEdges } : {}),
  };
}

// ── Text card operations ─────────────────────────────────────────────────────

export function addTextCard(
  board: CanvasBoard,
  x: number,
  y: number,
  seed: { id?: string; title?: string; text?: string; color?: CanvasColor; w?: number; h?: number } = {},
): { board: CanvasBoard; id: string } {
  const id = seed.id ?? newId('tx');
  const card: CanvasTextCard = {
    id,
    title: seed.title,
    text: seed.text ?? '',
    x,
    y,
    w: seed.w ?? DEFAULT_TEXT_W,
    h: seed.h ?? DEFAULT_TEXT_H,
    color: seed.color,
  };
  return {
    id,
    board: { ...board, textCards: [...(board.textCards ?? []), card] },
  };
}

export function patchTextCard(board: CanvasBoard, id: string, patch: Partial<Omit<CanvasTextCard, 'id'>>): CanvasBoard {
  if (!board.textCards) return board;
  return {
    ...board,
    textCards: board.textCards.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  };
}

export function removeTextCard(board: CanvasBoard, id: string): CanvasBoard {
  const key = textNodeKey(id);
  return {
    ...board,
    textCards: (board.textCards ?? []).filter((c) => c.id !== id),
    ...(board.edges ? { edges: board.edges.filter((e) => e.from !== key && e.to !== key) } : {}),
  };
}

// ── Group / frame operations ─────────────────────────────────────────────────

export function addGroup(
  board: CanvasBoard,
  x: number,
  y: number,
  label = 'Group',
  size: { id?: string; w?: number; h?: number; color?: CanvasColor } = {},
): { board: CanvasBoard; id: string } {
  const id = size.id ?? newId('gp');
  const group: CanvasGroup = {
    id,
    label,
    x,
    y,
    w: size.w ?? DEFAULT_GROUP_W,
    h: size.h ?? DEFAULT_GROUP_H,
    color: size.color ?? 'primary',
  };
  return {
    id,
    board: { ...board, groups: [...(board.groups ?? []), group] },
  };
}

export function patchGroup(board: CanvasBoard, id: string, patch: Partial<Omit<CanvasGroup, 'id'>>): CanvasBoard {
  if (!board.groups) return board;
  return {
    ...board,
    groups: board.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
  };
}

export function removeGroup(board: CanvasBoard, id: string): CanvasBoard {
  return {
    ...board,
    groups: (board.groups ?? []).filter((g) => g.id !== id),
  };
}

// ── Connection & edge operations ─────────────────────────────────────────────

/** Add a note-to-note connection, ignoring self-links and duplicates in either direction. */
export function addConnection(board: CanvasBoard, from: number, to: number): CanvasBoard {
  if (from === to) return board;
  const exists = board.connections.some(
    (c) => (c.from === from && c.to === to) || (c.from === to && c.to === from),
  );
  if (exists) return board;
  return { ...board, connections: [...board.connections, { id: newId('cn'), from, to }] };
}

export function patchConnection(board: CanvasBoard, id: string, patch: Partial<Omit<CanvasConnection, 'id' | 'from' | 'to'>>): CanvasBoard {
  return {
    ...board,
    connections: board.connections.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  };
}

export function removeConnection(board: CanvasBoard, id: string): CanvasBoard {
  return { ...board, connections: board.connections.filter((c) => c.id !== id) };
}

/** Add a link between any two node keys (`note:<id>` or `text:<id>`). Note-to-note links
 *  stay in `board.connections` for legacy compatibility; text-card links go in `board.edges`. */
export function addNodeEdge(board: CanvasBoard, fromKey: string, toKey: string): CanvasBoard {
  if (fromKey === toKey) return board;
  if (fromKey.startsWith('note:') && toKey.startsWith('note:')) {
    const a = Number(fromKey.slice(5));
    const b = Number(toKey.slice(5));
    if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) return addConnection(board, a, b);
  }
  const existing = board.edges ?? [];
  const dup = existing.some(
    (e) => (e.from === fromKey && e.to === toKey) || (e.from === toKey && e.to === fromKey),
  );
  if (dup) return board;
  return { ...board, edges: [...existing, { id: newId('ed'), from: fromKey, to: toKey }] };
}

export function patchAnyEdge(
  board: CanvasBoard,
  id: string,
  patch: Partial<Pick<CanvasEdge, 'label' | 'style' | 'color'>>,
): CanvasBoard {
  if (board.connections.some((c) => c.id === id)) return patchConnection(board, id, patch);
  if (!board.edges) return board;
  return { ...board, edges: board.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) };
}

export function removeAnyEdge(board: CanvasBoard, id: string): CanvasBoard {
  if (board.connections.some((c) => c.id === id)) return removeConnection(board, id);
  if (!board.edges) return board;
  return { ...board, edges: board.edges.filter((e) => e.id !== id) };
}

/** Translate a set of selected node keys (`note:<id>`, `text:<id>`, `group:<id>`) by `(dx, dy)`. */
export function translateNodes(board: CanvasBoard, keys: ReadonlySet<string>, dx: number, dy: number): CanvasBoard {
  if (keys.size === 0 || (dx === 0 && dy === 0)) return board;
  return {
    ...board,
    cards: board.cards.map((c) => (keys.has(noteNodeKey(c.noteId)) ? { ...c, x: c.x + dx, y: c.y + dy } : c)),
    ...(board.textCards
      ? { textCards: board.textCards.map((c) => (keys.has(textNodeKey(c.id)) ? { ...c, x: c.x + dx, y: c.y + dy } : c)) }
      : {}),
    ...(board.groups
      ? { groups: board.groups.map((g) => (keys.has(groupNodeKey(g.id)) ? { ...g, x: g.x + dx, y: g.y + dy } : g)) }
      : {}),
  };
}

/** Tidy-arrange note and text cards in a clean spaced grid around their centroid. */
export function tidyBoardLayout(board: CanvasBoard, onlyKeys?: ReadonlySet<string>): CanvasBoard {
  const noteTargets = board.cards.filter((c) => !onlyKeys || onlyKeys.size === 0 || onlyKeys.has(noteNodeKey(c.noteId)));
  const textTargets = (board.textCards ?? []).filter((c) => !onlyKeys || onlyKeys.size === 0 || onlyKeys.has(textNodeKey(c.id)));
  const all = [
    ...noteTargets.map((c) => ({ key: noteNodeKey(c.noteId), x: c.x, y: c.y, w: c.w ?? DEFAULT_NOTE_W, h: c.h ?? DEFAULT_NOTE_H })),
    ...textTargets.map((c) => ({ key: textNodeKey(c.id), x: c.x, y: c.y, w: c.w, h: c.h })),
  ];
  if (all.length <= 1) return board;

  const minX = Math.min(...all.map((n) => n.x));
  const minY = Math.min(...all.map((n) => n.y));
  const cols = Math.max(1, Math.ceil(Math.sqrt(all.length)));
  const colW = Math.max(...all.map((n) => n.w)) + 44;
  const rowH = Math.max(...all.map((n) => n.h)) + 44;

  const sorted = [...all].sort((a, b) => a.y - b.y || a.x - b.x);
  const pos = new Map<string, { x: number; y: number }>();
  sorted.forEach((item, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    pos.set(item.key, { x: Math.round(minX + col * colW), y: Math.round(minY + row * rowH) });
  });

  return {
    ...board,
    cards: board.cards.map((c) => {
      const next = pos.get(noteNodeKey(c.noteId));
      return next ? { ...c, ...next } : c;
    }),
    ...(board.textCards
      ? {
          textCards: board.textCards.map((c) => {
            const next = pos.get(textNodeKey(c.id));
            return next ? { ...c, ...next } : c;
          }),
        }
      : {}),
  };
}
