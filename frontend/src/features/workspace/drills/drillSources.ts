import type { CoreNote } from '@modulo/core';
import { FLASHCARDS_PLUGIN_ID, READING_ANNOTATIONS_PLUGIN_ID } from '../foundationTools';
import type { LifeRecord } from '../lifeStore';
import { MEDIA_TYPE_PLUGIN_DEFINITIONS } from '../mediaLibrary';
import { questionsOf } from '../personalCurriculum';
import { locate, notePath, passageAt, type Passage } from './passage';

/** `unknown`: nobody recorded what the source said, or the source has not been loaded. */
export type SourceState = 'same' | 'changed' | 'gone' | 'unknown';
export interface DrillSource { label: string; path: string | null; state: SourceState; /** What the source says now, if that is something else. */ now?: string; passage?: Passage }
export type Records = Record<string, readonly LifeRecord[]>;

/** Records of these plugins are read to see whether a card still says what they say. */
export const SOURCE_PLUGINS = [READING_ANNOTATIONS_PLUGIN_ID, 'evidence-claims', 'personal-curriculum'];

/** Kept with a card when it is made: the exact text it came from. */
export const boundTo = (text: string, passage?: Passage): Record<string, string> => ({
  passageText: text,
  ...(passage ? { passageStart: String(passage.start), passageBefore: passage.before, passageAfter: passage.after } : {}),
});

const MEDIA_PLUGINS: ReadonlySet<string> = new Set([...MEDIA_TYPE_PLUGIN_DEFINITIONS.map((one) => one.pluginId),
  'media', 'media-library', 'media-diary-reviews', 'lists-rankings', 'metadata-artwork-resolver', 'music-library']);

/** Leisure is never study: nothing that belongs to an item of the hub Media can become a card or come up in a drill. */
export function isFromMedia(record: LifeRecord, annotations: readonly LifeRecord[] = []): boolean {
  if (record.values.mediaId) return true;
  const [plugin, id] = split(record.values.source);
  if (MEDIA_PLUGINS.has(plugin) || plugin.startsWith('media-')) return true;
  return plugin === READING_ANNOTATIONS_PLUGIN_ID && annotations.some((one) => one.id === id && Boolean(one.values.mediaId));
}

export const drillCards = (cards: readonly LifeRecord[], annotations: readonly LifeRecord[] = []): LifeRecord[] =>
  cards.filter((card) => !isFromMedia(card, annotations));

function split(source = ''): [string, string] {
  const colon = source.indexOf(':');
  return colon < 0 ? [source, ''] : [source.slice(0, colon), source.slice(colon + 1)];
}

const recordSource = (card: LifeRecord, records: readonly LifeRecord[] | undefined, id: string, view: string, what: string, textOf: (record: LifeRecord) => string): DrillSource => {
  const record = records?.find((one) => one.id === id);
  // An empty list may also be one that has not been loaded yet.
  if (!record) return { label: what, path: null, state: records?.length ? 'gone' : 'unknown' };
  const kept = card.values.passageText, now = textOf(record);
  const state = kept === undefined ? 'unknown' : kept === now ? 'same' : 'changed';
  return { label: record.title, path: `/app/${view}?record=${encodeURIComponent(id)}`, state, ...(state === 'changed' ? { now } : {}) };
};

export const annotationText = (record: LifeRecord): string => record.values.excerpt || record.notes || '';
export const claimText = (claim: LifeRecord): string => `${claim.title}\n${claim.status}`;

/** Where a card came from, or null for one that somebody wrote without a source. Dossiers: see `useDossierSource`. */
export function drillSource(card: LifeRecord, notes: readonly CoreNote[], records: Records): DrillSource | null {
  const [plugin, id] = split(card.values.source);
  if (plugin === 'note' || (!plugin && card.values.sourceNoteId)) return noteSource(card, notes);
  if (plugin === READING_ANNOTATIONS_PLUGIN_ID) return recordSource(card, records[READING_ANNOTATIONS_PLUGIN_ID], id, READING_ANNOTATIONS_PLUGIN_ID, 'Reading annotation', annotationText);
  if (plugin === 'claim') return recordSource(card, records['evidence-claims'], id, 'evidence-claims', 'Claim', claimText);
  if (plugin === 'curriculum') {
    const found = recordSource(card, records['personal-curriculum'], id, 'personal-curriculum', 'Curriculum unit', () => '');
    if (!found.path) return found;
    const unit = records['personal-curriculum'].find((one) => one.id === id)!;
    return { label: found.label, path: found.path, state: questionsOf(unit).includes(card.values.front ?? '') ? 'same' : 'changed' };
  }
  return null;
}

function noteSource(card: LifeRecord, notes: readonly CoreNote[]): DrillSource {
  const { sourceNoteId, sourceNoteTitle, passageText, passageStart, passageBefore = '', passageAfter = '', back = '' } = card.values;
  const id = Number(sourceNoteId || split(card.values.source)[1]);
  const note = notes.find((one) => one.id === id);
  if (!note) return { label: sourceNoteTitle || `Note ${id}`, path: null, state: notes.length ? 'gone' : 'unknown' };
  const text = note.markdownContent ?? note.content ?? '';
  // Cards made before passages were kept: their answer was mostly the passage itself.
  if (passageText === undefined) {
    const at = back ? text.indexOf(back) : -1;
    return { label: note.title, path: notePath(id, at < 0 ? null : { start: at, end: at + back.length }), state: at < 0 ? 'unknown' : 'same' };
  }
  const found = locate(text, { start: Number(passageStart) || 0, quote: passageText, before: passageBefore, after: passageAfter });
  if (found.state === 'same') return { label: note.title, path: notePath(id, found.range), state: 'same' };
  return { label: note.title, path: notePath(id, found.range), state: 'changed',
    ...(found.range ? { now: text.slice(found.range.start, found.range.end), passage: passageAt(text, found.range.start, found.range.end) } : {}) };
}

/** Somebody read what the source says now and wants to learn that. The answer changes only if it was the passage. */
export function rebind(card: LifeRecord, source: DrillSource): LifeRecord {
  if (source.now === undefined) return card;
  const wasAnswer = card.values.back?.trim() === card.values.passageText?.trim();
  return { ...card, values: { ...card.values, ...boundTo(source.now, source.passage), ...(wasAnswer ? { back: source.now.trim() } : {}) } };
}

/** `/drill`, `/drill Mandarin`. */
export const drillPath = (deck: string): string => `${FLASHCARDS_PLUGIN_ID}${deck ? `?deck=${encodeURIComponent(deck)}` : ''}`;
