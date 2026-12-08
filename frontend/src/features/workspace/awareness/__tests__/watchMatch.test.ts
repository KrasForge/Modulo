import { describe, expect, it } from 'vitest';
import { excerpt, highlight, termRanges } from '../watchMatch';
import { addSeen, topicActivity } from '../watchActivity';
import { collectSignals, groupStories, matches, type Signal, type Watchlist } from '../model';
import type { LifeRecord } from '../../lifeStore';

const found = (term: string, text: string) => termRanges(term, text).length > 0;
const signal = (id: string, title: string, over: Partial<Signal> = {}): Signal => ({ id, title, body: '', url: `https://example.org/${id}`, date: '2026-12-06T10:00:00', route: 'feeds-reading-inbox', source: 'Feeds', ...over });
const watch: Watchlist = { id: 'w', name: 'Stack', terms: ['PostgreSQL', 'Keycloak'], exclude: ['webinar'], areaId: '', enabled: true };

describe('watchlist keywords', () => {
  // The same cases run against the server's WatchTerms.java.
  it.each([
    ['Vite', 'An invite to the event', false], ['Vite', 'Vite 9 is out', true], ['CVE', 'See CVE-2026-1234', true], ['FPGA', 'Cheap FPGAs', true],
    ['React', 'Traders continued to react to warnings', false], ['React', 'Why React’s compiler matters', true], ['react', 'REACT and React', true],
    ['SPICE', 'A spice blend, Spice Girls', false], ['SPICE', 'SPICE models', true], ['Node.js', 'Nodexjs', false], ['Node.js', 'Node.js 26', true],
    ['security advisory', 'New Security\nAdvisory published', true], ['Gewerbe', 'Die Gewerbesteuer steigt', false], ['Gewerbe*', 'Die Gewerbesteuer steigt', true],
    ['§ 147 AO', 'nach § 147 AO aufbewahren', true], ['*', 'anything', false],
  ])('%s in "%s": %s', (term, text, expected) => expect(found(term, text)).toBe(expected));

  it('searches the visible text, not markup or the address', () => {
    expect(matches(watch, signal('a', 'News', { url: 'https://example.org/PostgreSQL' }))).toBe(false);
    expect(matches(watch, signal('b', 'News', { body: '<a title="PostgreSQL">link</a>' }))).toBe(false);
    expect(matches(watch, signal('c', 'PostgreSQL webinar'))).toBe(false);
  });
  it('marks overlapping keywords once and cuts the excerpt around the keyword', () => {
    expect(highlight('A Spring Boot fix', ['Spring Boot', 'Boot'])).toEqual([{ text: 'A ', hit: false }, { text: 'Spring Boot', hit: true }, { text: ' fix', hit: false }]);
    const text = excerpt(`${'filler '.repeat(80)}Keycloak ${'more '.repeat(80)}`, ['Keycloak']);
    expect(text).toContain('Keycloak'); expect(text.length).toBeLessThan(230);
  });
});

describe('topic activity', () => {
  const now = new Date('2026-12-07T12:00:00').getTime();
  it('counts mentions by keyword and day, and what is new', () => {
    const stories = groupStories([signal('a', 'PostgreSQL 19'), signal('b', 'Keycloak and PostgreSQL', { date: '2026-12-07T08:00:00' }), signal('c', 'Other')]);
    const topic = topicActivity(watch, stories, new Set(['https://example.org/b']), now);
    expect(topic.termHits).toEqual({ PostgreSQL: 2, Keycloak: 1 });
    expect(topic.days.slice(-2)).toEqual([1, 1]);
    expect(topic.fresh).toBe(1);
    expect(topic.mentions[0].story.key).toBe('https://example.org/a');
    expect(topicActivity({ ...watch, enabled: false }, stories, new Set(), now).fresh).toBe(0);
  });
  it('forgets seen marks of stories that are gone, but not while the intake is still loading', () => {
    const stories = groupStories([signal('a', 'PostgreSQL 19')]);
    expect(addSeen(['https://example.org/a', 'gone'], ['new'], stories)).toEqual(['https://example.org/a', 'new']);
    expect(addSeen(['gone'], ['new'], [])).toEqual(['gone', 'new']);
  });
  it('keeps archived and saved items in the history only', () => {
    const feed = (id: string, status: string) => ({ id, title: id, status, values: {} }) as unknown as LifeRecord;
    const feeds = [feed('a', 'Unread'), feed('b', 'Archived'), feed('c', 'Saved')];
    expect(collectSignals(feeds, [], []).map((item) => item.id)).toEqual(['feed:a']);
    expect(collectSignals(feeds, [], [], true).map((item) => item.filed)).toEqual([undefined, 'Archived', 'Saved']);
  });
});
