// The Skill Tree map drawn as a tree: the core on top, one column per branch below it, and each
// branch's tiers (Foundations, Capstones, ...) hanging off it on a connector rail. Connectors are thin
// neutral lines; status is carried by the node itself (filled when mastered) and a small icon.
// Hovering or focusing a skill fades everything outside what it needs and what it unlocks.
import { Fragment, useMemo, useState, type CSSProperties } from 'react';
import { Check, Circle, CircleDot, Lock, Pause } from 'lucide-react';
import {
  Button, Card, CardDescription, CardHeader, CardTitle, Progress, Separator,
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn,
} from '@/ui';
import type { LifeRecord } from './lifeStore';
import { skillBlockers } from './learningTools';
import { skillLineage, skillTreeLayout } from './skillTreeLayout';

function StatusIcon({ status, blocked }: { status: string; blocked?: boolean }) {
  if (status === 'Mastered') return <Check aria-hidden="true" />;
  if (blocked) return <Lock aria-hidden="true" className="text-muted-foreground" />;
  if (status === 'Practicing') return <CircleDot aria-hidden="true" />;
  if (status === 'Paused') return <Pause aria-hidden="true" className="text-muted-foreground" />;
  return <Circle aria-hidden="true" className="text-muted-foreground" />;
}

const masteredCount = (skills: LifeRecord[]) => skills.filter((skill) => skill.status === 'Mastered').length;
const Line = ({ className }: { className: string }) => <span aria-hidden="true" className={cn('pointer-events-none absolute bg-border', className)} />;

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const layout = useMemo(() => skillTreeLayout(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const mastered = masteredCount(skills);
  const practicing = skills.filter((skill) => skill.status === 'Practicing').length;
  const count = layout.branches.length;
  const columns = { gridTemplateColumns: `repeat(${Math.max(1, count)}, minmax(13rem, 1fr))` } as CSSProperties;

  const focus = (id: string) => ({
    onMouseEnter: () => setFocusId(id), onMouseLeave: () => setFocusId(null),
    onFocus: () => setFocusId(id), onBlur: () => setFocusId(null),
  });

  const tooltip = (skill: LifeRecord, trigger: JSX.Element) => {
    const blockers = skillBlockers(skill, skills).length;
    return (
      <Tooltip key={skill.id}>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent>
          {skill.status}{blockers > 0 ? ` · ${blockers} prerequisite${blockers === 1 ? '' : 's'} pending` : ''} · {skill.category}
        </TooltipContent>
      </Tooltip>
    );
  };

  // A leaf skill: compact, wraps long titles.
  const leaf = (skill: LifeRecord) => tooltip(skill, (
    <Button
      type="button"
      size="sm"
      variant={skill.status === 'Mastered' ? 'secondary' : 'outline'}
      aria-label={`Open skill ${skill.title}`}
      onClick={() => onOpen(skill.id)}
      {...focus(skill.id)}
      className={cn('h-auto min-h-7 max-w-full justify-start gap-1.5 whitespace-normal px-2.5 py-1 text-left font-normal leading-snug transition-opacity', dimmed(skill.id) && 'opacity-30')}
    >
      <StatusIcon status={skill.status} blocked={skillBlockers(skill, skills).length > 0} />
      <span>{skill.title}{skill.category && <span className="ml-1.5 text-xxs text-muted-foreground">{skill.category}</span>}</span>
    </Button>
  ));

  // A node with children (core or branch): a small card with its own progress.
  const node = (skill: LifeRecord, members: LifeRecord[], className?: string) => {
    const done = masteredCount(members);
    return tooltip(skill, (
      <Button
        type="button"
        variant="outline"
        aria-label={`Open skill ${skill.title}`}
        onClick={() => onOpen(skill.id)}
        {...focus(skill.id)}
        className={cn('relative z-10 h-auto flex-col items-stretch gap-2 whitespace-normal bg-card px-3 py-2.5 text-left shadow-sm transition-opacity', dimmed(skill.id) && 'opacity-30', className)}
      >
        <span className="flex flex-col gap-0.5">
          <span className="font-semibold leading-snug">{skill.title}</span>
          {skill.category && <span className="text-xxs font-normal text-muted-foreground">{skill.category}</span>}
        </span>
        {members.length > 1 && (
          <span className="flex items-center gap-2">
            <Progress value={(done / members.length) * 100} className="h-1" aria-label={`${done} of ${members.length} mastered in ${skill.title}`} />
            <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{done}/{members.length}</span>
          </span>
        )}
      </Button>
    ));
  };

  return (
    <TooltipProvider delayDuration={300}>
      <Card aria-label="Skill tree">
        <CardHeader className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <CardDescription className="text-xs">Skill tree</CardDescription>
            <CardTitle className="text-lg">{skills.length} skills</CardTitle>
          </div>
          <div className="flex w-full flex-col gap-1.5 sm:w-64">
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{mastered} mastered · {practicing} practicing</span>
              <span>{skills.length ? Math.round((mastered / skills.length) * 100) : 0}%</span>
            </div>
            <Progress value={skills.length ? (mastered / skills.length) * 100 : 0} aria-label={`${mastered} of ${skills.length} skills mastered`} />
          </div>
        </CardHeader>

        {(layout.roots.length > 0 || count > 0) && <>
          <Separator />
          <div className="overflow-x-auto">
            <div className="mx-auto flex w-max min-w-full flex-col items-center px-5 py-6">
              {layout.roots.length > 0 && (
                <div className="flex flex-wrap justify-center gap-3">
                  {layout.roots.map((root) => <Fragment key={root.id}>{node(root, skills, 'w-72 items-center text-center text-base')}</Fragment>)}
                </div>
              )}
              {layout.roots.length > 0 && count > 0 && <span aria-hidden="true" className="h-6 w-px bg-border" />}

              {count > 0 && (
                <div className="grid w-full gap-x-4" style={columns}>
                  {layout.branches.map((branch, index) => {
                    const members = [branch.skill, ...branch.tiers.flat()];
                    return (
                      <section key={branch.skill.id} aria-label={branch.skill.title} className="relative flex min-w-0 flex-col pt-6">
                        {count > 1 && <Line className={cn('top-0 h-px', index === 0 ? 'left-1/2 -right-2' : index === count - 1 ? '-left-2 right-1/2' : '-left-2 -right-2')} />}
                        <Line className="left-1/2 top-0 h-6 w-px" />
                        {node(branch.skill, members, 'w-full')}

                        {layout.tierLabels.map((label, tierIndex) => {
                          const tier = branch.tiers[tierIndex] ?? [];
                          if (!tier.length) return null;
                          const last = tierIndex === branch.tiers.length - 1;
                          return (
                            <ul key={label} className="relative ml-4 flex flex-col" aria-label={`${branch.skill.title}: ${label}`}>
                              {/* The rail runs down through every tier and stops at the last skill. */}
                              <Line className={cn('left-0 top-0 w-px', last ? 'h-[calc(100%-1rem)]' : 'h-full')} />
                              <li className="pb-1 pl-4 pt-3 text-xxs font-medium uppercase tracking-wide text-muted-foreground">{label}</li>
                              {tier.map((skill) => (
                                <li key={skill.id} className="relative flex pl-4 pt-1.5">
                                  <Line className="left-0 top-[1.25rem] h-px w-3" />
                                  {leaf(skill)}
                                </li>
                              ))}
                            </ul>
                          );
                        })}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>}

        {layout.loose.length > 0 && <>
          <Separator />
          <div className="flex flex-col gap-2 p-5">
            <span className="text-xs font-medium text-muted-foreground">{count || layout.roots.length ? 'Not connected to the tree' : 'All skills'}</span>
            <div className="flex flex-wrap gap-1.5">{layout.loose.map(leaf)}</div>
          </div>
        </>}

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
