import { describe, expect, it } from 'vitest';
import { Library } from 'lucide-react';
import { bylineOf, matchesQuery, progressOf } from '../collectionPresentation';
import type { LifePluginConfig } from '../lifeConfigs';
import type { LifeRecord } from '../lifeStore';

const config = {
  id: 'x', title: 'Sources', singular: 'source', description: '', icon: Library, statuses: ['Inbox'], categories: ['Paper'],
  completedStatuses: [], calendarSource: 'Evidence',
  fields: [{ key: 'authors', label: 'Authors', type: 'text' }, { key: 'published', label: 'Published', type: 'date' }],
  presentation: { layout: 'library', byline: ['authors', 'published', 'missing'], progress: ['words', 'target'] },
} as LifePluginConfig & { presentation: NonNullable<LifePluginConfig['presentation']> };
const record = (values: Record<string, string>): LifeRecord => ({
  id: 'r', title: 'Attention Is All You Need', status: 'Inbox', category: 'Paper', recurrence: 'Once', favorite: false,
  tags: ['ml'], values, checklist: [], log: [],
});

describe('collection presentation helpers', () => {
  it('joins byline fields, shows only the year of dates and skips empty ones', () => {
    expect(bylineOf(record({ authors: 'Vaswani\nShazeer', published: '2017-06-12' }), config)).toBe('Vaswani, Shazeer · 2017');
  });
  it('reports progress only when a target exists', () => {
    expect(progressOf(record({ words: '2500', target: '10000' }), config.presentation)).toEqual({ value: 25, label: '2,500 / 10,000' });
    expect(progressOf(record({ words: '2500' }), config.presentation)).toBeNull();
  });
  it('searches title, tags and values', () => {
    expect(matchesQuery(record({ authors: 'Vaswani' }), 'vasw')).toBe(true);
    expect(matchesQuery(record({}), 'ML')).toBe(true);
    expect(matchesQuery(record({}), 'nothing')).toBe(false);
  });
});
