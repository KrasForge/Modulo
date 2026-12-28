import { randomId } from '../../lib/randomId';
import type { LifeCollectionData, LifeRecord } from './lifeStore';

/**
 * Several CVs from one set of records (Career → CV and Career → Records). A CV has a language, a focus, and its own
 * choice of records. The records themselves are stored once, so a correction reaches every CV.
 */
export const CV_VARIANTS_SCHEMA = 'modulo.workspace.career-cv-variants';
export const MAIN_CV = 'main';
export const CV_LANGUAGES = { de: 'Deutsch', en: 'English' } as const;
export type CvLanguage = keyof typeof CV_LANGUAGES;

export interface CvVariant {
  id: string;
  name: string;
  language: CvLanguage;
  /** What the CV is for. Also told to the agent that writes an application. */
  focus: string;
  /** Replace those of the header if they are filled in. */
  headline: string;
  summary: string;
  /** Records on this CV. `null`: every CV entry and no project, as before there were several CVs. */
  entries: string[] | null;
  /** Bullets shown for each project; 0 shows all. */
  projectBullets: number;
}
export interface CvVariants { version: 1; variants: CvVariant[]; }

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const mainCv = (): CvVariant => ({ id: MAIN_CV, name: 'Main CV', language: 'en', focus: '', headline: '', summary: '', entries: null, projectBullets: 3 });
export const emptyCvVariants = (): CvVariants => ({ version: 1, variants: [mainCv()] });

export function parseCvVariants(value: unknown): CvVariants {
  const raw = typeof value === 'object' && value !== null ? (value as { variants?: unknown }).variants : undefined;
  const seen = new Set<string>();
  const variants = (Array.isArray(raw) ? raw : []).flatMap((item: unknown): CvVariant[] => {
    const one = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const id = text(one.id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    const bullets = Number(one.projectBullets);
    return [{
      id, name: text(one.name).trim() || 'Untitled CV', language: one.language === 'de' ? 'de' : 'en', focus: text(one.focus),
      headline: text(one.headline), summary: text(one.summary),
      entries: Array.isArray(one.entries) ? [...new Set(one.entries.filter((entry): entry is string => typeof entry === 'string'))] : null,
      projectBullets: Number.isInteger(bullets) && bullets >= 0 && bullets <= 20 ? bullets : 3,
    }];
  });
  return { version: 1, variants: seen.has(MAIN_CV) ? variants : [mainCv(), ...variants] };
}

export const cvVariant = (data: CvVariants, id: string | undefined): CvVariant => data.variants.find((one) => one.id === id) ?? data.variants[0];

/** The records of a CV, for a choice that was never made: all entries of the CV collection. */
export const chosenEntries = (variant: CvVariant, cv: LifeCollectionData): string[] => variant.entries ?? cv.records.map((record) => record.id);

export const updateCv = (id: string, change: Partial<Omit<CvVariant, 'id'>>) => (data: CvVariants): CvVariants =>
  ({ ...data, variants: data.variants.map((one) => one.id === id ? { ...one, ...change } : one) });

export const chooseEntries = (id: string, cv: LifeCollectionData, records: readonly string[], on: boolean) => (data: CvVariants): CvVariants => {
  const now = chosenEntries(cvVariant(data, id), cv).filter((entry) => !records.includes(entry));
  return updateCv(id, { entries: on ? [...now, ...records] : now })(data);
};

/** A new CV begins as a copy of another one. */
export function copyCv(source: CvVariant, cv: LifeCollectionData, name: string): CvVariant {
  return { ...source, id: `cv-${randomId()}`, name, entries: chosenEntries(source, cv) };
}

export const removeCv = (id: string) => (data: CvVariants): CvVariants =>
  id === MAIN_CV ? data : { ...data, variants: data.variants.filter((one) => one.id !== id) };

/** What a record says in one language. The other language stands in for a text that is missing. */
export function inLanguage(record: LifeRecord, language: CvLanguage): LifeRecord {
  if (language === 'de') return record;
  const values = { ...record.values };
  for (const key of ['impact', 'level', 'highlight', 'summary', 'organization']) if (values[`${key}En`]) values[key] = values[`${key}En`];
  return { ...record, title: values.titleEn || record.title, values };
}

/** What the agent is told about the CV that its owner chose for an application. No contact data and no private text. */
export function cvGuidance(variant: CvVariant, cv: LifeCollectionData, projects: LifeCollectionData): { language: CvLanguage; focus: string; entries: string[] } {
  const ids = new Set(chosenEntries(variant, cv));
  const shown = [...cv.records, ...projects.records].filter((record) => ids.has(record.id) && !['Hidden', 'Draft', 'Archived'].includes(record.status) && record.category !== 'CV document');
  const names = shown.map((record) => record.values.organization && record.category !== 'Skill' ? `${record.title}, ${record.values.organization}` : record.title);
  return { language: variant.language, focus: variant.focus.trim().slice(0, 500), entries: [...new Set(names.map((name) => name.trim().slice(0, 200)).filter(Boolean))].slice(0, 200) };
}
