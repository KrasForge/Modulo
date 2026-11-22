import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { categoryTiers, skillCategoryGroups, skillDomainGroups, skillLineage, skillTreeLayout } from '../skillTreeLayout';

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

describe('skillCategoryGroups', () => {
  it('groups skills by category in the Skill Tree order, unknown categories last', () => {
    const make = (id: string, category: string) => ({ id, title: id, category, status: 'Planned', values: {} }) as unknown as LifeRecord;
    const groups = skillCategoryGroups([make('a', 'Fitness'), make('b', 'Odd'), make('c', 'Cognition'), make('d', 'Fitness')]);
    expect(groups.map((group) => group.category)).toEqual(['Cognition', 'Fitness', 'Odd']);
    expect(groups[1].skills.map((skill) => skill.id)).toEqual(['a', 'd']);
  });
});

describe('skillDomainGroups', () => {
  it('nests categories under their domain in domain order, unknown categories under Other', () => {
    const make = (id: string, category: string) => ({ id, title: id, category, status: 'Planned', values: {} }) as unknown as LifeRecord;
    const domains = skillDomainGroups([make('a', 'Fitness'), make('b', 'Odd'), make('c', 'Security'), make('d', 'Software'), make('e', 'Cognition')]);
    expect(domains.map((entry) => entry.domain)).toEqual(['Mind', 'Technology', 'Life', 'Other']);
    expect(domains[1].categories.map((group) => group.category)).toEqual(['Software', 'Security']);
  });
});

describe('categoryTiers', () => {
  it('orders a category by prerequisites inside it, ignoring prerequisites from other categories', () => {
    const tiers = categoryTiers([skill('c', ['b', 'outside']), skill('a', ['outside']), skill('b', ['a']), skill('d')]);
    expect(tiers.map((tier) => tier.map((item) => item.id))).toEqual([['a', 'd'], ['b'], ['c']]);
  });
});
