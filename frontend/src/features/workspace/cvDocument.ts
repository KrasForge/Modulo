import type { LifeCollectionData, LifeRecord } from './lifeStore';
import { newLifeId } from './lifeStore';

/**
 * Career → CV rendered as a document. Entries stay in the `career-portfolio`
 * life collection (so the generic editor, search and relations keep working);
 * the personal header (name, contact, summary) lives in its own small record.
 *
 * Dates on CV entries may be `YYYY`, `YYYY-MM` or `YYYY-MM-DD`: a CV usually
 * only knows the year or month, and inventing a day would misstate it.
 */

export const CV_HEADER_NAMESPACE = 'career-cv';
export const CV_HEADER_SCHEMA = 'modulo.workspace.career-cv-header';

export interface CvHeader {
  version: 1;
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  summary: string;
  /** Show active public entries from Career → Profiles under the contact line. */
  showProfiles: boolean;
}

export const emptyCvHeader = (): CvHeader => ({ version: 1, fullName: '', headline: '', email: '', phone: '', location: '', website: '', summary: '', showProfiles: true });

const text = (value: unknown): string => typeof value === 'string' ? value : '';

export function parseCvHeader(value: unknown): CvHeader {
  const raw = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  return {
    version: 1,
    fullName: text(raw.fullName), headline: text(raw.headline), email: text(raw.email), phone: text(raw.phone),
    location: text(raw.location), website: text(raw.website), summary: text(raw.summary),
    showProfiles: raw.showProfiles !== false,
  };
}

/** Sections in reading order. `wide` sections list dated entries; the rest render compactly. */
export const CV_SECTIONS = [
  { category: 'Experience', title: 'Experience', kind: 'timeline' },
  { category: 'Education', title: 'Education', kind: 'timeline' },
  { category: 'Certification', title: 'Certifications', kind: 'timeline' },
  { category: 'Volunteering', title: 'Volunteering', kind: 'timeline' },
  { category: 'Award', title: 'Awards', kind: 'timeline' },
  { category: 'Skill', title: 'Skills', kind: 'skills' },
  { category: 'Language', title: 'Languages', kind: 'languages' },
  { category: 'CV document', title: 'Documents', kind: 'documents' },
] as const;
export type CvSection = typeof CV_SECTIONS[number];

const GERMAN_TITLES: Record<string, string> = {
  Experience: 'Berufserfahrung', Projects: 'Projekte', Education: 'Ausbildung', Publications: 'Publikationen', Certifications: 'Zertifikate',
  Volunteering: 'Ehrenamt', Awards: 'Auszeichnungen', Skills: 'Kenntnisse', Languages: 'Sprachen', Documents: 'Dokumente',
};
export const cvTitle = (title: string, language: 'de' | 'en'): string => language === 'de' ? GERMAN_TITLES[title] ?? title : title;

export const CV_STATUSES = ['Current', 'Past', 'Draft', 'Hidden'] as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONATE = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
const PARTIAL_DATE = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/;

/** `2020` → "2020"; `2026-03` or `2026-03-01` → "Mar 2026"; anything else is shown as typed. */
export function formatCvDate(value: string | undefined, language: 'de' | 'en' = 'en'): string {
  const raw = (value ?? '').trim();
  const match = PARTIAL_DATE.exec(raw);
  if (!match) return raw;
  const month = match[2] ? Number(match[2]) : 0;
  return month >= 1 && month <= 12 ? `${(language === 'de' ? MONATE : MONTHS)[month - 1]} ${match[1]}` : match[1];
}

/** "2025 – Feb 2026", "Mar 2026 – present", or just the one date that is known. */
export function formatCvRange(record: LifeRecord, language: 'de' | 'en' = 'en'): string {
  const present = language === 'de' ? 'heute' : 'present';
  const start = formatCvDate(record.values.startedOn, language);
  const end = formatCvDate(record.values.endedOn, language);
  const ongoing = record.status === 'Current' && !end;
  if (start && (end || ongoing)) return `${start} – ${end || present}`;
  return start || end || (ongoing ? present : '');
}

/** Sort key: newest first, ongoing entries above finished ones. */
function sortKey(record: LifeRecord): string {
  const end = record.values.endedOn?.trim() || (record.status === 'Current' ? '9999' : '');
  return `${end.padEnd(10, '0')}|${(record.values.startedOn ?? '').trim().padEnd(10, '0')}`;
}

export function sectionEntries(data: LifeCollectionData, category: string, includeHidden: boolean): LifeRecord[] {
  return data.records
    .filter((record) => record.category === category && (includeHidden || (record.status !== 'Hidden' && record.status !== 'Draft')))
    .sort((a, b) => sortKey(b).localeCompare(sortKey(a)) || a.title.localeCompare(b.title));
}

/** Highlights are one bullet per line; leading "-", "*" or "•" markers are dropped. */
export function highlightLines(value: string | undefined): string[] {
  return (value ?? '').split('\n').map((line) => line.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean);
}

export function blankCvEntry(category: string): LifeRecord {
  return {
    id: newLifeId('record'), title: '', status: category === 'Experience' || category === 'Education' ? 'Past' : 'Current', category,
    recurrence: 'Once', favorite: false, tags: [], values: {}, checklist: [], log: [],
  };
}

export const isUntouched = (record: LifeRecord): boolean => !record.title.trim() && Object.values(record.values).every((value) => !value.trim());
