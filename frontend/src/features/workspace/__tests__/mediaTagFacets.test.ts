import { describe, expect, it } from 'vitest';
import { classifyTag, groupTagFacets } from '../mediaTagFacets';
import { filterByTags, type MediaItem } from '../mediaLibrary';

describe('media tag facets', () => {
  it('sorts library tags into facets', () => {
    const facet = (tag: string) => { const c = classifyTag(tag); return `${c.facet}/${c.group}/${c.label}`; };
    expect(facet('to play')).toBe('Lists/Lists/to play');
    expect(facet('essays-1000')).toBe('Collection/Collection/essays-1000');
    expect(facet('milestone-75')).toBe('Tier/Tier/milestone-75');
    expect(facet('Foundation III')).toBe('Tier/Tier/Foundation III');
    expect(facet('Complete 1,000')).toBe('Tier/Tier/Complete 1,000');
    expect(facet('priority-5')).toBe('Priority/Priority/5');
    expect(facet('priority-Essential')).toBe('Priority/Priority/Essential');
    expect(facet('difficulty-3')).toBe('Difficulty/Difficulty/3');
    expect(facet('read: Deep dive')).toBe('Prefixed/Read/Deep dive');
    expect(facet('audio-Strong')).toBe('Prefixed/Audio/Strong');
    expect(facet('Unabridged narration')).toBe('Narration/Narration/Unabridged narration');
    expect(facet('German')).toBe('Language/Language/German');
    expect(facet('USA')).toBe('Place/Place/USA');
    for (const topic of ['Post-punk', 'Open-world RPG', 'Hip-hop zine', 'Literature', 'Drama'])
      expect(classifyTag(topic).facet).toBe('Topics');
  });

  it('orders priorities from highest and folds one-off prefixes into topics', () => {
    const groups = groupTagFacets([
      { tag: 'priority-3', count: 1 }, { tag: 'priority-5', count: 1 }, { tag: 'path: Solo', count: 1 }, { tag: 'Drama', count: 2 },
    ]);
    expect(groups.map((g) => g.group)).toEqual(['Priority', 'Topics']);
    expect(groups[0].tags.map((t) => t.label)).toEqual(['5', '3']);
    expect(groups[1].tags.map((t) => t.tag)).toEqual(['Drama', 'path: Solo']);
  });

  it('matches either value inside an exclusive facet and all free tags', () => {
    const item = (id: string, tags: string[]) => ({ id, tags }) as unknown as MediaItem;
    const items = [item('a', ['priority-5', 'Drama']), item('b', ['priority-4', 'Drama']), item('c', ['priority-3', 'Comedy'])];
    expect(filterByTags(items, ['priority-5', 'priority-4']).map((i) => i.id)).toEqual(['a', 'b']);
    expect(filterByTags(items, ['priority-5', 'priority-3', 'Drama']).map((i) => i.id)).toEqual(['a']);
    expect(filterByTags(items, ['Drama', 'Comedy'])).toEqual([]);
  });
});
