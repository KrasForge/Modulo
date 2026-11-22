// Academic helpers: recognise paper identifiers, turn a scholarly work into a Source, generate citation
// keys, export bibliographies (BibTeX, CSL JSON), read the citations in a draft, and count PRISMA flow.
import type { ScholarWork } from '@/platform';
import { newLifeId, type LifeRecord } from './lifeStore';

// ── Identifiers ────────────────────────────────────────────────────────────
const DOI = /(10\.\d{4,9}\/[^\s?#"<>]+)/i;
const ARXIV = /(?:arxiv\.org\/(?:abs|pdf)\/|arxiv:)(\d{4}\.\d{4,5})(?:v\d+)?/i;

/** A DOI (arXiv IDs as their DataCite DOI) in a URL or text, or '' when there is none. */
export function paperIdentifier(text: string | undefined): string {
  if (!text) return '';
  let decoded = text;
  try { decoded = decodeURIComponent(text); } catch { /* keep raw */ }
  const arxiv = decoded.match(ARXIV);
  if (arxiv) return `10.48550/arxiv.${arxiv[1]}`;
  const doi = decoded.match(DOI);
  return doi ? normalizeDoi(doi[1]) : '';
}
export const normalizeDoi = (doi: string) => doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '').replace(/[.,;)\]]+$/, '').replace(/\/(full|abstract|pdf|epdf|html)$/, '');

// ── Sources ────────────────────────────────────────────────────────────────
const CATEGORY: Record<string, string> = { article: 'Journal article', review: 'Journal article', 'journal-article': 'Journal article', preprint: 'Journal article', 'posted-content': 'Journal article',
  book: 'Book', monograph: 'Book', 'book-chapter': 'Chapter', dissertation: 'Thesis', dataset: 'Dataset', report: 'Report', 'proceedings-article': 'Journal article' };

const asciiWord = (text: string) => text.normalize('NFKD').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/[̀-ͯ]/g, '').split(/[\s-]+/).find((word) => word.length > 3 && !/^(the|and|with|from|that|this|into|über|uber)$/i.test(word)) ?? 'work';

/** `smith2020heat`, made unique against keys already in Sources. */
export function citationKey(work: Pick<ScholarWork, 'authors' | 'year' | 'title'>, taken: Set<string>): string {
  const family = (work.authors[0] ?? 'anon').split(/\s+/).pop() ?? 'anon';
  const base = `${family.normalize('NFKD').replace(/[^\p{L}]/gu, '').replace(/[̀-ͯ]/g, '').toLowerCase() || 'anon'}${work.year ?? 'nd'}${asciiWord(work.title).toLowerCase()}`.slice(0, 40);
  let key = base; let suffix = 0;
  while (taken.has(key.toLowerCase())) key = `${base}${String.fromCharCode(98 + suffix++)}`;
  return key;
}

