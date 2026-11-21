import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { skillLineage, skillTreeLayout } from '../skillTreeLayout';

const skill = (id: string, prerequisites: string[] = []): LifeRecord => ({
  id, title: id, status: 'Planned', category: 'Education', recurrence: 'Once', favorite: false, tags: [],
  values: { prerequisites: JSON.stringify(prerequisites) }, checklist: [], log: [],
});

describe('skillTreeLayout', () => {
  const skills = [
    skill('core'), skill('systems', ['core']), skill('music', ['core']),
    skill('cs', ['systems']), skill('homelab', ['systems']), skill('modulo', ['cs', 'homelab']),
    skill('piano', ['music']), skill('loose'),
  ];

  it('puts roots on top, branches as columns and deeper skills into tiers', () => {
    const layout = skillTreeLayout(skills);
    expect(layout.roots.map((item) => item.id)).toEqual(['core']);
    expect(layout.branches.map((branch) => [branch.skill.id, branch.tiers.map((tier) => tier.map((item) => item.id))])).toEqual([
      ['systems', [['cs', 'homelab'], ['modulo']]],
      ['music', [['piano']]],
    ]);
    expect(layout.tierLabels).toEqual(['Foundations', 'Capstones']);
    expect(layout.loose.map((item) => item.id)).toEqual(['loose']);
  });

  it('traces what a skill needs and unlocks', () => {
    expect([...skillLineage(skills, 'cs')].sort()).toEqual(['core', 'cs', 'modulo', 'systems']);
  });
});
