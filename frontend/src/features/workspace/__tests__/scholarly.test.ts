import { describe, expect, it } from 'vitest';
import type { ScholarWork } from '@/platform';
import type { LifeRecord } from '../lifeStore';
import { citationKey, citedKeys, findByDoi, paperIdentifier, prismaCounts, sourceFromWork, toBibtex, toCslJson } from '../scholarly';

const work: ScholarWork = { openalexId: 'W1', doi: '10.1000/heat', title: 'The urban heat island effect', authors: ['Ada Smith', 'Bo Lee'], year: 2020, venue: 'Journal of Heat', type: 'article',
  url: 'https://doi.org/10.1000/heat', openAccessUrl: '', abstract: 'Cities are warmer.', isRetracted: true, citedByCount: 4, referencesCount: 2, isPreprint: false, source: 'OpenAlex' };
const rec = (id: string, status: string, values: Record<string, string>): LifeRecord => ({ id, title: id, status, category: 'x', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values });

describe('scholarly helpers', () => {
  it('recognises identifiers in links', () => {
    expect(paperIdentifier('https://www.nature.com/articles/10.1038/s41586-020-2649-2')).toBe('10.1038/s41586-020-2649-2');
    expect(paperIdentifier('https://arxiv.org/pdf/2101.00001v3')).toBe('10.48550/arxiv.2101.00001');
    expect(paperIdentifier('https://example.org/blog')).toBe('');
  });

  it('makes sources with unique citation keys and integrity', () => {
    expect(citationKey(work, new Set())).toBe('smith2020urban');
    expect(citationKey(work, new Set(['smith2020urban']))).toBe('smith2020urbanb');
    const source = sourceFromWork(work, [], { researchProjectId: 't' });
    expect(source.values).toMatchObject({ doi: '10.1000/heat', year: '2020', container: 'Journal of Heat', integrity: 'Retracted', citationKey: 'smith2020urban', researchProjectId: 't', authors: 'Ada Smith\nBo Lee' });
    expect(source.values.formatted).toBe('Smith, A., & Lee, B. (2020). The urban heat island effect. Journal of Heat. https://doi.org/10.1000/heat');
    expect(findByDoi([source], 'https://doi.org/10.1000/HEAT')).toBe(source);
  });

  it('exports bibliographies and reads citations in drafts', () => {
    const source = { ...sourceFromWork(work, []), category: 'Journal article' };
    expect(toBibtex([source])).toContain('@article{smith2020urban,\n  title = {The urban heat island effect},\n  author = {Ada Smith and Bo Lee}');
    expect(toCslJson([source])[0]).toMatchObject({ id: 'smith2020urban', type: 'article-journal', DOI: '10.1000/heat', author: [{ family: 'Smith', given: 'Ada' }, { family: 'Lee', given: 'Bo' }] });
    expect(citedKeys('As shown [@smith2020urban; @lee2019, p. 4] and @jones2021. Email me@example.org.')).toEqual(['smith2020urban', 'lee2019', 'jones2021']);
  });

  it('counts the PRISMA flow per topic', () => {
    const prisma = prismaCounts('t', [rec('q1', '', { topicId: 't', count: '120' }), rec('q2', '', { topicId: 't', count: '30' }), rec('q3', '', { topicId: 'u', count: '9' })],
      [rec('a', 'Included', { topicId: 't' }), rec('b', 'Excluded', { topicId: 't', reason: 'Off topic' }), rec('c', 'Excluded', { topicId: 't', reason: 'Off topic' }), rec('d', 'Maybe', { topicId: 't' }), rec('e', 'Included', { topicId: 'u' })]);
    expect(prisma).toEqual({ identified: 150, searches: 2, screened: 4, included: 1, excluded: 2, maybe: 1, reasons: [['Off topic', 2]] });
  });
});

describe('response letter', () => {
  it('groups comments by reviewer with responses', async () => {
    const { responseLetter } = await import('../scholarly');
    const comment = (title: string, reviewer: string, response: string, status = 'Addressed'): LifeRecord => ({ ...rec(title, status, { response, section: 'Methods' }), title, category: reviewer });
    const letter = responseLetter('Heat paper', '1', [comment('Sample is small.', 'Reviewer 1', 'We added 40 sites.'), comment('Define UHI.', 'Reviewer 2', '')]);
    expect(letter).toContain('## Reviewer 1\n\n**Comment 1 (Methods).** Sample is small.\n\n**Response.** We added 40 sites.');
    expect(letter).toContain('## Reviewer 2\n\n**Comment 1 (Methods).** Define UHI.\n\n**Response.** _To be written._');
  });
});
