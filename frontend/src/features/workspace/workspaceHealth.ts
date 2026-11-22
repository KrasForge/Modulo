// Workspace health checks for the Maintenance stage: things that silently rot in a knowledge base.
import type { CoreLink, CoreNote, CoreTag } from '@modulo/core';
import { parseWikiRef } from './outline';
import type { LifeRecord } from './lifeStore';

const WIKI_RE = /\[\[([^\]]+)\]\]/g;
const DAILY_TITLE = /^\d{4}-\d{2}-\d{2}$/;
const text = (note: CoreNote) => `${note.markdownContent ?? ''}\n${note.content ?? ''}`;

export interface BrokenLink { note: CoreNote; target: string }
export interface HealthReport {
  brokenLinks: BrokenLink[];
  orphans: CoreNote[];
  empty: CoreNote[];
  duplicates: CoreNote[][];
  unusedTags: CoreTag[];
  uncitableSources: LifeRecord[];
  unsupportedClaims: LifeRecord[];
}

/** Wiki-links resolve by exact trimmed title, the same rule the Markdown renderer uses. */
export function brokenWikiLinks(notes: CoreNote[]): BrokenLink[] {
  const titles = new Set(notes.map((note) => note.title.trim()));
  const broken: BrokenLink[] = [];
  for (const note of notes) {
    const seen = new Set<string>();
    for (const match of text(note).matchAll(WIKI_RE)) {
      const { target } = parseWikiRef(match[1]);
      if (target && !titles.has(target) && !seen.has(target)) { seen.add(target); broken.push({ note, target }); }
    }
  }
  return broken;
}

export function workspaceHealth(notes: CoreNote[], links: CoreLink[], tags: CoreTag[], sources: LifeRecord[], claims: LifeRecord[]): HealthReport {
  const byTitle = new Map(notes.map((note) => [note.title.trim(), note.id]));
  const connected = new Set<number>();
  for (const link of links) { connected.add(link.sourceNoteId); connected.add(link.targetNoteId); }
  for (const note of notes) for (const match of text(note).matchAll(WIKI_RE)) {
    const target = byTitle.get(parseWikiRef(match[1]).target);
    if (target !== undefined && target !== note.id) { connected.add(note.id); connected.add(target); }
  }
  const groups = new Map<string, CoreNote[]>();
  for (const note of notes) { const key = note.title.trim().toLocaleLowerCase(); if (key) groups.set(key, [...(groups.get(key) ?? []), note]); }
  const usedTags = new Set(notes.flatMap((note) => note.tags.map((tag) => tag.name)));
  return {
    brokenLinks: brokenWikiLinks(notes),
    orphans: notes.filter((note) => !connected.has(note.id) && !note.tags.length && !DAILY_TITLE.test(note.title.trim()) && text(note).trim().length > 0),
    empty: notes.filter((note) => !text(note).trim()),
    duplicates: [...groups.values()].filter((group) => group.length > 1),
    unusedTags: tags.filter((tag) => !usedTags.has(tag.name)),
    uncitableSources: sources.filter((source) => source.status !== 'Archived' && !source.values.doi?.trim() && !source.values.url?.trim() && !source.values.isbn?.trim()),
    unsupportedClaims: claims.filter((claim) => claim.category === 'Claim' && !['Refuted', 'Accepted'].includes(claim.status) && !claim.values.sourceIds?.trim()),
  };
}

/** Bookmark and source URLs to probe for dead links, at most 25 per run. */
export function linkTargets(bookmarks: LifeRecord[], sources: LifeRecord[]): { id: string; url: string; title: string; collection: string }[] {
  return [
    ...bookmarks.filter((item) => item.status !== 'Archived').map((item) => ({ id: item.id, url: item.values.url ?? '', title: item.title, collection: 'bookmark-read-later' })),
    ...sources.filter((item) => item.status !== 'Archived').map((item) => ({ id: item.id, url: item.values.url ?? '', title: item.title, collection: 'evidence-library' })),
  ].filter((item) => /^https?:\/\//i.test(item.url)).slice(0, 25);
}
