import { describe, expect, it } from 'vitest';
import { groupStories, type Signal } from '../model';
import { collapseStories, cosine, fingerprint, hamming, nearCopy, sameStory, tfidf } from '../dedupe';

let next = 0;
const signal = (origin: string, title: string, body: string, date: string, url = `https://${origin.replace(/\W+/g, '').toLowerCase()}.example/${(next += 1)}`): Signal =>
  ({ id: `feed:${next}`, source: 'Feeds', origin, title, body, url, date, route: 'feeds-reading-inbox' });

const stat = signal('STAT News — Biotech', 'Vertex’s VX-880 islet cell therapy frees 10 of 12 type 1 diabetes patients from insulin in phase 3 trial',
  'Vertex Pharmaceuticals said Monday that its stem cell-derived islet therapy VX-880 allowed 10 of 12 patients with type 1 diabetes to stop insulin injections one year after a single infusion, in results from a phase 3 trial presented at a diabetes meeting.', '2026-11-22T09:00:00Z');
const nature = signal('Nature Biotechnology', 'Stem cell–derived islets reverse type 1 diabetes in phase 3 VX-880 trial',
  'A phase 3 trial of Vertex’s VX-880, stem cell–derived islet cells infused into the liver, found that 10 of 12 people with type 1 diabetes became insulin independent within a year, raising questions about immunosuppression.', '2026-11-22T16:30:00Z');
const transmitter = signal('The Transmitter', 'Lab-grown islet cells let people with type 1 diabetes stop insulin, VX-880 trial finds',
  'Vertex’s VX-880 therapy, which uses islet cells grown from stem cells, let 10 of 12 trial participants with type 1 diabetes stop insulin; researchers say the phase 3 results could reshape cell therapy.', '2026-11-23T07:15:00Z');
const other = signal('STAT News — Biotech', 'Moderna cuts 500 jobs as mRNA flu vaccine sales disappoint',
  'Moderna will cut about 500 jobs and close a manufacturing site after weaker than expected sales of its mRNA flu vaccine, the company said Monday.', '2026-11-22T11:00:00Z');
const otherTrial = signal('Nature Biotechnology', 'CRISPR therapy for sickle cell disease shows durable response in phase 3 trial',
  'Patients with sickle cell disease treated with a CRISPR-edited cell therapy remained free of pain crises two years after treatment in a phase 3 trial, researchers reported.', '2026-11-22T12:00:00Z');

describe('cross-feed deduplication', () => {
  it('scores the same event across outlets above the threshold and different stories below it', () => {
    const items = [stat, nature, transmitter, other, otherTrial];
    const vectors = tfidf(items.map((item) => ({ title: item.title, lead: item.body })));
    const prints = items.map((item) => fingerprint(item.title, item.body));
    const pair = (a: number, b: number) => sameStory({ print: prints[a], vector: vectors[a] }, { print: prints[b], vector: vectors[b] });
    expect(pair(0, 1)).toBe(true);
    expect(pair(0, 2)).toBe(true);
    expect(pair(1, 2)).toBe(true);
    expect(pair(0, 3)).toBe(false);
    expect(pair(1, 4)).toBe(false);
    expect(cosine(vectors[0], vectors[0])).toBeCloseTo(1);
    expect(hamming(prints[0], prints[0])).toBe(0);
  });

  it('treats near-identical copies as the same and dated round-ups as different', () => {
    expect(nearCopy(fingerprint('PostgreSQL 19 released', 'The PostgreSQL project released version 19.'), fingerprint('PostgreSQL 19 Released', 'Version 19 of PostgreSQL was released today.'))).toBe(true);
    const roundups = [signal('City Observatory', 'The Week Observed: November 13, 2026', 'What we are reading this week about cities.', '2026-11-13T10:00:00Z'),
      signal('Bandcamp Daily', 'Essential Releases, November 13, 2026', 'The best albums out this week.', '2026-11-13T12:00:00Z')];
    expect(collapseStories(groupStories(roundups))).toHaveLength(2);
  });

  it('collapses three outlets covering one trial into a primary card with +2 sources', () => {
    const stories = collapseStories(groupStories([stat, nature, transmitter, other, otherTrial]));
    expect(stories).toHaveLength(3);
    const trial = stories.find((story) => story.signals.some((item) => item.id === stat.id))!;
    expect(trial.signals[0].id).toBe(stat.id);
    expect(trial.extraSources).toEqual(['Nature Biotechnology', 'The Transmitter']);
    expect(trial.coverage.map((item) => item.id)).toEqual([nature.id, transmitter.id]);
    const plain = groupStories([stat]).find((story) => story.signals[0].id === stat.id)!;
    expect(trial.key).toBe(plain.key);
    expect(trial.revision).toBe(plain.revision);
  });

  it('keeps items of one source apart and respects the 48-hour window', () => {
    const repost = signal('The Transmitter', transmitter.title, transmitter.body, '2026-11-23T08:00:00Z');
    expect(collapseStories(groupStories([transmitter, repost]))).toHaveLength(2);
    const late = signal('Nature Biotechnology', nature.title, nature.body, '2026-11-25T10:00:00Z');
    expect(collapseStories(groupStories([stat, late]))).toHaveLength(2);
  });
});
