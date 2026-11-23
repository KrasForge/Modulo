// Personal curriculum (Internalization): self-designed learning tracks of ordered units, each with
// resources, an outcome, key questions that become flashcards, and an optional Skill Tree link.
// Stored in the `personal-curriculum` collection: tracks have category "Track", units "Unit".
import { newLifeId, type LifeRecord } from './lifeStore';

export const TRACK_STATUSES = ['Active', 'Paused', 'Done'] as const;
export const UNIT_STATUSES = ['Not started', 'In progress', 'Done', 'Skipped'] as const;
export type ResourceKind = 'link' | 'source' | 'bookmark' | 'note' | 'media';
export interface Resource { id: string; kind: ResourceKind; label: string; value: string; done?: boolean }

const json = <T,>(value: string | undefined, fallback: T): T => { if (!value) return fallback; try { return (JSON.parse(value) as T) ?? fallback; } catch { return fallback; } };
const base = (title: string, category: 'Track' | 'Unit', status: string, values: Record<string, string>, date?: string): LifeRecord =>
  ({ id: newLifeId('record'), title: title.trim().slice(0, 1000), status, category, date: date || undefined, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values });

export const newTrack = (title: string, goal = '', target = '') => base(title, 'Track', 'Active', { goal: goal.trim(), createdAt: new Date().toISOString() }, target);
export const newUnit = (trackId: string, title: string, order: number, values: Record<string, string> = {}) =>
  base(title, 'Unit', 'Not started', { trackId, order: String(order), ...values });

export const tracksOf = (records: LifeRecord[]) => records.filter((record) => record.category === 'Track');
export const unitsOf = (records: LifeRecord[], trackId: string) => records.filter((record) => record.category === 'Unit' && record.values.trackId === trackId)
  .sort((a, b) => Number(a.values.order) - Number(b.values.order) || a.title.localeCompare(b.title));
export const resourcesOf = (unit: LifeRecord): Resource[] => json<Resource[]>(unit.values.resources, []).filter((item) => item && item.id && item.label);
export const questionsOf = (unit: LifeRecord) => (unit.values.questions ?? '').split('\n').map((line) => line.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);

export interface TrackProgress { total: number; done: number; skipped: number; inProgress: number; hours: number; hoursDone: number; share: number; next?: LifeRecord; overdue: boolean }
export function trackProgress(track: LifeRecord, records: LifeRecord[], today = new Date().toISOString().slice(0, 10)): TrackProgress {
  const units = unitsOf(records, track.id);
  const counted = units.filter((unit) => unit.status !== 'Skipped');
  const done = counted.filter((unit) => unit.status === 'Done').length;
  const hours = counted.reduce((sum, unit) => sum + (Number(unit.values.hours) || 0), 0);
  const hoursDone = counted.filter((unit) => unit.status === 'Done').reduce((sum, unit) => sum + (Number(unit.values.hours) || 0), 0);
  const next = units.find((unit) => unit.status === 'In progress') ?? units.find((unit) => unit.status === 'Not started');
  return { total: counted.length, done, skipped: units.length - counted.length, inProgress: units.filter((unit) => unit.status === 'In progress').length, hours, hoursDone,
    share: counted.length ? done / counted.length : 0, next, overdue: Boolean(track.date && track.date < today && track.status === 'Active' && done < counted.length) };
}

/** The next unit of each active track, the one in progress first. */
export function nextUp(records: LifeRecord[]): { track: LifeRecord; unit: LifeRecord }[] {
  return tracksOf(records).filter((track) => track.status === 'Active').map((track) => ({ track, unit: trackProgress(track, records).next }))
    .filter((item): item is { track: LifeRecord; unit: LifeRecord } => Boolean(item.unit))
    .sort((a, b) => (a.unit.status === 'In progress' ? 0 : 1) - (b.unit.status === 'In progress' ? 0 : 1) || (a.unit.date ?? '9999').localeCompare(b.unit.date ?? '9999'));
}

/** Moves a unit one place up or down within its track, renumbering the track's order. */
export function moveUnit(records: LifeRecord[], unitId: string, direction: -1 | 1): LifeRecord[] {
  const unit = records.find((record) => record.id === unitId);
  if (!unit) return records;
  const units = unitsOf(records, unit.values.trackId);
  const index = units.findIndex((item) => item.id === unitId);
  const target = index + direction;
  if (target < 0 || target >= units.length) return records;
  const reordered = [...units];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  const order = new Map(reordered.map((item, position) => [item.id, String(position + 1)]));
  return records.map((record) => (order.has(record.id) ? { ...record, values: { ...record.values, order: order.get(record.id)! } } : record));
}

/** One flashcard per key question not yet carded (deck = track title). */
export function unitFlashcards(track: LifeRecord, unit: LifeRecord, existing: LifeRecord[]): LifeRecord[] {
  const carded = new Set(existing.filter((card) => card.values.source === `curriculum:${unit.id}`).map((card) => card.title));
  return questionsOf(unit).filter((question) => !carded.has(question.slice(0, 200))).map((question) => ({
    id: newLifeId('record'), title: question.slice(0, 200), status: 'New', category: 'Concept', recurrence: 'Once', favorite: false, tags: ['curriculum'], checklist: [], log: [],
    date: new Date().toISOString().slice(0, 10),
    values: { deck: track.title.slice(0, 200), source: `curriculum:${unit.id}`, front: question, back: `${unit.title}${unit.values.outcome ? `: ${unit.values.outcome}` : ''}. Answer from your notes on this unit.` },
  }));
}

/** The track as a syllabus note. */
export function syllabusMarkdown(track: LifeRecord, records: LifeRecord[]): string {
  const progress = trackProgress(track, records);
  const units = unitsOf(records, track.id);
  return [
    `# ${track.title}`, '',
    ...(track.values.goal ? [`**Goal:** ${track.values.goal}`, ''] : []),
    `${progress.done} of ${progress.total} units done${progress.hours ? ` · ${progress.hoursDone} of ${progress.hours} hours` : ''}${track.date ? ` · target ${track.date}` : ''}`, '',
    ...units.flatMap((unit, index) => {
      const resources = resourcesOf(unit);
      const questions = questionsOf(unit);
      return [
        `## ${index + 1}. ${unit.title}${unit.status === 'Done' ? ' ✓' : unit.status === 'Skipped' ? ' (skipped)' : ''}`, '',
        ...(unit.values.outcome ? [`After this unit: ${unit.values.outcome}`, ''] : []),
        ...(resources.length ? ['Resources:', ...resources.map((item) => `- ${item.done ? '[x]' : '[ ]'} ${item.kind === 'link' ? `[${item.label}](${item.value})` : `${item.label} (${item.kind})`}`), ''] : []),
        ...(questions.length ? ['Key questions:', ...questions.map((question) => `- ${question}`), ''] : []),
        ...(unit.values.reflection ? [`Reflection: ${unit.values.reflection}`, ''] : []),
      ];
    }),
  ].join('\n').trim();
}
