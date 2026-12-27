import { assertImported, decodeLegacyJson, preserveLegacySource, retireLegacySource } from '../../services/legacy/legacyStateImport';
import type { LegacyStorage } from '../../services/legacy/browserLegacyStorage';
import type { PluginStateClient, StateJson } from '../../services/pluginStateClient';
import {
  CANVAS_COLORS,
  noteNodeKey,
  textNodeKey,
  type CanvasBoard,
  type CanvasColor,
  type CanvasEdge,
  type CanvasEdgeStyle,
  type CanvasGroup,
  type CanvasState,
  type CanvasTextCard,
} from './canvasStore';

export const CANVAS_SCHEMA = 'modulo.canvas.board';
export const LEGACY_CANVAS_KEY = 'modulo-canvas';
const MARKER = 'migration-browser-v1';
const json = (value: unknown): StateJson => JSON.parse(JSON.stringify(value)) as StateJson;
const idPattern = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}$/;

const optionalColor = (value: unknown): CanvasColor | undefined =>
  typeof value === 'string' && (CANVAS_COLORS as readonly string[]).includes(value)
    ? (value as CanvasColor)
    : undefined;

const optionalStyle = (value: unknown): CanvasEdgeStyle | undefined =>
  value === 'dashed' || value === 'solid' ? value : undefined;

const optionalPositive = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 20 ? value : undefined;

export function parseCanvasBoard(value: unknown): CanvasBoard {
  const board = value as CanvasBoard;
  if (
    !board ||
    typeof board.id !== 'string' ||
    !idPattern.test(board.id) ||
    typeof board.name !== 'string' ||
    board.name.length > 200 ||
    !Array.isArray(board.cards) ||
    !Array.isArray(board.connections) ||
    board.cards.some(
      (card) =>
        !card ||
        !Number.isSafeInteger(card.noteId) ||
        card.noteId < 1 ||
        !Number.isFinite(card.x) ||
        !Number.isFinite(card.y),
    ) ||
    new Set(board.cards.map((card) => card.noteId)).size !== board.cards.length
  ) {
    throw new Error('Invalid canvas board');
  }
  const notes = new Set(board.cards.map((card) => card.noteId));
  if (
    board.connections.some(
      (connection) =>
        !connection ||
        typeof connection.id !== 'string' ||
        !idPattern.test(connection.id) ||
        connection.from === connection.to ||
        !notes.has(connection.from) ||
        !notes.has(connection.to),
    ) ||
    new Set(board.connections.map((connection) => connection.id)).size !== board.connections.length
  ) {
    throw new Error('Invalid canvas connections');
  }

  const cards = board.cards.map((card) => {
    const out = { ...card };
    const w = optionalPositive(card.w);
    const h = optionalPositive(card.h);
    const color = optionalColor(card.color);
    if (w !== undefined) out.w = w; else delete out.w;
    if (h !== undefined) out.h = h; else delete out.h;
    if (color !== undefined) out.color = color; else delete out.color;
    return out;
  });

  const connections = board.connections.map((connection) => {
    const out = { ...connection };
    const style = optionalStyle(connection.style);
    const color = optionalColor(connection.color);
    const label = typeof connection.label === 'string' && connection.label.trim() ? connection.label : undefined;
    if (label !== undefined) out.label = label; else delete out.label;
    if (style !== undefined) out.style = style; else delete out.style;
    if (color !== undefined) out.color = color; else delete out.color;
    return out;
  });

  // Parse optional extended canvas entities only when present (keeps legacy round-trip exact).
  let textCards: CanvasTextCard[] | undefined;
  if (Array.isArray(board.textCards)) {
    textCards = board.textCards
      .filter(
        (c): c is CanvasTextCard =>
          Boolean(c) &&
          typeof c.id === 'string' &&
          idPattern.test(c.id) &&
          typeof c.text === 'string' &&
          Number.isFinite(c.x) &&
          Number.isFinite(c.y),
      )
      .map((c) => ({
        id: c.id,
        ...(typeof c.title === 'string' && c.title ? { title: c.title } : {}),
        text: c.text,
        x: c.x,
        y: c.y,
        w: optionalPositive(c.w) ?? 240,
        h: optionalPositive(c.h) ?? 148,
        ...(optionalColor(c.color) ? { color: optionalColor(c.color) } : {}),
      }));
  }

  let groups: CanvasGroup[] | undefined;
  if (Array.isArray(board.groups)) {
    groups = board.groups
      .filter(
        (g): g is CanvasGroup =>
          Boolean(g) &&
          typeof g.id === 'string' &&
          idPattern.test(g.id) &&
          typeof g.label === 'string' &&
          Number.isFinite(g.x) &&
          Number.isFinite(g.y),
      )
      .map((g) => ({
        id: g.id,
        label: g.label,
        x: g.x,
        y: g.y,
        w: optionalPositive(g.w) ?? 460,
        h: optionalPositive(g.h) ?? 320,
        ...(optionalColor(g.color) ? { color: optionalColor(g.color) } : {}),
      }));
  }

  const validKeys = new Set<string>([
    ...cards.map((c) => noteNodeKey(c.noteId)),
    ...(textCards ?? []).map((c) => textNodeKey(c.id)),
  ]);

  let edges: CanvasEdge[] | undefined;
  if (Array.isArray(board.edges)) {
    edges = board.edges
      .filter(
        (e): e is CanvasEdge =>
          Boolean(e) &&
          typeof e.id === 'string' &&
          idPattern.test(e.id) &&
          typeof e.from === 'string' &&
          typeof e.to === 'string' &&
          e.from !== e.to &&
          validKeys.has(e.from) &&
          validKeys.has(e.to),
      )
      .map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        ...(typeof e.label === 'string' && e.label.trim() ? { label: e.label } : {}),
        ...(optionalStyle(e.style) ? { style: optionalStyle(e.style) } : {}),
        ...(optionalColor(e.color) ? { color: optionalColor(e.color) } : {}),
      }));
  }

  const result: CanvasBoard = {
    ...board,
    id: board.id,
    name: board.name,
    cards,
    connections,
  };
  if (textCards !== undefined) result.textCards = textCards;
  if (groups !== undefined) result.groups = groups;
  if (edges !== undefined) result.edges = edges;
  return result;
}

