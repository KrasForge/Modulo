import type { CoreLink, CoreNote } from '@modulo/core';
import { linkGraph, type LinkGraph } from '../chora/linkGraph';

/** All notes with their links. Notes keep the order of their ids, so that an edit does not arrange the picture anew. */
export const notesGraph = (notes: readonly CoreNote[], links: readonly CoreLink[]): LinkGraph => linkGraph(
  [...notes].sort((a, b) => a.id - b.id).map((note) => ({ id: String(note.id), name: note.title || 'Untitled Note' })),
  links.map((link) => [String(link.sourceNoteId), String(link.targetNoteId)] as const),
);
