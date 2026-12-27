import { describe, expect, it } from 'vitest';
import type { CoreLink, CoreNote } from '@modulo/core';
import { createGraphViewInput } from '../graphViewModel';

const note = (id: number, title: string, tags: string[] = []): CoreNote => ({
  id,
  title,
  content: '',
  tags: tags.map((name, i) => ({ id: String(i + 1), name })),
});

const link = (sourceNoteId: number, targetNoteId: number): CoreLink => ({
  id: `${sourceNoteId}-${targetNoteId}`,
  sourceNoteId,
  targetNoteId,
  linkType: 'WIKILINK',
});

describe('createGraphViewInput', () => {
  it('produces a deterministic key independent of array order', () => {
    const a = createGraphViewInput([note(2, 'B'), note(1, 'A')], [link(2, 1)]);
    const b = createGraphViewInput([note(1, 'A'), note(2, 'B')], [link(2, 1)]);
    expect(a.key).toBe(b.key);
    expect(a.nodes.map((n) => [n.id, n.degree])).toEqual([[1, 1], [2, 1]]);
  });

  it('filters by tag and optionally hides orphan notes', () => {
    const notes = [note(1, 'Hub', ['research']), note(2, 'Leaf', ['research']), note(3, 'Orphan', ['research']), note(4, 'Other', ['life'])];
    const links = [link(1, 2)];

    const byTag = createGraphViewInput(notes, links, { tag: 'research' });
    expect(byTag.nodes.map((n) => n.id)).toEqual([1, 2, 3]);

    const noOrphans = createGraphViewInput(notes, links, { tag: 'research', hideOrphans: true });
    expect(noOrphans.nodes.map((n) => n.id)).toEqual([1, 2]);
    expect(noOrphans.links).toEqual([{ source: 1, target: 2 }]);
  });
});
