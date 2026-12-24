import type { InboxKind, ParaData, ParaInboxItem } from '../para';
import { noteOf, routeCapture, type ParaDestination } from '../../../packs/para/paraRouting';
import { useDurableRecord } from '../plugins/useDurableRecord';
import { useParaStore } from '../useParaStore';

/** The record of the plugin Universal Inbox (workspaceTools/InboxView.tsx), which keeps every capture in a note. */
interface NoteCaptures { version: 1; data: { items: { noteId: number; kind: string; capturedAt: string; filed: boolean }[] } }
const NOTHING: NoteCaptures = { version: 1, data: { items: [] } };
function noteCaptures(value: unknown): NoteCaptures {
  if (!Array.isArray((value as NoteCaptures | null)?.data?.items)) throw new Error('Invalid inbox.');
  return value as NoteCaptures;
}
const KIND_OF: Record<string, InboxKind> = { URL: 'Link', 'Voice memo': 'Voice' };

export interface Capture extends ParaInboxItem {
  /** Kept by the plugin Universal Inbox; its title is that of the note. */
  noteOnly?: boolean;
}

const ids = (data: ParaData) => new Set([...data.tasks, ...data.projects, ...data.areas, ...data.resources].map((entry) => entry.id));

/** Everything captured and not yet dealt with, wherever it was captured. */
export function useCaptures() {
  const [para, persist, ready] = useParaStore();
  const notes = useDurableRecord('universal-inbox', 'records', 'workspace-tool', NOTHING, noteCaptures);
  const kept = new Set(para.inbox.map(noteOf));
  const captures: Capture[] = [
    ...para.inbox,
    ...notes.value.data.items.filter((item) => !item.filed && !kept.has(item.noteId))
      .map((item): Capture => ({ id: `note-${item.noteId}`, title: '', kind: KIND_OF[item.kind] ?? 'Thought', capturedAt: item.capturedAt, sourceId: `note:${item.noteId}`, noteOnly: true })),
  ].sort((a, b) => (Date.parse(b.capturedAt) || 0) - (Date.parse(a.capturedAt) || 0));

  const settle = (noteId: number | undefined, filed: boolean) => notes.set((current) => ({
    ...current, data: { ...current.data, items: current.data.items.map((item) => (item.noteId === noteId ? { ...item, filed } : item)) },
  }));
  /** Takes a capture out of the inbox; `change` is what becomes of it in the same step. Answers how to undo it, or null if nothing was done. */
  const file = (item: Capture, change: (data: ParaData) => ParaData = (data) => data): (() => void) | null => {
    let created = new Set<string>();
    const done = persist((current) => {
      const next = change(current);
      const before = ids(current);
      created = new Set([...ids(next)].filter((id) => !before.has(id)));
      return { ...next, inbox: next.inbox.filter((entry) => entry.id !== item.id) };
    });
    if (!done || (item.noteOnly && !settle(noteOf(item), true))) return null;
    // Only what this step created goes; edits made since then stay.
    const without = <T extends { id: string }>(rows: T[]) => rows.filter((row) => !created.has(row.id));
    return () => {
      if (item.noteOnly) settle(noteOf(item), false);
      persist((current) => ({
        ...current,
        inbox: item.noteOnly ? current.inbox : [item, ...current.inbox.filter((entry) => entry.id !== item.id)],
        tasks: without(current.tasks), projects: without(current.projects), areas: without(current.areas), resources: without(current.resources),
      }));
    };
  };
  return {
    captures,
    ready,
    add: (item: ParaInboxItem) => persist((current) => ({ ...current, inbox: [item, ...current.inbox] })),
    file,
    route: (item: Capture, destination: ParaDestination) => file(item, (data) => routeCapture(data, item, destination)),
  };
}
