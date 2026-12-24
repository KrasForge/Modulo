import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { promoteAnnotationToFlashcard } from '../../foundationActions';
import { flashcardFromNote } from '../../learningTools';
import type { LifeRecord } from '../../lifeStore';
import { Markdown } from '../../Markdown';
import { claimFlashcards, dueCards } from '../../researchInsights';
import { drillCards, drillSource, rebind } from '../drillSources';
import { locate, passageAt, readRange } from '../passage';

const record = (id: string, values: Record<string, string>, more: Partial<LifeRecord> = {}): LifeRecord =>
  ({ id, title: id, status: 'New', category: 'Concept', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values, ...more });
const note = (content: string) => ({ id: 7, title: 'Memory', content, tags: [] });

describe('a passage', () => {
  const text = 'One. Retrieval helps. Two. Retrieval helps. Three.';
  const second = passageAt(text, 27, 43);

  it('is found where it was, although the same words stand elsewhere', () => {
    expect(second.quote).toBe('Retrieval helps.');
    expect(locate(text, second)).toEqual({ state: 'same', range: { start: 27, end: 43 } });
    expect(locate(`A new line.\n${text}`, second)).toEqual({ state: 'same', range: { start: 39, end: 55 } });
  });
  it('is changed when the text is another one, and what stands there now is given', () => {
    const now = text.replace('Two. Retrieval helps.', 'Two. Testing helps.').replace('One. Retrieval helps.', 'One.');
    const found = locate(now, passageAt('One. Two. Retrieval helps. Three.', 10, 26));
    expect(found.state).toBe('changed');
    expect(now.slice(found.range!.start, found.range!.end)).toBe('Testing helps.');
    expect(locate('Something else entirely.', second)).toEqual({ state: 'changed', range: null });
    expect(locate('', second)).toEqual({ state: 'changed', range: null });
  });
  it('reads only a range from an address', () => {
    expect(readRange('3-9')).toEqual({ start: 3, end: 9 });
    for (const wrong of [null, '', '9-3', '3', '3-3', 'a-b', '-1-4']) expect(readRange(wrong)).toBeNull();
  });
});

describe('the source of a card', () => {
  const card = flashcardFromNote(note('Before. Retrieval strengthens memory. After.'), 'What does it do?', 'Retrieval strengthens memory.', 'Notes');

  it('opens the exact passage and is marked when that says something else', () => {
    expect(drillSource(card, [note('Before. Retrieval strengthens memory. After.')], {})).toEqual({ label: 'Memory', path: '/app/notes?note=7&passage=8-37', state: 'same' });
    const changed = drillSource(card, [note('Before. Retrieval may help. After.')], {})!;
    expect(changed).toMatchObject({ state: 'changed', now: 'Retrieval may help.', path: '/app/notes?note=7&passage=8-27' });
    const updated = rebind(card, changed);
    expect(updated.values.back).toBe('Retrieval may help.');
    expect(drillSource(updated, [note('Before. Retrieval may help. After.')], {})!.state).toBe('same');
    expect(drillSource(card, [{ ...note('x'), id: 8 }], {})).toMatchObject({ state: 'gone', path: null });
    expect(drillSource(card, [], {})).toMatchObject({ state: 'unknown' });
  });
  it('keeps an answer that somebody wrote in their own words', () => {
    const own = { ...card, values: { ...card.values, back: 'It gets stronger.' } };
    expect(rebind(own, drillSource(own, [note('Before. Retrieval may help. After.')], {})!).values.back).toBe('It gets stronger.');
  });
  it('is a record, too', () => {
    const annotation = record('a1', { excerpt: 'Alpha' }), made = promoteAnnotationToFlashcard(annotation);
    expect(drillSource(made, [], { 'reading-annotations': [annotation] })).toMatchObject({ state: 'same', path: '/app/reading-annotations?record=a1' });
    expect(drillSource(made, [], { 'reading-annotations': [record('a1', { excerpt: 'Beta' })] })).toMatchObject({ state: 'changed', now: 'Beta' });
    expect(drillSource(made, [], { 'reading-annotations': [record('a2', {})] })).toMatchObject({ state: 'gone' });
    const claim = record('c1', {}, { title: 'Tea is hot', status: 'Supported' });
    const [settled] = claimFlashcards('Tea', { known: [claim], uncertain: [] } as never, [], []);
    expect(drillSource(settled, [], { 'evidence-claims': [claim] })!.state).toBe('same');
    expect(drillSource(settled, [], { 'evidence-claims': [{ ...claim, status: 'Refuted' }] })!.state).toBe('changed');
  });
});

describe('Media and drills', () => {
  it('never shows a card that came from an item in Media', () => {
    const film = record('a1', { mediaId: 'm1', excerpt: 'All those moments' }), book = record('a2', { excerpt: 'Alpha' });
    expect(() => promoteAnnotationToFlashcard(film)).toThrow(/Media/);
    const cards = [record('one', { source: 'reading-annotations:a1' }), record('two', { source: 'reading-annotations:a2' }), record('three', { source: 'media-movies:m1' }),
      record('four', { source: 'media:m1' }), record('five', { mediaId: 'm1' }), record('six', {}), record('seven', { source: 'media-something-new:1' })];
    expect(drillCards(cards, [film, book]).map((one) => one.id)).toEqual(['two', 'six']);
    expect(dueCards(cards, undefined, [film, book]).map((one) => one.id)).toEqual(['two', 'six']);
  });
});

describe('a marked passage in a note', () => {
  const show = (content: string, quote: string) => {
    const start = content.indexOf(quote);
    const view = render(<Markdown content={content} notes={[{ id: 3, title: 'Other', content: '', tags: [] }]} onSelectNote={() => undefined} passage={{ start, end: start + quote.length }} />);
    return [...view.container.querySelectorAll('[data-passage]')].map((one) => one.textContent).join('|');
  };
  it.each([
    ['Before. The passage. After.', 'The passage.', 'The passage.'],
    ['See [[Other]] and [[Missing|that]] first. The passage. After [[Other]].', 'The passage.', 'The passage.'],
    ['# Title\n\n- one\n- The **bold** passage\n- three', 'The **bold** passage', 'The |bold| passage'],
    ['About [[Other]] here.', '[[Other]]', 'Other'],
    ['Text\n\n```js\nlet a = 1;\n```\n', 'let a', 'let a = 1;\n'],
    ['Salt &amp; pepper and more', 'pepper', 'Salt & pepper and more'],
  ])('%s', (content, quote, marked) => { expect(show(content, quote)).toBe(marked); });

  it('marks nothing without one', () => {
    render(<Markdown content="Plain text" notes={[]} onSelectNote={() => undefined} />);
    expect(screen.getByText('Plain text').querySelector('[data-passage]')).toBeNull();
  });
});
