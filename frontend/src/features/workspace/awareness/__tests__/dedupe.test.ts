import { describe, expect, it } from 'vitest';
import { groupStories, type Signal } from '../model';
import { capitalised, collapseStories, cosine, decodeEntities, fingerprint, hamming, nearCopy, sameStory, tfidf } from '../dedupe';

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

  it('decodes entities and finds language-independent names', () => {
    expect(decodeEntities('R&#252;stungsfirma &amp; Berlin&#8217;s venue &#x2014; ok')).toBe('Rüstungsfirma & Berlin’s venue — ok');
    expect([...capitalised('Das Kraftwerk in Berlin-Mitte zeigte COP 31 und VX-880.')]).toEqual(expect.arrayContaining(['kraftwerk', 'berlin-mitte', 'berlin', 'mitte', 'cop', 'cop31', 'vx-880']));
    expect(capitalised('The court ruled.').has('the')).toBe(false);
  });

  it('joins the same story across languages with embeddings and shared names, but not same-topic stories', () => {
    const quietus = signal('The Quietus', 'Kraftwerk Berlin Issues Apology After Hosting Military AI Event',
      'The Berlin venue\'s head of sales has described it as "a serious error of judgement" Kraftwerk Berlin, the venue that hosts Berlin Atonal, rented its space to the defence firm Helsing.', '2026-11-19T12:38:00Z');
    const rbb = signal('rbb24 — Kultur (DE)', 'Veranstaltung von R&#252;stungsfirma Helsing: Kraftwerk Berlin sieht &quot;Fehler&quot;',
      'Das Kraftwerk in Berlin-Mitte ist bekannt als Ort für Partys. Im November wurden die Räumlichkeiten an die Rüstungsfirma Helsing vermietet.', '2026-11-20T13:05:00Z');
    const battery = signal('Canary Media', 'It’s another banner year for batteries in the US', 'Utilities installed record amounts of storage this year, led by Texas and California.', '2026-11-20T10:00:00Z');
    const battery2 = signal('Technology Review', 'What a billion-dollar deal says about the US battery market', 'A billion-dollar acquisition shows investors still believe in grid storage, despite tariffs.', '2026-11-20T15:00:00Z');
    const stories = groupStories([quietus, rbb, battery, battery2]);
    const lexical = collapseStories(stories);
    expect(lexical).toHaveLength(4);
    // Unit vectors with chosen dot products: Kraftwerk pair 0.47 (cross-lingual), batteries 0.72 (same topic).
    const unit = (values: number[]) => new Float32Array(values);
    const byTitle = new Map<string, Float32Array>([[quietus.title, unit([1, 0, 0, 0])], [rbb.title, unit([0.47, 0, Math.sqrt(1 - 0.47 ** 2), 0])],
      [battery.title, unit([0, 1, 0, 0])], [battery2.title, unit([0, 0.72, 0, Math.sqrt(1 - 0.72 ** 2)])]]);
    const embeddings = new Map(stories.map((story) => [story.key, byTitle.get(story.title)!]));
    const semantic = collapseStories(stories, embeddings);
    expect(semantic).toHaveLength(3);
    const kraftwerk = semantic.find((story) => story.signals.some((item) => item.id === quietus.id))!;
    expect(kraftwerk.extraSources).toEqual(['rbb24 — Kultur (DE)']);
  });
});
