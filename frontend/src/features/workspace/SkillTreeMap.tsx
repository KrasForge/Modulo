// The Skill Tree map as one Card read left to right: each branch is a row, its tiers (Foundations,
// Capstones, ...) are columns of skill chips. Status is carried by the chip itself (filled when
// mastered, outlined otherwise) and a small icon, without accent colours. Hovering or focusing a
// skill fades everything outside what it needs and what it unlocks.
import { useMemo, useState, type CSSProperties } from 'react';
import { Check, Circle, CircleDot, Lock, Pause } from 'lucide-react';
import {
  Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Progress, Separator,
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

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const layout = useMemo(() => skillTreeLayout(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const mastered = masteredCount(skills);
  const practicing = skills.filter((skill) => skill.status === 'Practicing').length;
  const tiers = layout.tierLabels.length;
  const columns = { gridTemplateColumns: `minmax(12rem, 15rem) repeat(${Math.max(1, tiers)}, minmax(0, 1fr))` } as CSSProperties;

  const focus = (id: string) => ({
    onMouseEnter: () => setFocusId(id), onMouseLeave: () => setFocusId(null),
    onFocus: () => setFocusId(id), onBlur: () => setFocusId(null),
  });

  const chip = (skill: LifeRecord) => {
    const blockers = skillBlockers(skill, skills).length;
    const done = skill.status === 'Mastered';
    return (
      <Tooltip key={skill.id}>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant={done ? 'secondary' : 'outline'}
            aria-label={`Open skill ${skill.title}`}
            onClick={() => onOpen(skill.id)}
            {...focus(skill.id)}
            className={cn('h-7 max-w-full gap-1.5 rounded-full px-2.5 font-normal transition-opacity', dimmed(skill.id) && 'opacity-30')}
          >
            <StatusIcon status={skill.status} blocked={blockers > 0} />
            <span className="truncate">{skill.title}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {skill.status}{blockers > 0 ? ` · ${blockers} prerequisite${blockers === 1 ? '' : 's'} pending` : ''} · {skill.category}
        </TooltipContent>
      </Tooltip>
    );
  };

  const titleButton = (skill: LifeRecord, className?: string) => (
    <Button type="button" variant="ghost" size="sm" aria-label={`Open skill ${skill.title}`} onClick={() => onOpen(skill.id)} {...focus(skill.id)}
      className={cn('-ml-2 h-auto justify-start whitespace-normal px-2 py-1 text-left font-semibold transition-opacity', dimmed(skill.id) && 'opacity-30', className)}>
      {skill.title}
    </Button>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <Card aria-label="Skill tree">
        <CardHeader className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <CardDescription className="text-xs">{layout.roots.length ? 'Core' : 'Skills'}</CardDescription>
            {layout.roots.length > 0
              ? <CardTitle className="flex flex-wrap gap-x-3 text-lg">{layout.roots.map((root) => <span key={root.id}>{titleButton(root, 'text-lg')}</span>)}</CardTitle>
              : <CardTitle className="text-lg">{skills.length} skills</CardTitle>}
          </div>
          <div className="flex w-full flex-col gap-1.5 sm:w-64">
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{mastered} mastered · {practicing} practicing</span>
              <span>{skills.length ? Math.round((mastered / skills.length) * 100) : 0}%</span>
            </div>
            <Progress value={skills.length ? (mastered / skills.length) * 100 : 0} aria-label={`${mastered} of ${skills.length} skills mastered`} />
          </div>
        </CardHeader>

        {layout.branches.length > 0 && <>
          <Separator />
          <div className="hidden gap-6 px-5 py-2.5 text-xs font-medium text-muted-foreground lg:grid" style={columns}>
            <span>Branch</span>
            {layout.tierLabels.map((label) => <span key={label}>{label}</span>)}
          </div>
          {layout.branches.map((branch) => {
            const members = [branch.skill, ...branch.tiers.flat()];
            const done = masteredCount(members);
            return (
              <div key={branch.skill.id}>
                <Separator />
                <section className="flex flex-col gap-4 px-5 py-4 lg:grid lg:gap-6" style={columns} aria-label={branch.skill.title}>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    {titleButton(branch.skill, 'text-sm')}
                    <div className="flex items-center gap-2">
                      <Progress value={members.length ? (done / members.length) * 100 : 0} className="h-1" aria-label={`${done} of ${members.length} mastered in ${branch.skill.title}`} />
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{done}/{members.length}</span>
                    </div>
                  </div>
                  {layout.tierLabels.map((label, index) => {
                    const tier = branch.tiers[index] ?? [];
                    return (
                      <div key={label} className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-xs text-muted-foreground lg:hidden">{label}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {tier.length ? tier.map(chip) : <span className="text-xs text-muted-foreground">None yet</span>}
                        </div>
                      </div>
                    );
                  })}
                </section>
              </div>
            );
          })}
        </>}

        {layout.loose.length > 0 && <>
          <Separator />
          <CardContent className="flex flex-col gap-2 p-5">
            <span className="text-xs font-medium text-muted-foreground">{layout.branches.length || layout.roots.length ? 'Not connected to the tree' : 'All skills'}</span>
            <div className="flex flex-wrap gap-1.5">{layout.loose.map(chip)}</div>
          </CardContent>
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
