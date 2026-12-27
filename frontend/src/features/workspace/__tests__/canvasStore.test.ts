import { describe, expect, it } from 'vitest';
import {
  addBoard,
  addCard,
  addConnection,
  addGroup,
  addNodeEdge,
  addTextCard,
  defaultState,
  duplicateBoard,
  emptyBoard,
  groupNodeKey,
  moveCard,
  noteNodeKey,
  patchAnyEdge,
  patchCard,
  patchGroup,
  patchTextCard,
  removeAnyEdge,
  removeBoard,
  removeCard,
  removeConnection,
  removeGroup,
  removeTextCard,
  renameBoard,
  setActiveBoard,
  snapCoord,
  textNodeKey,
  tidyBoardLayout,
  translateNodes,
} from '../canvasStore';
import { bestPorts, bezierEdgePath, centerInRect, plainExcerpt, rectsIntersect } from '../canvasGeometry';

describe('canvasStore - boards', () => {
  it('starts with a single active board', () => {
    const s = defaultState();
    expect(s.boards).toHaveLength(1);
    expect(s.activeId).toBe(s.boards[0].id);
  });

  it('adds a board and makes it active', () => {
    let s = defaultState();
    s = addBoard(s, 'Second');
    expect(s.boards).toHaveLength(2);
    expect(s.boards[1].name).toBe('Second');
    expect(s.activeId).toBe(s.boards[1].id);
  });

  it('renames a board', () => {
    let s = defaultState();
    s = renameBoard(s, s.activeId, 'Renamed');
    expect(s.boards[0].name).toBe('Renamed');
  });

  it('always keeps at least one board', () => {
    let s = defaultState();
    s = removeBoard(s, s.activeId); // no-op: last board
    expect(s.boards).toHaveLength(1);
  });

  it('reassigns the active board when the active one is removed', () => {
    let s = defaultState();
    const first = s.activeId;
    s = addBoard(s, 'Second'); // active is now the second board
    s = setActiveBoard(s, first);
    s = removeBoard(s, first);
    expect(s.boards).toHaveLength(1);
    expect(s.activeId).toBe(s.boards[0].id);
  });

  it('ignores setActive for an unknown board', () => {
    const s = defaultState();
    expect(setActiveBoard(s, 'nope').activeId).toBe(s.activeId);
  });
});

describe('canvasStore - cards and connections', () => {
  it('adds a card at most once per note', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 10, 20);
    b = addCard(b, 1, 99, 99); // ignored: same note
    expect(b.cards).toHaveLength(1);
    expect(b.cards[0]).toMatchObject({ noteId: 1, x: 10, y: 20 });
  });

  it('moves a card', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    b = moveCard(b, 1, 50, 60);
    expect(b.cards[0]).toMatchObject({ x: 50, y: 60 });
  });

  it('removing a card also removes its connections', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    b = addCard(b, 2, 0, 0);
    b = addCard(b, 3, 0, 0);
    b = addConnection(b, 1, 2);
    b = addConnection(b, 2, 3);
    b = removeCard(b, 2);
    expect(b.cards.map((c) => c.noteId)).toEqual([1, 3]);
    expect(b.connections).toHaveLength(0);
  });

  it('dedupes connections in either direction and rejects self-links', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    b = addCard(b, 2, 0, 0);
    b = addConnection(b, 1, 2);
    b = addConnection(b, 2, 1); // duplicate
    b = addConnection(b, 1, 1); // self-link
    expect(b.connections).toHaveLength(1);
  });

  it('removes a connection by id', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    b = addCard(b, 2, 0, 0);
    b = addConnection(b, 1, 2);
    b = removeConnection(b, b.connections[0].id);
    expect(b.connections).toHaveLength(0);
  });
});

