import { describe, expect, it } from 'vitest';
import { emptyLifeCollection } from '../../../lifeStore';
import { trackProject, used } from '../researchProjects';

describe('tracked research projects', () => {
  it('tracks a project once and refreshes its session on a later start', () => {
    const first = trackProject(emptyLifeCollection(), { projectId: 'p1', question: 'Does X cause Y?', sessionId: 's1', namespace: 'research' });
    const again = trackProject(first, { projectId: 'p1', question: 'Does X cause Y?', sessionId: 's2', namespace: 'research' });
    expect(again.records).toHaveLength(1);
    expect(again.records[0]).toMatchObject({ title: 'Does X cause Y?', values: { projectId: 'p1', sessionId: 's2' } });
  });
  it('computes budget use safely', () => {
    expect(used(5, 10)).toBe(50);
    expect(used(20, 10)).toBe(100);
    expect(used(1, 0)).toBe(0);
  });
});