export function emptySyncedCanvas(): CanvasState {
  return { boards: [{ id: 'default', name: 'Canvas 1', cards: [], connections: [] }], activeId: 'default' };
}

export function readSyncedCanvas(client: PluginStateClient): CanvasState {
  const boards = client
    .list()
    .filter((entry) => entry.key.startsWith('board.'))
    .map((entry) => {
      if (entry.schemaId !== CANVAS_SCHEMA || entry.schemaVersion !== 1)
        throw new Error('Unsupported canvas version. Export the board for recovery.');
      return parseCanvasBoard(entry.value);
    });
  if (!boards.length) return emptySyncedCanvas();
  const preferred = client.get('active-board')?.value;
  return { boards, activeId: boards.some((board) => board.id === preferred) ? (preferred as string) : boards[0].id };
}

/** Persist only changed boards, so a stale aggregate cannot delete a new board from another client. */
export async function saveCanvasDiff(client: PluginStateClient, previous: CanvasState, next: CanvasState): Promise<void> {
  for (const board of next.boards) {
    const validated = parseCanvasBoard(board);
    const prior = previous.boards.find((candidate) => candidate.id === board.id);
    if (!prior || JSON.stringify(prior) !== JSON.stringify(validated)) {
      await client.set(`board.${board.id}`, json(validated), CANVAS_SCHEMA, 1);
    }
  }
  for (const board of previous.boards) {
    if (!next.boards.some((candidate) => candidate.id === board.id)) await client.delete(`board.${board.id}`);
  }
  if (previous.activeId !== next.activeId) await client.set('active-board', next.activeId, 'modulo.canvas.preference', 1);
}

/** Called only after the signed-in user explicitly chooses to import browser-global legacy data. */
export async function importLegacyCanvas(client: PluginStateClient, storage: LegacyStorage): Promise<void> {
  const raw = storage.getItem(LEGACY_CANVAS_KEY);
  if (raw === null) return;
  const { source, boards } = decodeLegacyJson(LEGACY_CANVAS_KEY, raw, (value) => {
    const parsed = value as CanvasState;
    if (!parsed || !Array.isArray(parsed.boards) || parsed.boards.length === 0) throw new Error('Invalid legacy canvas');
    const items = parsed.boards.map(parseCanvasBoard);
    if (new Set(items.map((board) => board.id)).size !== items.length) throw new Error('Duplicate legacy board IDs');
    return { source: parsed, boards: items };
  });
  await preserveLegacySource(client, { [LEGACY_CANVAS_KEY]: raw });
  await client.refreshAll();
  for (const board of boards) {
    const key = `board.${board.id}`;
    const existing = client.get(key);
    if (existing && !existing.deleted) {
      if (
        existing.schemaId !== CANVAS_SCHEMA ||
        existing.schemaVersion !== 1 ||
        JSON.stringify(parseCanvasBoard(existing.value)) !== JSON.stringify(board)
      ) {
        throw new Error(`Canvas “${board.name}” differs on the server. Browser data has been preserved.`);
      }
    } else await client.create(key, json(board), CANVAS_SCHEMA, 1);
  }
  await client.synchronize();
  assertImported(client, boards.map((board) => ({ key: `board.${board.id}`, schemaId: CANVAS_SCHEMA, value: json(board) })));
  if (boards.some((board) => board.id === source.activeId) && !client.get('active-board')) {
    await client.create('active-board', source.activeId, 'modulo.canvas.preference', 1);
    await client.synchronize();
    if (client.get('active-board')?.pending) throw new Error('Canvas preference has not synchronized');
  }
  await client.set(MARKER, { boardIds: boards.map((board) => board.id) }, 'modulo.migration', 1);
  await client.synchronize();
  if (client.get(MARKER)?.pending || client.get(MARKER)?.conflict) throw new Error('Migration confirmation is pending');
  retireLegacySource(storage, { [LEGACY_CANVAS_KEY]: raw });
}
