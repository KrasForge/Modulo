import { authService } from '../auth/authService';
import webSocketService, { type NoteUpdateMessage } from '../../services/websocket';
import { NoteHttpError } from '../../services/offlineNotes';
import { NOTE_TRASH_KEY, type NoteRevision } from './workspaceRecovery';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { useNoteRevisions } from './noteRevisionsStore';
import { noteText } from './noteDrafts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createCoreAPI } from '@modulo/core';
import type { CoreLink, CoreNote, CoreTag } from '@modulo/core';

// Blockchain anchoring is not a core note-data operation — call the endpoint
// directly so we avoid importing workspaceApi here.
async function requestAnchor(id: number): Promise<void> {
  const res = await fetch(`/api/notes/${id}/upload-to-ipfs`, {
    method: 'POST',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to anchor note: ${res.status}`);
  }
}

/** Live messages are applied together, and beyond this many notes the whole workspace is loaded instead. */
const COLLECT_MS = 150;
const MOST_SINGLE_NOTES = 20;

export interface WorkspaceData {
  /** All notes, or none until all are loaded: exports, counts and "is there a note for today" rely on that. */
  notes: CoreNote[];
  /** The newest notes while the first load is still running. For lists on screen only. */
  firstNotes?: CoreNote[];
  links: CoreLink[];
  tags: CoreTag[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  createNote: (title?: string, content?: string, tags?: string[]) => Promise<CoreNote | null>;
  updateNote: (
    id: number,
    patch: { title?: string; content?: string; markdownContent?: string },
  ) => Promise<boolean | void>;
  trashedNotes?: CoreNote[];
  noteRevisions?: NoteRevision[];
  allLinks?: CoreLink[];
  restoreNote?: (id: number) => boolean;
  deleteNote: (id: number) => Promise<boolean | void>;
  anchorNote: (id: number) => Promise<void>;
  addTag: (id: number, tagName: string) => Promise<boolean | void>;
  removeTag: (id: number, tagId: string) => Promise<void>;
  createLink: (
    sourceId: number,
    targetId: number,
    linkType?: string,
  ) => Promise<boolean | void>;
  removeLink: (linkId: string) => Promise<void>;
}

export function useCoreWorkspace(): WorkspaceData {
  const api = useMemo(() => createCoreAPI(), []);

  const [allNotes, setNotes] = useState<CoreNote[]>([]);
  const latestNotes = useRef<CoreNote[]>([]);
  /** `allNotes` holds only the first page yet. */
  const [partial, setPartial] = useState(false);
  const noteRequests = useRef(new Map<number, Promise<boolean>>());
  const refreshSequence = useRef(0);
  /** What changed since the running load began: the list it returns may be older. `null` is a deleted note. */
  const touched = useRef(new Map<number, CoreNote | null>());
  const [links, setLinks] = useState<CoreLink[]>([]);
  const [tags, setTags] = useState<CoreTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [trash, setTrash] = useServerWorkspaceStore<number[]>(
    'notes',
    'trash',
    'modulo.workspace.note-trash',
    [],
    parseNoteTrash,
    NOTE_TRASH_KEY,
    'Note trash',
  );
  const { revisions: noteRevisions, record: recordRevision } = useNoteRevisions();
  const readable = useMemo(() => {
    const hidden = new Set(trash);
    return allNotes.filter((note) => !hidden.has(note.id));
  }, [allNotes, trash]);
  const notes = useMemo(() => (partial ? [] : readable), [partial, readable]);
  const trashedNotes = useMemo(() => {
    const hidden = new Set(trash);
    return partial ? [] : allNotes.filter((note) => hidden.has(note.id));
  }, [partial, allNotes, trash]);
  // The same list as long as nothing changed: it goes to the frames of the plugins, which would copy and draw it again.
  const readableLinks = useMemo(() => {
    const hidden = new Set(trash);
    return hidden.size ? links.filter((link) => !hidden.has(link.sourceNoteId) && !hidden.has(link.targetNoteId)) : links;
  }, [links, trash]);
  const restoreNote = useCallback(
    (id: number) =>
      setTrash((previous) => previous.filter((value) => value !== id)),
    [setTrash],
  );

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    setLoading(true);
    setError(null);
    touched.current.clear();
    const session = authService.stateSession?.();
    const identity = JSON.stringify(session ? [session.issuer, session.subject] : null);
    const sameAccount = () => {
      const now = authService.stateSession?.();
      return identity === JSON.stringify(now ? [now.issuer, now.subject] : null);
    };
    const active = () => sequence === refreshSequence.current && sameAccount();
    try {
      const current = (loaded: CoreNote[]) => {
        const changed = touched.current;
        if (changed.size === 0) return loaded;
        const versions = new Map(loaded.map((note) => [note.id, note.version ?? 0]));
        const newer = [...changed.values()].filter((note): note is CoreNote => !!note && (note.version ?? 0) >= (versions.get(note.id) ?? 0));
        const replaced = new Set([...newer.map((note) => note.id), ...[...changed].filter(([, note]) => !note).map(([id]) => id)]);
        return [...newer, ...loaded.filter((note) => !replaced.has(note.id))];
      };
      // Only the first load shows a part: a refresh must not make notes disappear meanwhile.
      // The page of a load that another one replaced will do, because the other one waits for it to end.
      const showFirst = (page: CoreNote[]) => {
        if (!sameAccount() || latestNotes.current.length > 0) return;
        latestNotes.current = page;
        setNotes(page);
        setPartial(true);
      };
      const [loaded, tagList] = await Promise.all([api.notes(showFirst), api.tags().catch(() => [])]);
      if (!active()) return;
      const noteList = current(loaded);
      latestNotes.current = noteList;
      setNotes(noteList);
      setPartial(false);
      setTags(tagList);
      try {
        const incomingLinks = await api.links();
        if (active()) setLinks(incomingLinks);
      } catch {
        setLinks([]);
      }
    } catch (e) {
      if (active()) setError(e instanceof Error ? e.message : 'Failed to load workspace');
      // Keep the last readable workspace when refresh cannot reach the server.
    } finally {
      if (active()) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    let session = authService.stateSession?.();
    let identity = JSON.stringify(session ? [session.issuer, session.subject] : null);
    const stop = authService.subscribeSession?.(() => {
      session = authService.stateSession?.();
      const next = JSON.stringify(session ? [session.issuer, session.subject] : null);
      if (next === identity) return;
      identity = next; latestNotes.current = []; setNotes([]); setPartial(false); setTags([]); setLinks([]); noteRequests.current.clear();
      void refresh();
    });
    void refresh();
    return stop;
  }, [refresh]);

  useEffect(()=>{const changed=()=>void refresh();window.addEventListener("modulo:properties-changed",changed);return()=>window.removeEventListener("modulo:properties-changed",changed);},[refresh]);

  const upsertNote = useCallback((note: CoreNote) => {
    touched.current.set(note.id, note);
    latestNotes.current = [
      note,
      ...latestNotes.current.filter((item) => item.id !== note.id),
    ];
    setNotes((prev) => {
      const idx = prev.findIndex((n) => n.id === note.id);
      if (idx === -1) return [note, ...prev];
      const next = prev.slice();
      next[idx] = note;
      return next;
    });
  }, []);

  const dropNote = useCallback((id: number) => {
    touched.current.set(id, null);
    latestNotes.current = latestNotes.current.filter((note) => note.id !== id);
    setNotes((prev) => prev.filter((note) => note.id !== id));
    setLinks((prev) => prev.filter((link) => link.sourceNoteId !== id && link.targetNoteId !== id));
  }, []);

  // A message names what changed, so only that is loaded.
  useEffect(() => {
    let messages: NoteUpdateMessage[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const apply = async () => {
      timer = undefined;
      const batch = messages;
      messages = [];
      const ids = new Set<number>();
      for (const message of batch) {
        const { eventType, noteId, linkId, linkType, sourceNoteId, targetNoteId } = message;
        if ((eventType === 'NOTE_CREATED' || eventType === 'NOTE_UPDATED') && noteId != null) ids.add(noteId);
        else if (eventType === 'NOTE_DELETED' && noteId != null) { ids.delete(noteId); dropNote(noteId); }
        else if (eventType === 'NOTE_LINK_CREATED' && linkId && linkType && sourceNoteId != null && targetNoteId != null) {
          setLinks((prev) => prev.some((link) => link.id === linkId) ? prev : [...prev, { id: linkId, linkType, sourceNoteId, targetNoteId }]);
        } else if (eventType === 'NOTE_LINK_DELETED' && linkId) setLinks((prev) => prev.filter((link) => link.id !== linkId));
        else { void refresh(); return; }
      }
      if (ids.size > MOST_SINGLE_NOTES) { void refresh(); return; }
      if (ids.size === 0) return;
      const sequence = refreshSequence.current;
      try {
        const [notes, tagList] = await Promise.all([
          Promise.all([...ids].map((id) => api.getNote(id).catch((reason: unknown) => {
            if (reason instanceof NoteHttpError && reason.status === 404) return id;
            throw reason;
          }))),
          api.tags().catch(() => null),
        ]);
        // Another account, or a load that began later and has all of this.
        if (stopped || sequence !== refreshSequence.current) return;
        for (const note of notes) {
          if (typeof note === 'number') { dropNote(note); continue; }
          const shown = latestNotes.current.find((item) => item.id === note.id);
          if (!shown || (note.version ?? 0) >= (shown.version ?? 0)) upsertNote(note);
        }
        if (tagList) setTags(tagList);
      } catch {
        if (!stopped) void refresh();
      }
    };
    const unsubscribe = webSocketService.subscribe((message) => {
      messages.push(message);
      timer ??= setTimeout(() => void apply(), COLLECT_MS);
    });
    void webSocketService.connect();
    return () => { stopped = true; clearTimeout(timer); unsubscribe(); };
  }, [api, refresh, upsertNote, dropNote]);

  const createNote = useCallback(
    async (title = 'Untitled Note', content = '', tags?: string[]): Promise<CoreNote | null> => {
      try {
        // A new note starts with an empty body; the title lives in its own field.
        const created = await api.createNote(title, content, tags);
        upsertNote(created);
        return created;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to create note');
        return null;
      }
    },
    [api, upsertNote],
  );

  const updateNote = useCallback(
    async (
      id: number,
      patch: { title?: string; content?: string; markdownContent?: string },
    ) => {
      const queued = (
        noteRequests.current.get(id) ?? Promise.resolve(true)
      ).then(async () => {
        try {
          const previous = latestNotes.current.find((note) => note.id === id);
          if (previous) {
            recordRevision({
              id: crypto.randomUUID(),
              noteId: id,
              ...noteText(previous),
              date: new Date().toISOString(),
            });
          }
          const updated = await api.updateNote(id, patch);
          upsertNote(updated);
          setError(null);
          return true;
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Failed to save note');
          return false;
        }
      });
      noteRequests.current.set(id, queued);
      void queued.finally(() => {
        if (noteRequests.current.get(id) === queued)
          noteRequests.current.delete(id);
      });
      return queued;
    },
    [api, upsertNote, recordRevision],
  );

  const deleteNote = useCallback(
    async (id: number) => {
      const saved = setTrash((previous) =>
        previous.includes(id) ? previous : [...previous, id],
      );
      if (!saved) setError('Could not move the note to Trash. Please retry.');
      return saved;
    },
    [setTrash],
  );

  const anchorNote = useCallback(
    async (id: number) => {
      try {
        await requestAnchor(id);
        const fresh = await api.getNote(id);
        upsertNote(fresh);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to anchor note');
      }
    },
    [api, upsertNote],
  );

  const addTag = useCallback(
    async (id: number, tagName: string) => {
      try {
        const updated = await api.addTag(id, tagName);
        upsertNote(updated);
        setTags(await api.tags());
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to add tag');
        return false;
      }
    },
    [api, upsertNote],
  );

  const removeTag = useCallback(
    async (id: number, tagId: string) => {
      try {
        const updated = await api.removeTag(id, tagId);
        upsertNote(updated);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to remove tag');
      }
    },
    [api, upsertNote],
  );

  const createLink = useCallback(
    async (sourceId: number, targetId: number, linkType = 'RELATED') => {
      try {
        const created = await api.createLink(sourceId, targetId, linkType);
        setLinks((prev) => [...prev.filter((link) => link.id !== created.id), created]);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to create link');
        return false;
      }
    },
    [api],
  );

  const removeLink = useCallback(
    async (linkId: string) => {
      try {
        await api.removeLink(linkId);
        setLinks((prev) => prev.filter((l) => l.id !== linkId));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to remove link');
      }
    },
    [api],
  );

  return {
    notes,
    firstNotes: partial ? readable : undefined,
    trashedNotes,
    noteRevisions,
    allLinks: links,
    restoreNote,
    links: readableLinks,
    tags,
    loading,
    error,
    refresh,
    createNote,
    updateNote,
    deleteNote,
    anchorNote,
    addTag,
    removeTag,
    createLink,
    removeLink,
  };
}

function parseNoteTrash(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id)) : [];
}