export const formatApa = (work: Pick<ScholarWork, 'authors' | 'year' | 'title' | 'venue' | 'doi' | 'url'>) => {
  const names = work.authors.slice(0, 20).map((name) => { const parts = name.split(/\s+/); const family = parts.pop() ?? name; return `${family}, ${parts.map((part) => `${part[0]}.`).join(' ')}`.trim().replace(/,\s*$/, ''); });
  const authors = names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}` : names[0] ?? '';
  return `${authors ? `${authors} ` : ''}(${work.year ?? 'n.d.'}). ${work.title}.${work.venue ? ` ${work.venue}.` : ''}${work.doi ? ` https://doi.org/${work.doi}` : work.url ? ` ${work.url}` : ''}`;
};

export function findByDoi(sources: LifeRecord[], doi: string): LifeRecord | undefined {
  const wanted = normalizeDoi(doi);
  return wanted ? sources.find((source) => normalizeDoi(source.values.doi ?? '') === wanted || paperIdentifier(source.values.url) === wanted) : undefined;
}

/** A Sources record from a resolved work (status Inbox, linked to a research topic when given). */
export function sourceFromWork(work: ScholarWork, sources: LifeRecord[], extra: Record<string, string> = {}): LifeRecord {
  const taken = new Set(sources.map((source) => (source.values.citationKey ?? '').toLowerCase()).filter(Boolean));
  return {
    id: newLifeId('record'), title: work.title.slice(0, 1000) || work.doi, status: 'Inbox', category: CATEGORY[work.type] ?? 'Journal article',
    recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
    values: {
      authors: work.authors.join('\n'), year: work.year ? String(work.year) : '', container: work.venue, doi: work.doi, url: work.url,
      citationKey: citationKey(work, taken), style: 'APA', formatted: formatApa(work), abstract: work.abstract.slice(0, 3000),
      openalexId: work.openalexId, openAccessUrl: work.openAccessUrl, integrity: work.isRetracted ? 'Retracted' : 'None',
      ...(work.publishedDoi ? { publishedDoi: work.publishedDoi } : {}), ...(work.isPreprint ? { preprint: 'Yes' } : {}), ...extra,
    },
  };
}

// ── Bibliographies ─────────────────────────────────────────────────────────
const bibEscape = (value: string) => value.replace(/[{}]/g, '').replace(/([&%$#_])/g, '\\$1');
const BIB_TYPE: Record<string, string> = { 'Journal article': 'article', Book: 'book', Chapter: 'incollection', Thesis: 'phdthesis', Report: 'techreport', Dataset: 'misc', Web: 'online' };

export function toBibtex(sources: LifeRecord[]): string {
  return sources.map((source) => {
    const fields: [string, string | undefined][] = [
      ['title', source.title], ['author', (source.values.authors ?? '').split('\n').map((name) => name.trim()).filter(Boolean).join(' and ')],
      ['year', source.values.year], [source.category === 'Journal article' ? 'journal' : 'publisher', source.values.container],
      ['doi', source.values.doi], ['url', source.values.url], ['isbn', source.values.isbn],
    ];
    const body = fields.filter(([, value]) => value?.trim()).map(([key, value]) => `  ${key} = {${key === 'url' || key === 'doi' ? value!.trim() : bibEscape(value!.trim())}}`).join(',\n');
    return `@${BIB_TYPE[source.category] ?? 'misc'}{${source.values.citationKey || source.id},\n${body}\n}`;
  }).join('\n\n');
}

const CSL_TYPE: Record<string, string> = { 'Journal article': 'article-journal', Book: 'book', Chapter: 'chapter', Thesis: 'thesis', Report: 'report', Dataset: 'dataset', Web: 'webpage' };
export function toCslJson(sources: LifeRecord[]): object[] {
  return sources.map((source) => {
    if (source.values.cslJson) { try { return { ...JSON.parse(source.values.cslJson), id: source.values.citationKey || source.id }; } catch { /* rebuild */ } }
    return {
      id: source.values.citationKey || source.id, type: CSL_TYPE[source.category] ?? 'document', title: source.title,
      author: (source.values.authors ?? '').split('\n').map((name) => name.trim()).filter(Boolean).map((name) => { const parts = name.split(/\s+/); return { family: parts.pop(), given: parts.join(' ') }; }),
      ...(source.values.year ? { issued: { 'date-parts': [[Number(source.values.year)]] } } : {}),
      ...(source.values.container ? { 'container-title': source.values.container } : {}),
      ...(source.values.doi ? { DOI: source.values.doi } : {}), ...(source.values.url ? { URL: source.values.url } : {}),
    };
  });
}

/** Citation keys used in a draft: Pandoc `[@key]`, `@key` and `[@a; @b]` forms. */
export function citedKeys(markdown: string): string[] {
  const keys = new Set<string>();
  for (const match of markdown.matchAll(/(?:^|[\s[;(])@([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]*[\p{L}\p{N}_])/gu)) keys.add(match[1]);
  return [...keys];
}

// ── Screening (PRISMA) ─────────────────────────────────────────────────────
export const EXCLUSION_REASONS = ['Off topic', 'Wrong population or setting', 'Wrong study design', 'Not peer reviewed', 'Duplicate', 'No full text', 'Language', 'Other'] as const;
export interface Prisma { identified: number; searches: number; screened: number; included: number; excluded: number; maybe: number; reasons: [string, number][] }
export function prismaCounts(topicId: string, searches: LifeRecord[], screening: LifeRecord[]): Prisma {
  const mineSearches = searches.filter((search) => search.values.topicId === topicId);
  const mine = screening.filter((item) => item.values.topicId === topicId);
  const reasons = new Map<string, number>();
  for (const item of mine.filter((entry) => entry.status === 'Excluded')) reasons.set(item.values.reason || 'Other', (reasons.get(item.values.reason || 'Other') ?? 0) + 1);
  return {
    identified: mineSearches.reduce((sum, search) => sum + (Number(search.values.count) || 0), 0), searches: mineSearches.length,
    screened: mine.length, included: mine.filter((item) => item.status === 'Included').length, excluded: mine.filter((item) => item.status === 'Excluded').length,
    maybe: mine.filter((item) => item.status === 'Maybe').length, reasons: [...reasons].sort((a, b) => b[1] - a[1]),
  };
}

export function prismaMarkdown(topic: string, prisma: Prisma, searches: LifeRecord[]): string {
  return [`# Literature search: ${topic}`, '', '## Searches', '', ...searches.map((search) => `- ${search.values.ranAt?.slice(0, 10) ?? ''} · OpenAlex · “${search.title}”${search.values.from || search.values.to ? ` · ${search.values.from || '…'}–${search.values.to || '…'}` : ''}${search.values.type ? ` · ${search.values.type}` : ''} · ${search.values.count} records`), '',
    '## Flow', '', `- Records identified: ${prisma.identified} (${prisma.searches} searches)`, `- Records screened: ${prisma.screened}`, `- Excluded: ${prisma.excluded}`,
    ...prisma.reasons.map(([reason, count]) => `  - ${reason}: ${count}`), `- Undecided: ${prisma.maybe}`, `- Included: ${prisma.included}`, '',
    '_Screened records are those you decided on; records identified but never opened are not counted as screened._'].join('\n');
}

