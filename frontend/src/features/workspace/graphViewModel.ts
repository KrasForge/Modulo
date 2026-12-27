import type { CoreLink, CoreNote } from '@modulo/core';
import { isAnchored } from './workspaceUtils';

export interface GraphViewInputNode {
  id: number;
  title: string;
  anchored: boolean;
  tags: string[];
  degree: number;
}

export interface GraphViewInputLink {
  source: number;
  target: number;
}

export interface GraphViewInput {
  key: string;
  nodes: GraphViewInputNode[];
  links: GraphViewInputLink[];
}

export interface GraphFilterOptions {
  tag?: string;
  hideOrphans?: boolean;
}

/**
 * Keep graph input deterministic and independent from transient React array
 * identities. Workspace synchronization can recreate otherwise identical note
 * and link arrays; treating that as a topology change makes the force layout
 * jump back to its initial positions.
 */
export function createGraphViewInput(
  notes: CoreNote[],
  links: CoreLink[],
  options: GraphFilterOptions = {},
): GraphViewInput {
  const tagFilter = options.tag && options.tag !== 'all' ? options.tag : undefined;
  const allNoteIds = new Set(notes.map((note) => note.id));
  const degreeMap = new Map<number, number>();
  for (const link of links) {
    if (!allNoteIds.has(link.sourceNoteId) || !allNoteIds.has(link.targetNoteId)) continue;
    degreeMap.set(link.sourceNoteId, (degreeMap.get(link.sourceNoteId) ?? 0) + 1);
    degreeMap.set(link.targetNoteId, (degreeMap.get(link.targetNoteId) ?? 0) + 1);
  }

  const nodes = notes
    .filter((note) => {
      if (tagFilter && !(note.tags ?? []).some((t) => t.name === tagFilter)) return false;
      if (options.hideOrphans && (degreeMap.get(note.id) ?? 0) === 0) return false;
      return true;
    })
    .map((note) => ({
      id: note.id,
      title: note.title || 'Untitled Note',
      anchored: isAnchored(note),
      tags: (note.tags ?? []).map((t) => t.name).sort(),
      degree: degreeMap.get(note.id) ?? 0,
    }))
    .sort((a, b) => a.id - b.id);

  const noteIds = new Set(nodes.map((node) => node.id));
  const graphLinks = links
    .filter((link) => noteIds.has(link.sourceNoteId) && noteIds.has(link.targetNoteId))
    .map((link) => ({ source: link.sourceNoteId, target: link.targetNoteId }))
    .sort((a, b) => a.source - b.source || a.target - b.target);

  return {
    key: JSON.stringify([
      nodes.map((node) => [node.id, node.title, node.anchored, node.degree]),
      graphLinks.map((link) => [link.source, link.target]),
    ]),
    nodes,
    links: graphLinks,
  };
}
