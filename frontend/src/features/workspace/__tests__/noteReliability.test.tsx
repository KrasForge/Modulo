import { deviceDocuments } from '../../../services/deviceDocuments';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCoreWorkspace } from '../useCoreWorkspace';
import { NotesView } from '../NotesView';
import { useNoteTree } from '../noteTree';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { noteDraftKey } from '../noteDrafts';
import { NoteHttpError } from '../../../services/offlineNotes';

const api = vi.hoisted(() => ({
  notes: vi.fn(),
  getNote: vi.fn(),
  tags: vi.fn(),
  links: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
}));
vi.mock('@modulo/core', () => ({ createCoreAPI: () => api }));
const socket = vi.hoisted(() => {
  const state = {
    callback: undefined as undefined | ((message: object) => void),
  };
  return {
    state,
    connect: vi.fn(async () => {}),
    subscribe: vi.fn((callback: (message: object) => void) => {
      state.callback = callback;
      return () => {
        if (state.callback === callback) state.callback = undefined;
      };
    }),
  };
});
vi.mock('../../../services/websocket', () => ({
  default: {
    connect: socket.connect,
    subscribe: socket.subscribe,
  },
}));
const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const notes = [
  { id: 901, title: 'First', content: 'Saved text', tags: [] },
  { id: 902, title: 'Second', content: '', tags: [] },
];
beforeEach(() => {
  localStorage.clear();
  memory.current = createMemoryWorkspace();
  socket.state.callback = undefined;
  vi.clearAllMocks();
  api.notes.mockResolvedValue(notes);
  api.tags.mockResolvedValue([]);
  api.links.mockResolvedValue([
    { id: 'link', sourceNoteId: 901, targetNoteId: 902, linkType: 'RELATED' },
  ]);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('note workspace reliability', () => {
  it('shows a note created through the API without remounting', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));

    api.getNote.mockResolvedValueOnce({ id: 903, title: 'Created through MCP', content: '', tags: [] });
    act(() => socket.state.callback?.({ eventType: 'NOTE_CREATED', noteId: 903 }));

    await waitFor(() =>
      expect(result.current.notes.map((note) => note.id)).toContain(903),
    );
    expect(api.notes).toHaveBeenCalledTimes(1);
  });

  it('applies live messages one by one, and loads everything only for many or unknown ones', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.links).toHaveLength(1));
    const send = (...messages: object[]) => act(async () => {
      messages.forEach((message) => socket.state.callback?.(message));
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    await send({ eventType: 'NOTE_LINK_CREATED', linkId: 'two', linkType: 'RELATED', sourceNoteId: 902, targetNoteId: 901 });
    expect(result.current.links.map((link) => link.id)).toEqual(['link', 'two']);
    await send({ eventType: 'NOTE_LINK_DELETED', linkId: 'link' });
    expect(result.current.links.map((link) => link.id)).toEqual(['two']);
    api.getNote.mockResolvedValueOnce({ ...notes[0], title: 'Renamed', version: 2 });
    await send({ eventType: 'NOTE_UPDATED', noteId: 901 }, { eventType: 'NOTE_UPDATED', noteId: 901 }, { eventType: 'NOTE_DELETED', noteId: 902 });
    expect(api.getNote).toHaveBeenCalledTimes(1);
    expect(result.current.notes.map((note) => note.title)).toEqual(['Renamed']);
    expect(result.current.links).toEqual([]);
    expect(api.notes).toHaveBeenCalledTimes(1);

    api.getNote.mockResolvedValueOnce({ ...notes[0], title: 'Older answer', version: 1 });
    await send({ eventType: 'NOTE_UPDATED', noteId: 901 });
    expect(result.current.notes[0]?.title).toBe('Renamed');
    api.getNote.mockRejectedValueOnce(new NoteHttpError(404));
    await send({ eventType: 'NOTE_UPDATED', noteId: 901 });
    expect(result.current.notes).toEqual([]);

    await send(...Array.from({ length: 21 }, (_, i) => ({ eventType: 'NOTE_CREATED', noteId: 1000 + i })));
    expect(api.notes).toHaveBeenCalledTimes(2);
    await send({ eventType: 'SOMETHING_NEW' });
    expect(api.notes).toHaveBeenCalledTimes(3);
    api.getNote.mockRejectedValueOnce(new Error('Offline'));
    await send({ eventType: 'NOTE_UPDATED', noteId: 901 });
    expect(api.notes).toHaveBeenCalledTimes(4);
  });

  it('offers the newest notes at once but calls nothing complete before it is', async () => {
    let finish!: (all: typeof notes) => void;
    api.notes.mockImplementationOnce((onFirst: (page: typeof notes) => void) => {
      onFirst([notes[0]!]);
      return new Promise((resolve) => { finish = resolve; });
    });
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.firstNotes).toHaveLength(1));
    expect(result.current.notes).toEqual([]);
    expect(result.current.loading).toBe(true);
    // Saved and deleted while the rest is on its way: the list may be older than that.
    api.updateNote.mockResolvedValueOnce({ ...notes[0], content: 'New', version: 2 });
    await act(async () => { await result.current.updateNote(901, { content: 'New' }); });
    act(() => socket.state.callback?.({ eventType: 'NOTE_DELETED', noteId: 902 }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); finish([...notes, { id: 900, title: 'Oldest', content: '', tags: [] }]); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.firstNotes).toBeUndefined();
    expect(result.current.notes.map((note) => [note.id, note.content])).toEqual([[901, 'New'], [900, '']]);
  });

  it('shows the first page of a load that a refresh replaced', async () => {
    let first!: (page: typeof notes) => void;
    let finish!: (all: typeof notes) => void;
    api.notes.mockImplementationOnce((onFirst: typeof first) => { first = onFirst; return new Promise(() => {}); });
    api.notes.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(first).toBeDefined());
    act(() => { void result.current.refresh(); first([notes[0]!]); });
    expect(result.current.firstNotes).toHaveLength(1);
    await act(async () => { finish(notes); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(result.current.firstNotes).toBeUndefined();
    expect(result.current.notes).toHaveLength(2);
  });

  it('keeps all notes in place during a refresh', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    let finish!: (all: typeof notes) => void;
    api.notes.mockImplementationOnce((onFirst: (page: typeof notes) => void) => {
      onFirst([notes[0]!]);
      return new Promise((resolve) => { finish = resolve; });
    });
    let done!: Promise<void>;
    act(() => { done = result.current.refresh(); });
    expect(result.current.notes).toHaveLength(2);
    expect(result.current.firstNotes).toBeUndefined();
    await act(async () => { finish(notes); await done; });
    expect(result.current.notes).toHaveLength(2);
  });

  it('reports save failure to its caller and preserves the last confirmed note', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.updateNote.mockRejectedValueOnce(new Error('Offline'));
    await act(async () => {
      expect(await result.current.updateNote(901, { content: 'Unsaved' })).toBe(
        false,
      );
    });
    expect(result.current.notes[0].content).toBe('Saved text');
    api.updateNote.mockResolvedValueOnce({ ...notes[0], content: 'Retried' });
    await act(async () => {
      expect(await result.current.updateNote(901, { content: 'Retried' })).toBe(
        true,
      );
    });
    expect(result.current.notes[0].content).toBe('Retried');
    expect(result.current.error).toBeNull();
  });
  it('serializes direct updates with editor saves', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    let finish!: (value: typeof notes[number]) => void;
    api.updateNote.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce({ ...notes[0], content: 'Latest' });
    let first!: Promise<boolean | void>, second!: Promise<boolean | void>;
    await act(async () => {
      first = result.current.updateNote(901, { content: 'Earlier' });
      second = result.current.updateNote(901, { content: 'Latest' });
      await Promise.resolve();
    });
    expect(api.updateNote).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ ...notes[0], content: 'Earlier' }); await Promise.all([first, second]); });
    expect(api.updateNote).toHaveBeenCalledTimes(2);
    expect(result.current.notes[0].content).toBe('Latest');
  });
  it('restores the same note ID and links from Trash after refresh', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await settle();
    await act(async () => {
      await result.current.deleteNote(901);
      await result.current.refresh();
    });
    expect(result.current.notes.map((note) => note.id)).toEqual([902]);
    expect(result.current.links).toEqual([]);
    expect(result.current.trashedNotes?.[0].id).toBe(901);
    expect(api.deleteNote).not.toHaveBeenCalled();
    await settle();
    expect(memory.current.value('notes', 'trash')).toEqual([901]);
    act(() => {
      expect(result.current.restoreNote?.(901)).toBe(true);
    });
    await settle();
    expect(memory.current.value('notes', 'trash')).toEqual([]);
    expect(result.current.notes.map((note) => note.id)).toEqual([901, 902]);
    expect(result.current.links[0].id).toBe('link');
  });
  it('preserves a draft when switching notes before the debounce fires', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.updateNote.mockRejectedValue(new Error('Offline'));
    const props = {
      data: result.current,
      selectedId: 901,
      editMode: true,
      searchQuery: '',
      onSelect: vi.fn(),
      onToggleEdit: vi.fn(),
      onSearch: vi.fn(),
      onNewNote: vi.fn(),
    };
    const editor = render(<NotesView {...props} />);
    fireEvent.change(screen.getByLabelText('Note content (Markdown)'), {
      target: { value: 'Do not lose this' },
    });
    editor.rerender(<NotesView {...props} selectedId={902} />);
    await waitFor(() =>
      expect(api.updateNote).toHaveBeenCalledWith(
        901,
        expect.objectContaining({ content: 'Do not lose this' }),
      ),
    );
    await waitFor(async () =>
      expect(await deviceDocuments().get(noteDraftKey(901))).toMatchObject({ content: 'Do not lose this' }),
    );
    editor.rerender(<NotesView {...props} />);
    expect(screen.getByLabelText('Note content (Markdown)')).toHaveProperty(
      'value',
      'Do not lose this',
    );
    await waitFor(() => expect(screen.getByText('Save failed')).toBeTruthy());
  });
  it('stores note moves on the server and shows them on another device', async () => {
    const { result } = renderHook(() => useNoteTree(notes));
    await settle();
    act(() => result.current.move(902, 901, 'inside'));
    expect(result.current.forest[0].children[0].note.id).toBe(902);
    await settle();
    expect(memory.current.value('note-tree', 'tree')).toMatchObject({ 902: { parent: 901 } });
    const other = createMemoryWorkspace();
    other.seed('note-tree', 'tree', memory.current.value('note-tree', 'tree'), 'modulo.workspace.note-tree');
    memory.current = other;
    const second = renderHook(() => useNoteTree(notes));
    await settle();
    expect(second.result.current.forest[0].children[0].note.id).toBe(902);
  });
  it('keeps previous note versions on the server', async () => {
    const { result } = renderHook(useCoreWorkspace);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await settle();
    api.updateNote.mockResolvedValueOnce({ ...notes[0], content: 'New text' });
    await act(async () => { await result.current.updateNote(901, { content: 'New text' }); });
    await settle();
    expect(result.current.noteRevisions?.[0]).toMatchObject({ noteId: 901, content: 'Saved text' });
  });
});
