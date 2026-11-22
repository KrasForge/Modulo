// The Skill Tree map as a tree read left to right: the root, one branch per category, and that
// category's skills as leaves at the end of each branch. New categories add rows, never width. The nodes are laid out with CSS and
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
import { skillBlockers } from './learningTools';
import { skillCategoryGroups, skillLineage } from './skillTreeLayout';

function StatusIcon({ status, blocked }: { status: string; blocked?: boolean }) {
  if (status === 'Mastered') return <Check aria-hidden="true" />;
  if (blocked) return <Lock aria-hidden="true" className="text-muted-foreground" />;
  if (status === 'Practicing') return <CircleDot aria-hidden="true" />;
  if (status === 'Paused') return <Pause aria-hidden="true" className="text-muted-foreground" />;
  return <Circle aria-hidden="true" className="text-muted-foreground" />;
}

const masteredCount = (skills: LifeRecord[]) => skills.filter((skill) => skill.status === 'Mastered').length;

type Group = { category: string; skills: LifeRecord[] };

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
  const groups = useMemo(() => skillCategoryGroups(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const mastered = masteredCount(skills);
  const practicing = skills.filter((skill) => skill.status === 'Practicing').length;

  // Node elements by key ("root", "category:<name>", "skill:<id>"), measured after layout.
  const container = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const register = (key: string) => (element: HTMLElement | null) => { if (element) nodes.current.set(key, element); else nodes.current.delete(key); };
  const [paths, setPaths] = useState<{ key: string; d: string; dim: boolean }[]>([]);
  const focusLineage = lineage;

  const measure = useCallback(() => {
    const box = container.current?.getBoundingClientRect();
    const root = nodes.current.get('root')?.getBoundingClientRect();
    if (!box || !root || !box.width) { setPaths([]); return; }
    const next: { key: string; d: string; dim: boolean }[] = [];
    for (const group of groups) {
      const category = nodes.current.get(`category:${group.category}`)?.getBoundingClientRect();
      if (!category) continue;
      const anyRelated = !focusLineage || group.skills.some((skill) => focusLineage.has(skill.id));
      next.push({ key: `root-${group.category}`, d: connector(root, category, box), dim: !anyRelated });
      for (const skill of group.skills) {
        const leaf = nodes.current.get(`skill:${skill.id}`)?.getBoundingClientRect();
        if (leaf) next.push({ key: `${group.category}-${skill.id}`, d: connector(category, leaf, box), dim: !!focusLineage && !focusLineage.has(skill.id) });
      }
    }
    setPaths(next);
  }, [groups, focusLineage]);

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
        <TooltipContent>
          {skill.status}{blockers > 0 ? ` · ${blockers} prerequisite${blockers === 1 ? '' : 's'} pending` : ''}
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
        className="flex flex-col items-start gap-1.5 md:flex-row md:items-center md:gap-10"
      >
        <div ref={register(`category:${group.category}`)} className={cn('relative w-40 shrink-0 rounded-md border border-border bg-card px-3 py-2 shadow-sm transition-opacity', !related && 'opacity-30')}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-semibold">{group.category}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{done}/{group.skills.length}</span>
          </div>
          <Progress value={(done / group.skills.length) * 100} className="mt-1.5 h-1" aria-label={`${done} of ${group.skills.length} mastered in ${group.category}`} />
        </div>
        <div className="flex flex-col items-start gap-1 pl-8 md:pl-0">
          {group.skills.map(leaf)}
        </div>
      </section>
    );
  };

  return (
    <TooltipProvider delayDuration={300}>
      <Card aria-label="Skill tree">
        <CardHeader className="flex flex-col gap-1 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <CardDescription className="text-xs">Skill tree</CardDescription>
            <CardTitle className="text-lg">{skills.length} skills in {groups.length} categories</CardTitle>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">{mastered} mastered · {practicing} practicing</span>
        </CardHeader>
        <Separator />

        <div className="overflow-x-auto">
          <div ref={container} className="relative flex min-w-0 flex-col gap-4 p-5 md:w-max md:min-w-full md:flex-row md:items-center md:gap-14 md:py-8">
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              {paths.map((path) => (
                <path key={path.key} d={path.d} fill="none" stroke="hsl(var(--border-strong))" strokeWidth={1.25} className={cn('transition-opacity', path.dim && 'opacity-25')} />
              ))}
            </svg>

            <div ref={register('root')} className="relative flex w-44 shrink-0 flex-col gap-2 self-start rounded-lg border border-border bg-card px-4 py-3 text-center shadow-sm md:self-center">
              <span className="text-sm font-semibold">All skills</span>
              <Progress value={skills.length ? (mastered / skills.length) * 100 : 0} className="h-1.5" aria-label={`${mastered} of ${skills.length} skills mastered`} />
              <span className="text-xs tabular-nums text-muted-foreground">{skills.length ? Math.round((mastered / skills.length) * 100) : 0}% mastered</span>
            </div>

            <div className="flex flex-col gap-4 md:gap-5">{groups.map(branch)}</div>
          </div>
        </div>

        <Separator />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-xs text-muted-foreground [&_svg]:size-3.5">
          <span className="inline-flex items-center gap-1.5"><Check aria-hidden="true" />Mastered</span>
          <span className="inline-flex items-center gap-1.5"><CircleDot aria-hidden="true" />Practicing</span>
          <span className="inline-flex items-center gap-1.5"><Circle aria-hidden="true" />Planned</span>
          <span className="inline-flex items-center gap-1.5"><Lock aria-hidden="true" />Prerequisites pending</span>
          <span className="sm:ml-auto">Hover a skill to see what it needs and unlocks.</span>
        </div>
      </Card>
    </TooltipProvider>
  );
}
