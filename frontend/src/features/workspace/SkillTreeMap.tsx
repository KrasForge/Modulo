// The Skill Tree map as a tree read left to right: the root, one branch per domain, its categories,
// and each category's skills in progression order (a skill sits right of the skills it builds on,
// joined to them by a connector). New domains and categories add rows, never width. Hovering a
// skill also draws dashed links to its prerequisites and dependents in other categories. The nodes are laid out with CSS and
// the curved connectors are drawn in an SVG overlay from the measured node positions, so the tree
// keeps its shape at any width (on phones it becomes a top-down outline).
// Hovering or focusing a skill fades everything outside what it needs and what it unlocks.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Circle, CircleDot, Lock, Pause } from 'lucide-react';
import {
  Button, Card, CardDescription, CardHeader, CardTitle, Progress, Separator,
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn,
} from '@/ui';
import type { LifeRecord } from './lifeStore';
import { skillBlockers, skillPrerequisites } from './learningTools';
import { categoryTiers, skillDomainGroups, skillLineage } from './skillTreeLayout';

function StatusIcon({ status, blocked }: { status: string; blocked?: boolean }) {
  if (status === 'Mastered') return <Check aria-hidden="true" />;
  if (blocked) return <Lock aria-hidden="true" className="text-muted-foreground" />;
  if (status === 'Practicing') return <CircleDot aria-hidden="true" />;
  if (status === 'Paused') return <Pause aria-hidden="true" className="text-muted-foreground" />;
  return <Circle aria-hidden="true" className="text-muted-foreground" />;
}

const masteredCount = (skills: LifeRecord[]) => skills.filter((skill) => skill.status === 'Mastered').length;

type Group = { category: string; skills: LifeRecord[] };

// On phones the tiers stack; each later tier is indented one step further.
const PHONE_INDENT = ['pl-8', 'pl-14', 'pl-20', 'pl-24', 'pl-28'];

/** A prerequisite link between two chips anywhere on the map, drawn between their facing sides. */
function link(from: DOMRect, to: DOMRect, origin: DOMRect): string {
  const cx = (rect: DOMRect) => rect.left + rect.width / 2 - origin.left;
  const cy = (rect: DOMRect) => rect.top + rect.height / 2 - origin.top;
  if (to.left >= from.right || to.right <= from.left) {
    const forward = to.left >= from.right;
    const sx = (forward ? from.right : from.left) - origin.left; const tx = (forward ? to.left : to.right) - origin.left;
    const mid = (sx + tx) / 2;
    return `M${sx},${cy(from)} C${mid},${cy(from)} ${mid},${cy(to)} ${tx},${cy(to)}`;
  }
  const down = to.top >= from.bottom;
  const sy = (down ? from.bottom : from.top) - origin.top; const ty = (down ? to.top : to.bottom) - origin.top;
  const mid = (sy + ty) / 2;
  return `M${cx(from)},${sy} C${cx(from)},${mid} ${cx(to)},${mid} ${cx(to)},${ty}`;
}

