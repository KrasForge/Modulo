// The Skill Tree map, built from the shadcn primitives in @/ui: the root skills as a Card on top,
// one Card per branch, and the branch's tiers (Foundations, Capstones) as sections inside it.
// Hovering or focusing a skill highlights everything it needs and everything that builds on it.
import { useMemo, useState, type CSSProperties } from 'react';
import { CheckCircle2, Circle, CircleDot, Lock, PauseCircle } from 'lucide-react';
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Progress, ScrollArea, ScrollBar, Separator,
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn, type BadgeProps,
} from '@/ui';
import type { LifeRecord } from './lifeStore';
import { skillBlockers } from './learningTools';
import { skillLineage, skillTreeLayout } from './skillTreeLayout';

const BRANCH_ACCENTS = ['--primary', '--info', '--warning', '--success', '--destructive'];

const STATUS_BADGE: Record<string, BadgeProps['variant']> = {
  Mastered: 'success', Practicing: 'default', Planned: 'secondary', Paused: 'outline',
};

function StatusIcon({ status, blocked, className }: { status: string; blocked?: boolean; className?: string }) {
  const base = cn('size-4 shrink-0', className);
  if (status === 'Mastered') return <CheckCircle2 className={cn(base, 'text-success')} aria-hidden="true" />;
  if (blocked) return <Lock className={cn(base, 'text-muted-foreground')} aria-hidden="true" />;
  if (status === 'Practicing') return <CircleDot className={cn(base, 'text-primary')} aria-hidden="true" />;
  if (status === 'Paused') return <PauseCircle className={cn(base, 'text-muted-foreground')} aria-hidden="true" />;
  return <Circle className={cn(base, 'text-muted-foreground')} aria-hidden="true" />;
}

