import { describe, expect, it } from 'vitest';
import { moveUnit, newTrack, newUnit, nextUp, syllabusMarkdown, trackProgress, unitFlashcards, unitsOf } from '../personalCurriculum';

describe('personal curriculum', () => {
  const track = { ...newTrack('Bayesian statistics', 'Fit and check hierarchical models'), date: '2026-01-01' };
  const a = { ...newUnit(track.id, 'Probability refresher', 1, { hours: '4' }), status: 'Done' };
  const b = { ...newUnit(track.id, 'Priors', 2, { hours: '6', questions: 'What is a conjugate prior?\n- Why use weakly informative priors?', outcome: 'choose a prior' }), status: 'In progress' };
  const c = newUnit(track.id, 'MCMC', 3, { hours: '10' });
  const skipped = { ...newUnit(track.id, 'History', 4), status: 'Skipped' };
  const records = [track, c, a, skipped, b];

  it('orders units and measures progress without skipped ones', () => {
    expect(unitsOf(records, track.id).map((unit) => unit.title)).toEqual(['Probability refresher', 'Priors', 'MCMC', 'History']);
    const progress = trackProgress(track, records, '2026-11-23');
    expect(progress).toMatchObject({ total: 3, done: 1, skipped: 1, hours: 20, hoursDone: 4, overdue: true });
    expect(progress.next?.title).toBe('Priors');
    expect(nextUp(records)[0].unit.title).toBe('Priors');
  });

  it('moves a unit and renumbers the track', () => {
    const moved = moveUnit(records, c.id, -1);
    expect(unitsOf(moved, track.id).map((unit) => unit.title)).toEqual(['Probability refresher', 'MCMC', 'Priors', 'History']);
    expect(moveUnit(records, a.id, -1)).toBe(records);
  });

  it('turns key questions into flashcards once', () => {
    const cards = unitFlashcards(track, b, []);
    expect(cards.map((card) => card.values.front)).toEqual(['What is a conjugate prior?', 'Why use weakly informative priors?']);
    expect(cards[0].values).toMatchObject({ deck: 'Bayesian statistics', source: `curriculum:${b.id}` });
    expect(unitFlashcards(track, b, cards)).toEqual([]);
  });

  it('writes a syllabus', () => {
    const text = syllabusMarkdown(track, records);
    expect(text).toContain('# Bayesian statistics');
    expect(text).toContain('1 of 3 units done · 4 of 20 hours');
    expect(text).toContain('## 2. Priors');
    expect(text).toContain('- What is a conjugate prior?');
  });
});
