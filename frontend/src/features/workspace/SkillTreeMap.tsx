// The Skill Tree map grouped by category: one trunk with a branch per category, each branch holding
// that category's skills as chips. Connectors are thin neutral lines; status is carried by the chip
// itself (filled when mastered) and a small icon. Hovering or focusing a skill fades everything
// outside what it needs and what it unlocks.
import { useMemo, useState } from 'react';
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
const Line = ({ className }: { className: string }) => <span aria-hidden="true" className={cn('pointer-events-none absolute bg-border', className)} />;

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const groups = useMemo(() => skillCategoryGroups(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const mastered = masteredCount(skills);
  const practicing = skills.filter((skill) => skill.status === 'Practicing').length;

  const chip = (skill: LifeRecord) => {
    const blockers = skillBlockers(skill, skills).length;
    return (
      <Tooltip key={skill.id}>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant={skill.status === 'Mastered' ? 'secondary' : 'outline'}
            aria-label={`Open skill ${skill.title}`}
            onClick={() => onOpen(skill.id)}
            onMouseEnter={() => setFocusId(skill.id)} onMouseLeave={() => setFocusId(null)}
            onFocus={() => setFocusId(skill.id)} onBlur={() => setFocusId(null)}
            className={cn('h-auto min-h-7 max-w-full justify-start gap-1.5 whitespace-normal px-2.5 py-1 text-left font-normal leading-snug transition-opacity', dimmed(skill.id) && 'opacity-30')}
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

  return (
    <TooltipProvider delayDuration={300}>
      <Card aria-label="Skill tree">
        <CardHeader className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <CardDescription className="text-xs">Skill tree</CardDescription>
            <CardTitle className="text-lg">{skills.length} skills in {groups.length} categories</CardTitle>
          </div>
          <div className="flex w-full flex-col gap-1.5 sm:w-64">
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{mastered} mastered · {practicing} practicing</span>
              <span>{skills.length ? Math.round((mastered / skills.length) * 100) : 0}%</span>
            </div>
            <Progress value={skills.length ? (mastered / skills.length) * 100 : 0} aria-label={`${mastered} of ${skills.length} skills mastered`} />
          </div>
        </CardHeader>

        {groups.length > 0 && <>
          <Separator />
          <ul className="flex flex-col px-5 py-3">
            {groups.map(({ category, skills: members }, index) => {
              const done = masteredCount(members);
              const last = index === groups.length - 1;
              return (
                <li key={category} aria-label={category} className="relative flex flex-col gap-2 py-2.5 pl-7 sm:grid sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-5">
                  {/* Trunk on the left, a branch into each category row. */}
                  <Line className={cn('left-2 top-0 w-px', last ? 'h-[1.6rem]' : 'h-full')} />
                  <Line className="left-2 top-[1.6rem] h-px w-3.5" />
                  <div className="flex min-w-0 flex-col gap-1.5 pt-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold">{category}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{done}/{members.length}</span>
                    </div>
                    <Progress value={(done / members.length) * 100} className="h-1" aria-label={`${done} of ${members.length} mastered in ${category}`} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">{members.map(chip)}</div>
                </li>
              );
            })}
          </ul>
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
