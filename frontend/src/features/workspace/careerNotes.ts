import { blankCvEntry } from './cvDocument';
import type { LifeCollectionData, LifeRecord } from './lifeStore';

/**
 * Reads the career notes (Markdown with `kind: career.*` between `---`), the same files that the dossier in Noesis is made
 * of, into records. A bullet has its German text first and the English one on the next, indented line.
 *
 * Importing again brings the records of these files up to date. What a person entered by hand stays, and is not doubled.
 */
export interface NoteFile { name: string; text: string; }
export interface ReadNotes { cv: LifeRecord[]; projects: LifeRecord[]; notes: string[]; problems: string[]; }
export interface MergedNotes { data: LifeCollectionData; added: number; updated: number; removed: number; kept: string[]; }

const PREFIX = 'note-';
const slug = (value: string): string => value.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\+/g, 'p').replace(/#/g, 'sharp').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const capital = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

/** Splits at commas that stand in no parentheses. */
export function parts(value: string): string[] {
  const found = [''];
  let depth = 0;
  for (const letter of value) {
    if (letter === '(') depth++;
    if (letter === ')') depth = Math.max(0, depth - 1);
    if (letter === ',' && depth === 0) found.push('');
    else found[found.length - 1] += letter;
  }
  return found.map((part) => part.trim()).filter(Boolean);
}

const PAREN = /^(.*?)\s*\(([^()]*)\)$/;
const RANGE = /^(\d{4}(?:-\d{2})?)\s+bis\s+(\d{4}(?:-\d{2})?|heute)\b/;

interface Bullet { de: string; en: string; }

function bulletsOf(body: string): Bullet[] {
  const found: string[][] = [];
  for (const line of body.split('\n')) {
    if (/^\s*[-*•]\s/.test(line)) found.push([line.replace(/^\s*[-*•]\s+/, '').trim()]);
    else if (line.trim() && found.length > 0) found[found.length - 1].push(line.trim());
  }
  return found.map(([de, ...en]) => ({ de, en: en.join(' ') }));
}

const lines = (bullets: Bullet[]) => ({ de: bullets.map((one) => one.de).join('\n'), en: bullets.map((one) => one.en || one.de).join('\n') });

function record(id: string, category: string, title: string, status: string, values: Record<string, string>): LifeRecord {
  return { ...blankCvEntry(category), id: PREFIX + id, title, status, values: Object.fromEntries(Object.entries(values).filter(([, value]) => value)) };
}

function dated(id: string, category: 'Experience' | 'Education', heading: string, bullets: Bullet[]): LifeRecord | null {
  const all = parts(heading);
  const at = all.findIndex((part) => RANGE.test(part));
  if (at < 2) return null;
  const [, startedOn, end] = RANGE.exec(all[at])!;
  const before = all.slice(0, at - 1);
  let title = before[0];
  let titleEn = before[1] ?? '';
  const pair = PAREN.exec(title);
  if (pair && !titleEn) {
    const [first, second] = parts(pair[2]);
    // "Informatik (Computer Science, B.Sc.)" and "Researcher (selbstständig, self-employed)".
    if (second && category === 'Education') { title = `${pair[1]} (${second})`; titleEn = `${first} (${second})`; }
    else if (second) { title = `${pair[1]} (${first})`; titleEn = `${pair[1]} (${second})`; }
  }
  // What follows the dates limits them, such as a degree that is not awarded yet. It must not get lost.
  const rest = all.slice(at + 1).join(', ');
  const limit = PAREN.exec(rest);
  const said = rest ? [{ de: limit ? limit[1] : rest, en: limit ? capital(limit[2]) : rest }, ...bullets] : bullets;
  const { de, en } = lines(said);
  return record(id, category, title, end === 'heute' ? 'Current' : 'Past', { titleEn, organization: all[at - 1], startedOn, endedOn: end === 'heute' ? '' : end, impact: de, impactEn: en });
}

function project(id: string, heading: string, bullets: Bullet[]): LifeRecord {
  const all = parts(heading);
  const link = all.find((part) => /^(?:https:\/\/)?github\.com\//.test(part));
  const range = all.find((part) => RANGE.test(part));
  const about = all.slice(1).filter((part) => part !== link && part !== range && part !== 'Open Source').join(', ');
  const name = PAREN.exec(all[0]);
  const summary = PAREN.exec(about);
  // A bullet in one language is a list of tools.
  const said = lines(bullets.filter((one) => one.en));
  const url = link ? `https://${link.replace(/^https:\/\//, '')}` : '';
  const [, startedOn = '', end = ''] = RANGE.exec(range ?? '') ?? [];
  return record(id, 'Project', name ? name[1] : all[0], 'Public', {
    titleEn: name && !about ? capital(name[2]) : '', url, repository: url, stack: bullets.filter((one) => !one.en).map((one) => one.de).join(', '),
    summary: summary ? summary[1] : about, summaryEn: summary ? capital(summary[2]) : '', highlight: said.de, highlightEn: said.en,
    startedOn, endedOn: end === 'heute' ? '' : end,
  });
}

function publication(note: string, bullet: Bullet): LifeRecord {
  const cited = /\((\d{4})\)\.\s+(.+?)\.\s+(Preprint[^.]*)\.\s+DOI:\s*(\S+)/.exec(bullet.de);
  if (cited) {
    const [, year, title, where, doi] = cited;
    return record(`${note}-${slug(doi)}`, 'Publication', title, 'Public', { url: `https://doi.org/${doi}`, summary: `${where}, ${year}` });
  }
  const url = /https:\/\/\S+/.exec(bullet.de)?.[0] ?? '';
  const bare = (value: string) => value.replace(/,?\s*https:\/\/\S+/, '').trim();
  return record(`${note}-${slug(url || bullet.de).slice(0, 80)}`, 'Write-up', bare(bullet.de), 'Public', { url, titleEn: bare(bullet.en) });
}

function skills(note: string, bullet: Bullet): LifeRecord[] {
  const split = (line: string): [string, string[]] | null => {
    const at = line.indexOf(':');
    return at > 0 ? [line.slice(0, at).trim(), parts(line.slice(at + 1))] : null;
  };
  const german = split(bullet.de);
  if (!german) return [record(`${note}-${slug(bullet.de)}`, 'Skill', bullet.de, 'Current', { titleEn: bullet.en })];
  const english = split(bullet.en);
  // Only if both lines name the same number of things can they be paired.
  const paired = english && english[1].length === german[1].length ? english : null;
  return german[1].map((skill, n) => record(`${note}-${slug(german[0])}-${slug(skill)}`, 'Skill', skill, 'Current', {
    organization: german[0], organizationEn: english?.[0] ?? '', titleEn: paired && paired[1][n] !== skill ? paired[1][n] : '',
  }));
}

function language(note: string, bullet: Bullet): LifeRecord | null {
  const [german, english] = parts(bullet.de).map((part) => PAREN.exec(part));
  return german ? record(`${note}-${slug(german[1])}`, 'Language', german[1], 'Current', { level: german[2], titleEn: english?.[1] ?? '', levelEn: english?.[2] ?? '' }) : null;
}

export function readCareerNotes(files: readonly NoteFile[]): ReadNotes {
  const found: ReadNotes = { cv: [], projects: [], notes: [], problems: [] };
  for (const file of files) {
    const note = slug(file.name.replace(/\.md$/i, ''));
    const head = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(file.text);
    const kind = head && /^kind:\s*career\.(\w+)\s*$/m.exec(head[1])?.[1];
    const body = (head?.[2] ?? '').replace(/\r/g, '');
    const heading = /^#\s+(.+)$/m.exec(body)?.[1].trim();
    if (!kind || !heading) { found.problems.push(`${file.name} is not a career note.`); continue; }
    const bullets = bulletsOf(body);
    const isLanguages = bullets.length > 0 && bullets.every((one) => language(note, one) && !one.de.includes(':'));
    const before = found.cv.length + found.projects.length;
    if (kind === 'role' || kind === 'education') {
      const made = dated(note, kind === 'role' ? 'Experience' : 'Education', heading, bullets);
      if (made) found.cv.push(made);
    } else if (kind === 'project') found.projects.push(project(note, heading, bullets));
    else if (kind === 'publication') found.projects.push(...bullets.map((one) => publication(note, one)));
    else if (kind === 'skill_evidence') found.cv.push(...bullets.flatMap((one) => isLanguages ? language(note, one) ?? [] : skills(note, one)));
    if (found.cv.length + found.projects.length === before) found.problems.push(`${file.name}: nothing in it could be read.`);
    else found.notes.push(note);
  }
  return found;
}

const plain = (value: string | undefined): string => slug(value ?? '');

/** The record that a person entered for the same thing. */
function byHand(one: LifeRecord, records: readonly LifeRecord[]): boolean {
  const titles = [one.title, one.values.titleEn].map(plain).filter(Boolean);
  const place = plain(one.values.organization).split('-')[0];
  return records.some((other) => !other.id.startsWith(PREFIX) && (one.category === 'Experience' || one.category === 'Education'
    ? other.category === one.category && Boolean(place) && plain(other.values.organization || other.title).split('-')[0] === place
    : (other.category === one.category || (one.category === 'Project' && other.category === 'Repository')) && titles.includes(plain(other.title))));
}

export function mergeNotes(data: LifeCollectionData, found: readonly LifeRecord[], notes: readonly string[]): MergedNotes {
  const kept = found.filter((one) => byHand(one, data.records));
  const fresh = new Map(found.filter((one) => !kept.includes(one)).map((one) => [one.id, one]));
  const ofNotes = (id: string) => notes.some((note) => id === PREFIX + note || id.startsWith(`${PREFIX}${note}-`));
  const known = new Set(data.records.map((one) => one.id));
  const stay = data.records.filter((one) => !one.id.startsWith(PREFIX) || fresh.has(one.id) || !ofNotes(one.id));
  // Hidden, starred and noted by a person: that is no part of the note.
  const records = stay.map((one) => { const next = fresh.get(one.id); return next ? { ...one, title: next.title, category: next.category, values: next.values, status: ['Hidden', 'Draft', 'Archived', 'Featured'].includes(one.status) ? one.status : next.status } : one; });
  const added = [...fresh.values()].filter((one) => !known.has(one.id));
  return { data: { ...data, records: [...records, ...added] }, added: added.length, updated: fresh.size - added.length, removed: data.records.length - stay.length, kept: kept.map((one) => one.title) };
}