/** A connector from one node to another, chosen by where the child sits relative to its parent. */
function connector(parent: DOMRect, child: DOMRect, origin: DOMRect): string {
  const x = (value: number) => value - origin.left;
  const y = (value: number) => value - origin.top;
  const py = y(parent.top + parent.height / 2); const cy = y(child.top + child.height / 2);
  if (child.left >= parent.right - 1) {
    const from = x(parent.right); const to = x(child.left); const mid = (from + to) / 2;
    return `M${from},${py} C${mid},${py} ${mid},${cy} ${to},${cy}`;
  }
  if (child.right <= parent.left + 1) {
    const from = x(parent.left); const to = x(child.right); const mid = (from + to) / 2;
    return `M${from},${py} C${mid},${py} ${mid},${cy} ${to},${cy}`;
  }
  // Stacked below (narrow screens): an elbow down the parent's left side.
  const stem = x(parent.left) + 12; const top = y(parent.bottom); const to = x(child.left);
  const radius = Math.min(8, Math.max(0, cy - top), Math.max(0, to - stem));
  return `M${stem},${top} V${cy - radius} Q${stem},${cy} ${stem + radius},${cy} H${to}`;
}

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const domains = useMemo(() => skillDomainGroups(skills), [skills]);
  const categoryCount = domains.reduce((sum, entry) => sum + entry.categories.length, 0);
  const tiersByCategory = useMemo(() => new Map(domains.flatMap((entry) => entry.categories).map((group) => [group.category, categoryTiers(group.skills)])), [domains]);
  const categoryOf = useMemo(() => new Map(skills.map((skill) => [skill.id, skill.category?.trim() || 'Uncategorized'])), [skills]);
  const byId = useMemo(() => new Map(skills.map((skill) => [skill.id, skill])), [skills]);
  const locked = skills.filter((skill) => skill.status !== 'Mastered' && skillBlockers(skill, skills).length > 0).length;
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const mastered = masteredCount(skills);
  const practicing = skills.filter((skill) => skill.status === 'Practicing').length;

  // Node elements by key ("root", "category:<name>", "skill:<id>"), measured after layout.
  const container = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const register = (key: string) => (element: HTMLElement | null) => { if (element) nodes.current.set(key, element); else nodes.current.delete(key); };
  const [paths, setPaths] = useState<{ key: string; d: string; dim: boolean; dashed?: boolean }[]>([]);
  const focusLineage = lineage;

  const measure = useCallback(() => {
    const box = container.current?.getBoundingClientRect();
    const root = nodes.current.get('root')?.getBoundingClientRect();
    if (!box || !root || !box.width) { setPaths([]); return; }
    const next: { key: string; d: string; dim: boolean; dashed?: boolean }[] = [];
    const rect = (id: string) => nodes.current.get(`skill:${id}`)?.getBoundingClientRect();
    const unrelated = (members: LifeRecord[]) => !!focusLineage && !members.some((skill) => focusLineage.has(skill.id));
    for (const entry of domains) {
      const domain = nodes.current.get(`domain:${entry.domain}`)?.getBoundingClientRect();
      if (!domain) continue;
      next.push({ key: `root-${entry.domain}`, d: connector(root, domain, box), dim: unrelated(entry.categories.flatMap((group) => group.skills)) });
      for (const group of entry.categories) {
        const category = nodes.current.get(`category:${group.category}`)?.getBoundingClientRect();
        if (!category) continue;
        next.push({ key: `${entry.domain}-${group.category}`, d: connector(domain, category, box), dim: unrelated(group.skills) });
        // The category leads into its entry skills; every later skill hangs off what it builds on.
        for (const skill of tiersByCategory.get(group.category)?.[0] ?? []) {
          const leaf = rect(skill.id);
          if (leaf) next.push({ key: `${group.category}-${skill.id}`, d: connector(category, leaf, box), dim: unrelated([skill]) });
        }
        for (const skill of group.skills) {
          const leaf = rect(skill.id);
          for (const parent of skillPrerequisites(skill)) {
            const from = categoryOf.get(parent) === group.category ? rect(parent) : undefined;
            if (leaf && from) next.push({ key: `${parent}>${skill.id}`, d: connector(from, leaf, box), dim: !!focusLineage && !(focusLineage.has(parent) && focusLineage.has(skill.id)) });
          }
        }
      }
    }
    // While a skill is focused, its direct links to other categories (what it builds on and what
    // builds on it) are drawn dashed; the rest of its chain stays highlighted without extra lines.
    const focused = focusId ? byId.get(focusId) : undefined;
    if (focused) {
      const edges = [
        ...skillPrerequisites(focused).map((parent) => [parent, focused.id] as const),
        ...skills.filter((skill) => skillPrerequisites(skill).includes(focused.id)).map((child) => [focused.id, child.id] as const),
      ];
      for (const [parent, child] of edges) {
        const from = rect(parent); const to = rect(child);
        if (from && to && categoryOf.get(parent) !== categoryOf.get(child)) next.push({ key: `x:${parent}>${child}`, d: link(from, to, box), dim: false, dashed: true });
      }
    }
    setPaths(next);
  }, [domains, focusLineage, focusId, skills, tiersByCategory, categoryOf, byId]);

  useLayoutEffect(() => {
    measure();
    const element = container.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure]);

  const leaf = (skill: LifeRecord) => {
    const blockers = skillBlockers(skill, skills).length;
    return (
      <Tooltip key={skill.id}>
        <TooltipTrigger asChild>
          <Button
            ref={register(`skill:${skill.id}`)}
            type="button"
            size="sm"
            variant={skill.status === 'Mastered' ? 'secondary' : 'outline'}
            aria-label={`Open skill ${skill.title}`}
            onClick={() => onOpen(skill.id)}
            onMouseEnter={() => setFocusId(skill.id)} onMouseLeave={() => setFocusId(null)}
            onFocus={() => setFocusId(skill.id)} onBlur={() => setFocusId(null)}
            className={cn('relative h-auto min-h-7 max-w-[15rem] justify-start gap-1.5 whitespace-normal px-2.5 py-1 text-left font-normal leading-snug transition-opacity', dimmed(skill.id) && 'opacity-30')}
          >
            <StatusIcon status={skill.status} blocked={blockers > 0} />
            <span>{skill.title}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent className="flex max-w-xs flex-col gap-0.5">
          <span className="font-medium">{skill.status}{blockers > 0 ? ` · ${blockers} prerequisite${blockers === 1 ? '' : 's'} pending` : ''}</span>
          {skillPrerequisites(skill).length > 0 && (
            <span className="text-muted-foreground">Builds on {skillPrerequisites(skill).map((id) => {
              const parent = byId.get(id);
              return parent ? `${parent.title}${parent.status === 'Mastered' ? ' ✓' : ''}` : 'a missing skill';
            }).join(', ')}</span>
          )}
        </TooltipContent>
      </Tooltip>
    );
  };

  const branch = (group: Group) => {
    const done = masteredCount(group.skills);
    const related = !lineage || group.skills.some((skill) => lineage.has(skill.id));
    return (
      <section
        key={group.category}
        aria-label={group.category}
        className="flex flex-col items-start gap-1.5 pl-8 lg:flex-row lg:items-center lg:gap-8 lg:pl-0"
      >
        <div ref={register(`category:${group.category}`)} className={cn('relative w-40 shrink-0 rounded-md border border-border bg-card px-3 py-2 shadow-sm transition-opacity', !related && 'opacity-30')}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-semibold">{group.category}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{done}/{group.skills.length}</span>
          </div>
          <Progress value={(done / group.skills.length) * 100} className="mt-1.5 h-1" aria-label={`${done} of ${group.skills.length} mastered in ${group.category}`} />
        </div>
        <div className="flex flex-col gap-1 lg:flex-row lg:items-center lg:gap-7">
          {(tiersByCategory.get(group.category) ?? [group.skills]).map((tier, index) => (
            <div key={index} className={cn('flex flex-col items-start gap-1 lg:pl-0', PHONE_INDENT[Math.min(index, PHONE_INDENT.length - 1)])}>{tier.map(leaf)}</div>
          ))}
        </div>
      </section>
    );
  };

  const domainBranch = (entry: { domain: string; categories: Group[] }) => {
    const members = entry.categories.flatMap((group) => group.skills);
    const done = masteredCount(members);
    const related = !lineage || members.some((skill) => lineage.has(skill.id));
    return (
      <section key={entry.domain} aria-label={entry.domain} className="flex flex-col items-start gap-3 lg:flex-row lg:items-center lg:gap-10">
        <div ref={register(`domain:${entry.domain}`)} className={cn('relative w-40 shrink-0 rounded-lg border border-border-strong bg-card px-3 py-2.5 shadow-sm transition-opacity', !related && 'opacity-30')}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold">{entry.domain}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{done}/{members.length}</span>
          </div>
          <Progress value={(done / members.length) * 100} className="mt-1.5 h-1" aria-label={`${done} of ${members.length} mastered in ${entry.domain}`} />
        </div>
        <div className="flex flex-col gap-3 lg:gap-4">{entry.categories.map(branch)}</div>
      </section>
    );
  };

  return (
    <TooltipProvider delayDuration={300}>
      <Card aria-label="Skill tree">
        <CardHeader className="flex flex-col gap-1 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <CardDescription className="text-xs">Skill tree</CardDescription>
            <CardTitle className="text-lg">{skills.length} skills · {domains.length} domains · {categoryCount} categories</CardTitle>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">{mastered} mastered · {practicing} practicing · {locked} waiting on prerequisites</span>
        </CardHeader>
        <Separator />

        <div className="overflow-x-auto">
          <div ref={container} className="relative flex min-w-0 flex-col gap-4 p-5 lg:w-max lg:min-w-full lg:flex-row lg:items-center lg:gap-10 lg:py-8">
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              {paths.map((path) => (
                <path key={path.key} d={path.d} fill="none" stroke={path.dashed ? 'hsl(var(--foreground) / 0.55)' : 'hsl(var(--border-strong))'} strokeWidth={1.25} strokeDasharray={path.dashed ? '4 4' : undefined} className={cn('transition-opacity', path.dim && 'opacity-25')} />
              ))}
            </svg>

            <div ref={register('root')} className="relative flex w-44 shrink-0 flex-col gap-2 self-start rounded-lg border border-border bg-card px-4 py-3 text-center shadow-sm lg:self-center">
              <span className="text-sm font-semibold">All skills</span>
              <Progress value={skills.length ? (mastered / skills.length) * 100 : 0} className="h-1.5" aria-label={`${mastered} of ${skills.length} skills mastered`} />
              <span className="text-xs tabular-nums text-muted-foreground">{skills.length ? Math.round((mastered / skills.length) * 100) : 0}% mastered</span>
            </div>

            <div className="flex flex-col gap-5 lg:gap-8">{domains.map(domainBranch)}</div>
          </div>
        </div>

        <Separator />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-xs text-muted-foreground [&_svg]:size-3.5">
          <span className="inline-flex items-center gap-1.5"><Check aria-hidden="true" />Mastered</span>
          <span className="inline-flex items-center gap-1.5"><CircleDot aria-hidden="true" />Practicing</span>
          <span className="inline-flex items-center gap-1.5"><Circle aria-hidden="true" />Planned</span>
          <span className="inline-flex items-center gap-1.5"><Lock aria-hidden="true" />Prerequisites pending</span>
          <span className="sm:ml-auto">Left to right: each skill builds on the ones before it. Hover a skill to trace its prerequisites across categories.</span>
        </div>
      </Card>
    </TooltipProvider>
  );
}