// ── Integrity ──────────────────────────────────────────────────────────────
/** The Sources "integrity notice" value for a check result. */
export function integrityOf(result: { retracted?: boolean; notices?: { type: string }[] }): string {
  const notices = result.notices ?? [];
  if (result.retracted) return 'Retracted';
  if (notices.some((notice) => /concern/i.test(notice.type))) return 'Expression of concern';
  if (notices.some((notice) => /withdraw/i.test(notice.type))) return 'Withdrawn';
  return notices.length ? 'Correction' : 'None';
}
/** Sources with a DOI whose integrity was never checked or not for 30 days. */
export function integrityDue(sources: LifeRecord[], now = Date.now()): LifeRecord[] {
  return sources.filter((source) => normalizeDoi(source.values.doi ?? '') && (!source.values.integrityCheckedAt || now - Date.parse(source.values.integrityCheckedAt) > 30 * 86_400_000));
}

// ── Review rounds ──────────────────────────────────────────────────────────
/** A response letter: each reviewer's comments with your responses, as Markdown. */
export function responseLetter(manuscript: string, round: string, comments: LifeRecord[]): string {
  const byReviewer = new Map<string, LifeRecord[]>();
  for (const comment of comments) byReviewer.set(comment.category, [...(byReviewer.get(comment.category) ?? []), comment]);
  const lines = [`# Response to reviewers: ${manuscript}`, '', `Round ${round}. We thank the reviewers for their comments. Our responses follow each comment.`, ''];
  for (const [reviewer, items] of byReviewer) {
    lines.push(`## ${reviewer}`, '');
    items.forEach((item, index) => lines.push(`**Comment ${index + 1}${item.values.section ? ` (${item.values.section})` : ''}.** ${item.title}`, '',
      `**Response.** ${item.values.response?.trim() || '_To be written._'}${item.status === 'Won’t change' ? ' We have kept the text as is for the reason above.' : ''}`, ''));
  }
  return lines.join('\n');
}

