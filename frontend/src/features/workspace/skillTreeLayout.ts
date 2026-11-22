// Turns the prerequisite graph of the Skill Tree into a readable tree: root skills on top, their
// direct dependents as branches (columns), and every deeper skill in its branch, one tier per depth.
import type { LifeRecord } from './lifeStore';
import { skillPrerequisites } from './learningTools';
import { SKILL_TREE_CATEGORIES, SKILL_TREE_DOMAINS } from './foundationTools';

export interface SkillBranch {
  skill: LifeRecord;
  /** Tier 0 holds the skills that build directly on the branch, tier 1 the next level, and so on. */
  tiers: LifeRecord[][];
}

export interface SkillTreeLayout {
  /** Skills without prerequisites that other skills build on. */
  roots: LifeRecord[];
  branches: SkillBranch[];
  /** Skills that neither need nor enable anything. */
  loose: LifeRecord[];
  tierLabels: string[];
}

export function skillDepths(skills: LifeRecord[]): Map<string, number> {
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const depths = new Map<string, number>();
  const depth = (id: string, path: Set<string>): number => {
    if (path.has(id) || !byId.has(id)) return -1;
    const known = depths.get(id);
    if (known !== undefined) return known;
    const parents = skillPrerequisites(byId.get(id)!).map((parent) => depth(parent, new Set([...path, id])));
    const value = parents.length ? 1 + Math.max(-1, ...parents) : 0;
    depths.set(id, value);
    return value;
  };
  skills.forEach((skill) => depth(skill.id, new Set()));
  return depths;
}

export function skillTreeLayout(skills: LifeRecord[]): SkillTreeLayout {
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const depths = skillDepths(skills);
  const dependents = new Set(skills.flatMap((skill) => skillPrerequisites(skill)));
  const roots = skills.filter((skill) => depths.get(skill.id) === 0 && dependents.has(skill.id));
  const loose = skills.filter((skill) => depths.get(skill.id) === 0 && !dependents.has(skill.id));
  const branches = new Map<string, SkillBranch>(skills
    .filter((skill) => depths.get(skill.id) === 1)
    .map((skill) => [skill.id, { skill, tiers: [] }]));

  // Follow the deepest prerequisite upwards until reaching a branch (depth 1).
  const branchOf = (skill: LifeRecord): string | undefined => {
    let current: LifeRecord | undefined = skill;
    while (current && (depths.get(current.id) ?? 0) > 1) {
      const parents: LifeRecord[] = skillPrerequisites(current).map((id) => byId.get(id)).filter((item): item is LifeRecord => Boolean(item));
      current = parents.sort((a, b) => (depths.get(b.id) ?? 0) - (depths.get(a.id) ?? 0))[0];
    }
    return current && depths.get(current.id) === 1 ? current.id : undefined;
  };
  for (const skill of skills) {
    const depth = depths.get(skill.id) ?? 0;
    if (depth < 2) continue;
    const branch = branches.get(branchOf(skill) ?? '');
    if (!branch) { loose.push(skill); continue; }
    while (branch.tiers.length <= depth - 2) branch.tiers.push([]);
    branch.tiers[depth - 2].push(skill);
  }
  const tierCount = Math.max(0, ...[...branches.values()].map((branch) => branch.tiers.length));
  const tierLabels = tierCount === 1 ? ['Skills']
    : tierCount === 2 ? ['Foundations', 'Capstones']
      : Array.from({ length: tierCount }, (_, index) => `Tier ${index + 1}`);
  return { roots, branches: [...branches.values()], loose, tierLabels };
}

/** The skill, everything it needs (transitively) and everything that builds on it. */
export function skillLineage(skills: LifeRecord[], id: string): Set<string> {
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const related = new Set<string>([id]);
  const up = (current: string) => skillPrerequisites(byId.get(current) ?? { values: {} } as LifeRecord).forEach((parent) => {
    if (!related.has(parent)) { related.add(parent); up(parent); }
  });
  const down = (current: string) => skills.filter((skill) => skillPrerequisites(skill).includes(current)).forEach((child) => {
    if (!related.has(child.id)) { related.add(child.id); down(child.id); }
  });
  up(id); down(id);
  return related;
}

/** Skills grouped by category, in the Skill Tree's category order; unknown categories come last. */
export function skillCategoryGroups(skills: LifeRecord[]): { category: string; skills: LifeRecord[] }[] {
  const order: string[] = [...SKILL_TREE_CATEGORIES];
  const groups = new Map<string, LifeRecord[]>();
  for (const skill of skills) {
    const category = skill.category?.trim() || 'Uncategorized';
    groups.set(category, [...(groups.get(category) ?? []), skill]);
  }
  const rank = (category: string) => { const index = order.indexOf(category); return index < 0 ? order.length : index; };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([category, members]) => ({ category, skills: members }));
}

/** Category groups under their domain, in domain order; categories outside every domain go under "Other". */
export function skillDomainGroups(skills: LifeRecord[]): { domain: string; categories: { category: string; skills: LifeRecord[] }[] }[] {
  const domainOf = (category: string) => SKILL_TREE_DOMAINS.find((entry) => (entry.categories as readonly string[]).includes(category))?.domain ?? 'Other';
  const domains: { domain: string; categories: { category: string; skills: LifeRecord[] }[] }[] = [];
  for (const group of skillCategoryGroups(skills)) {
    const name = domainOf(group.category);
    let entry = domains.find((item) => item.domain === name);
    if (!entry) { entry = { domain: name, categories: [] }; domains.push(entry); }
    entry.categories.push(group);
  }
  const rank = (name: string) => { const index = SKILL_TREE_DOMAINS.findIndex((entry) => entry.domain === name); return index < 0 ? SKILL_TREE_DOMAINS.length : index; };
  return domains.sort((a, b) => rank(a.domain) - rank(b.domain));
}

/**
 * A category's skills as progression tiers: tier 0 needs nothing inside the category, and each later
 * tier builds on a skill of an earlier one. Prerequisites from other categories do not shift a tier.
 */
export function categoryTiers(members: LifeRecord[]): LifeRecord[][] {
  const byId = new Map(members.map((skill) => [skill.id, skill]));
  const depths = new Map<string, number>();
  const depth = (id: string, path: Set<string>): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0;
    const parents = skillPrerequisites(byId.get(id)!).filter((parent) => parent !== id && byId.has(parent));
    const next = new Set(path).add(id);
    const value = parents.length ? 1 + Math.max(...parents.map((parent) => depth(parent, next))) : 0;
    depths.set(id, value);
    return value;
  };
  const tiers: LifeRecord[][] = [];
  for (const skill of members) (tiers[depth(skill.id, new Set())] ??= []).push(skill);
  return tiers.filter((tier) => tier !== undefined);
}