const masteredCount = (skills: LifeRecord[]) => skills.filter((skill) => skill.status === 'Mastered').length;
const percent = (done: number, total: number) => total ? Math.round((done / total) * 100) : 0;

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const layout = useMemo(() => skillTreeLayout(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);
  const columns = layout.branches.length;
  const totalMastered = masteredCount(skills);

  const focusHandlers = (id: string) => ({
    onMouseEnter: () => setFocusId(id), onMouseLeave: () => setFocusId(null),
    onFocus: () => setFocusId(id), onBlur: () => setFocusId(null),
  });

  /** One skill as a ghost (foundation) or outline (capstone) button with a status tooltip. */
  const skillButton = (skill: LifeRecord, capstone: boolean, accent?: string) => {
    const blockers = skillBlockers(skill, skills).length;
    return (
      <Tooltip key={skill.id}>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={capstone ? 'outline' : 'ghost'}
            size="sm"
            aria-label={`Open skill ${skill.title}`}
            onClick={() => onOpen(skill.id)}
            {...focusHandlers(skill.id)}
            className={cn('h-auto min-h-8 w-full justify-start gap-2 whitespace-normal py-1.5 text-left text-[13px] font-normal transition-opacity', capstone && 'font-medium', dimmed(skill.id) && 'opacity-35')}
            style={capstone && accent ? { borderLeft: `3px solid hsl(var(${accent}))` } : undefined}
          >
            <StatusIcon status={skill.status} blocked={blockers > 0} />
            <span className="min-w-0 flex-1 truncate">{skill.title}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" className="flex flex-col gap-1">
          <span className="font-medium">{skill.title}</span>
          <span className="flex items-center gap-1.5">
            <Badge variant={STATUS_BADGE[skill.status] ?? 'outline'}>{skill.status}</Badge>
            <span className="text-muted-foreground">{skill.category}</span>
          </span>
          {blockers > 0 && <span className="text-muted-foreground">{blockers} prerequisite{blockers === 1 ? '' : 's'} not mastered yet</span>}
        </TooltipContent>
      </Tooltip>
    );
  };

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex flex-col gap-5" aria-label="Skill tree">
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Legend">
          {(['Mastered', 'Practicing', 'Planned'] as const).map((status) => (
            <Badge key={status} variant="outline" className="gap-1.5"><StatusIcon status={status} className="size-3" />{status}</Badge>
          ))}
          <Badge variant="outline" className="gap-1.5"><Lock className="size-3" aria-hidden="true" />Prerequisites pending</Badge>
          <span className="ml-auto text-xs text-muted-foreground">Hover a skill to trace what it needs and unlocks.</span>
        </div>

        {layout.roots.length > 0 && (
          <div className="flex flex-col items-center">
            <div className="flex flex-wrap justify-center gap-3">
              {layout.roots.map((root) => (
                <Card key={root.id} className={cn('w-full max-w-xl border-primary/50 bg-primary/5 shadow-glow transition-opacity', dimmed(root.id) && 'opacity-35')}>
                  <CardHeader className="items-center gap-2 p-4 text-center">
                    <Badge variant="default" className="uppercase tracking-widest">Core</Badge>
                    <CardTitle className="text-balance text-base">
                      <Button type="button" variant="ghost" size="sm" aria-label={`Open skill ${root.title}`} onClick={() => onOpen(root.id)} {...focusHandlers(root.id)}
                        className="h-auto whitespace-normal px-2 py-1 text-base font-semibold">
                        {root.title}
                      </Button>
                    </CardTitle>
                    <div className="flex w-full max-w-sm items-center gap-2">
                      <Progress value={percent(totalMastered, skills.length)} className="h-1.5" aria-label={`${totalMastered} of ${skills.length} skills mastered`} />
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{totalMastered}/{skills.length}</span>
                    </div>
                    <CardDescription className="text-xs">{totalMastered} of {skills.length} skills mastered across {columns} branch{columns === 1 ? '' : 'es'}</CardDescription>
                  </CardHeader>
                </Card>
              ))}
            </div>
            {columns > 0 && <Separator orientation="vertical" className="h-6 bg-border-strong" />}
          </div>
        )}

        {columns > 0 && (
          <ScrollArea className={cn('w-full', layout.roots.length > 0 && '-mt-5')}>
            <div className="grid gap-4 pb-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(14rem, 1fr))` } as CSSProperties}>
              {layout.branches.map((branch, index) => {
                const accent = BRANCH_ACCENTS[index % BRANCH_ACCENTS.length];
                const members = [branch.skill, ...branch.tiers.flat()];
                const done = masteredCount(members);
                return (
                  <section key={branch.skill.id} className="relative flex min-w-0 flex-col pt-6" aria-label={branch.skill.title}>
                    {layout.roots.length > 0 && <>
                      {columns > 1 && <Separator className={cn('absolute top-0 w-auto bg-border-strong', index === 0 ? 'left-1/2 -right-2' : index === columns - 1 ? '-left-2 right-1/2' : '-inset-x-2')} />}
                      <Separator orientation="vertical" className="absolute left-1/2 top-0 h-6 bg-border-strong" />
                    </>}
                    <Card className="flex flex-1 flex-col overflow-hidden" style={{ borderTop: `3px solid hsl(var(${accent}))` }}>
                      <CardHeader className={cn('gap-2 p-4 pb-3 transition-opacity', dimmed(branch.skill.id) && 'opacity-35')}>
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle className="min-w-0 text-sm leading-snug">
                            <Button type="button" variant="ghost" size="sm" aria-label={`Open skill ${branch.skill.title}`} onClick={() => onOpen(branch.skill.id)} {...focusHandlers(branch.skill.id)}
                              className="-ml-2 h-auto whitespace-normal px-2 py-1 text-left text-sm font-semibold">
                              {branch.skill.title}
                            </Button>
                          </CardTitle>
                          <Badge variant={done === members.length ? 'success' : 'secondary'} className="mt-1 shrink-0 tabular-nums">{done}/{members.length}</Badge>
                        </div>
                        <Progress value={percent(done, members.length)} className="h-1.5" aria-label={`${done} of ${members.length} mastered in ${branch.skill.title}`} />
                        <CardDescription className="text-xs">{branch.skill.category}</CardDescription>
                      </CardHeader>
                      <Separator />
                      <CardContent className="flex flex-col gap-3 p-3">
                        {branch.tiers.map((tier, tierIndex) => tier.length > 0 && (
                          <div key={tierIndex} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between px-1">
                              <h4 className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">{layout.tierLabels[tierIndex]}</h4>
                              <Badge variant="outline" className="tabular-nums">{masteredCount(tier)}/{tier.length}</Badge>
                            </div>
                            <div className="flex flex-col gap-1">
                              {tier.map((skill) => skillButton(skill, tierIndex === branch.tiers.length - 1 && branch.tiers.length > 1, accent))}
                            </div>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  </section>
                );
              })}
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        )}

        {layout.loose.length > 0 && (
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">{columns || layout.roots.length ? 'Other skills' : 'Skills'}</CardTitle>
              <CardDescription className="text-xs">Not connected to the tree yet. Add a prerequisite to place them.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-1 p-3 pt-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {layout.loose.map((skill) => skillButton(skill, false))}
            </CardContent>
          </Card>
        )}
      </div>
    </TooltipProvider>
  );
}