describe('canvasStore - rich cards, groups, edges, and layout', () => {
  it('duplicates a board cleanly with a distinct id and active selection', () => {
    let s = defaultState();
    s = {
      ...s,
      boards: [addCard(s.boards[0], 1, 10, 20)],
    };
    const next = duplicateBoard(s, s.activeId);
    expect(next.boards).toHaveLength(2);
    expect(next.boards[1].id).not.toBe(next.boards[0].id);
    expect(next.boards[1].name).toBe('Canvas 1 (Copy)');
    expect(next.activeId).toBe(next.boards[1].id);
    expect(next.boards[1].cards).toEqual([{ noteId: 1, x: 10, y: 20 }]);
  });

  it('patches note card size and semantic color', () => {
    let b = emptyBoard('B');
    b = addCard(b, 7, 10, 20);
    b = patchCard(b, 7, { w: 320, h: 180, color: 'info' });
    expect(b.cards[0]).toMatchObject({ noteId: 7, w: 320, h: 180, color: 'info' });
  });

  it('creates, edits, connects, and removes text cards and groups', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    const added = addTextCard(b, 100, 120, { title: 'Idea', text: 'Draft', color: 'warning' });
    b = added.board;
    expect(b.textCards).toHaveLength(1);

    b = patchTextCard(b, added.id, { text: 'Updated idea', w: 300 });
    expect(b.textCards?.[0]).toMatchObject({ text: 'Updated idea', w: 300 });

    const grp = addGroup(b, -20, -20, 'Cluster', { w: 500, h: 360, color: 'primary' });
    b = grp.board;
    b = patchGroup(b, grp.id, { label: 'Research' });
    expect(b.groups?.[0].label).toBe('Research');

    // Note-to-text edge goes into edges; note-to-note stays in connections
    b = addNodeEdge(b, noteNodeKey(1), textNodeKey(added.id));
    expect(b.edges).toHaveLength(1);
    const edgeId = b.edges![0].id;
    b = patchAnyEdge(b, edgeId, { label: 'inspires', style: 'dashed', color: 'success' });
    expect(b.edges?.[0]).toMatchObject({ label: 'inspires', style: 'dashed', color: 'success' });

    // Removing text card cascades its edges
    b = removeTextCard(b, added.id);
    expect(b.textCards).toHaveLength(0);
    expect(b.edges).toHaveLength(0);

    b = removeGroup(b, grp.id);
    expect(b.groups).toHaveLength(0);
  });

  it('patches and removes legacy connections via patchAnyEdge/removeAnyEdge', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 0, 0);
    b = addCard(b, 2, 100, 0);
    b = addNodeEdge(b, noteNodeKey(1), noteNodeKey(2));
    expect(b.connections).toHaveLength(1);
    const cid = b.connections[0].id;
    b = patchAnyEdge(b, cid, { label: 'depends on', style: 'dashed', color: 'warning' });
    expect(b.connections[0]).toMatchObject({ label: 'depends on', style: 'dashed', color: 'warning' });
    b = removeAnyEdge(b, cid);
    expect(b.connections).toHaveLength(0);
  });

  it('translates multi-selected nodes and tidies board layout', () => {
    let b = emptyBoard('B');
    b = addCard(b, 1, 10, 10);
    const t = addTextCard(b, 20, 20);
    b = t.board;
    const g = addGroup(b, 0, 0, 'G');
    b = g.board;

    const sel = new Set([noteNodeKey(1), textNodeKey(t.id), groupNodeKey(g.id)]);
    b = translateNodes(b, sel, 50, -25);
    expect(b.cards[0]).toMatchObject({ x: 60, y: -15 });
    expect(b.textCards?.[0]).toMatchObject({ x: 70, y: -5 });
    expect(b.groups?.[0]).toMatchObject({ x: 50, y: -25 });

    b = tidyBoardLayout(b);
    expect(b.cards[0].x).not.toBe(b.textCards?.[0].x);
    expect(snapCoord(25, true)).toBe(22);
    expect(snapCoord(25, false)).toBe(25);
  });

  it('computes optimal ports, bezier midpoints, intersections, and clean excerpts', () => {
    const a = { x: 0, y: 0, w: 200, h: 100 };
    const b = { x: 320, y: 10, w: 200, h: 100 };
    expect(bestPorts(a, b)).toEqual({ fromSide: 'right', toSide: 'left' });
    const curve = bezierEdgePath({ x: 200, y: 50 }, 'right', { x: 320, y: 60 }, 'left');
    expect(curve.d.startsWith('M 200 50 C ')).toBe(true);
    expect(curve.midX).toBeCloseTo(260, 0);
    expect(rectsIntersect({ x: 0, y: 0, w: 50, h: 50 }, { x: 40, y: 40, w: 50, h: 50 })).toBe(true);
    expect(centerInRect({ x: 10, y: 10, w: 20, h: 20 }, { x: 0, y: 0, w: 100, h: 100 })).toBe(true);
    expect(plainExcerpt('# Title\n\nSome **bold** [link](https://x.io) text')).toBe('Title Some bold link text');
  });
});
