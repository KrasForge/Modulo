import { describe, expect, it } from 'vitest';
import { recapMarkdown } from '../explorationRecap';

describe('Exploration recap', () => {
  it('lists the trail with notes and separates followed suggestions', () => {
    const recap = recapMarkdown('Urban heat islands', [
      { source_id: 'a', url: 'https://example.org/a', title: 'Heat [map]', note: 'Good overview\nwith data' },
      { source_id: 'b', url: 'https://example.org/b', title: 'Cool roofs', discovered_via: 'suggestion:1' },
    ], 90, new Date('2026-11-22T10:00:00Z'));
    expect(recap.title).toBe('Exploration: Urban heat islands (2026-11-22)');
    expect(recap.content).toContain('- [Heat map](https://example.org/a) — Good overview with data');
    expect(recap.content).toContain('## Followed suggestions\n- [Cool roofs](https://example.org/b)');
    expect(recap.content).toContain('Time box: 90 minutes · 2 pages visited.');
  });
});
