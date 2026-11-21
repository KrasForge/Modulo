// The Skill Tree map: root skills on top, one column per branch, tiers of skills inside each column.
// Hovering or focusing a skill highlights everything it needs and everything that builds on it.
import { useMemo, useState, type CSSProperties } from 'react';
import { CheckCircle2, Circle, CircleDot, Lock, PauseCircle } from 'lucide-react';
import { Progress, cn } from '@/ui';
import type { LifeRecord } from './lifeStore';
import { skillBlockers } from './learningTools';
import { skillLineage, skillTreeLayout } from './skillTreeLayout';

const BRANCH_ACCENTS = ['--primary', '--info', '--warning', '--success', '--destructive'];

function StatusIcon({ skill, blocked }: { skill: LifeRecord; blocked: boolean }) {
  const className = 'size-4 shrink-0';
  if (skill.status === 'Mastered') return <CheckCircle2 className={cn(className, 'text-success')} aria-label="Mastered" />;
  if (blocked) return <Lock className={cn(className, 'text-muted-foreground')} aria-label="Prerequisites pending" />;
  if (skill.status === 'Practicing') return <CircleDot className={cn(className, 'text-primary')} aria-label="Practicing" />;
  if (skill.status === 'Paused') return <PauseCircle className={cn(className, 'text-muted-foreground')} aria-label="Paused" />;
  return <Circle className={cn(className, 'text-muted-foreground')} aria-label="Planned" />;
}

function mastered(skills: LifeRecord[]) {
  return skills.filter((skill) => skill.status === 'Mastered').length;
}

export function SkillTreeMap({ skills, onOpen }: { skills: LifeRecord[]; onOpen: (id: string) => void }) {
  const layout = useMemo(() => skillTreeLayout(skills), [skills]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lineage = useMemo(() => focusId ? skillLineage(skills, focusId) : null, [skills, focusId]);
  const dimmed = (id: string) => lineage !== null && !lineage.has(id);

  const node = (skill: LifeRecord, variant: 'root' | 'branch' | 'skill' | 'capstone', accent?: string) => (
    <button
      key={skill.id}
      type="button"
      aria-label={`Open skill ${skill.title}`}
      onClick={() => onOpen(skill.id)}
      onMouseEnter={() => setFocusId(skill.id)}
      onMouseLeave={() => setFocusId(null)}
      onFocus={() => setFocusId(skill.id)}
      onBlur={() => setFocusId(null)}
      className={cn(
        'relative flex w-full min-w-0 items-center gap-2 rounded-md text-left transition-opacity hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        variant === 'skill' && 'px-2 py-1.5 text-sm',
        variant === 'capstone' && 'border border-border bg-surface-2/50 px-2.5 py-2 text-sm font-medium',
        variant === 'branch' && 'px-0 py-0 text-sm font-semibold hover:bg-transparent hover:underline',
        variant === 'root' && 'justify-center px-0 py-0 text-base font-semibold hover:bg-transparent hover:underline',
        dimmed(skill.id) && 'opacity-35',
      )}
      style={accent && variant === 'capstone' ? { borderLeft: `3px solid hsl(var(${accent}))` } : undefined}
    >
      {variant !== 'root' && variant !== 'branch' && <StatusIcon skill={skill} blocked={skillBlockers(skill, skills).length > 0} />}
      <span className={cn('min-w-0', variant === 'root' ? 'text-balance text-center' : 'truncate')} title={skill.title}>{skill.title}</span>
    </button>
  );

  const allBranchSkills = (index: number) => [layout.branches[index].skill, ...layout.branches[index].tiers.flat()];
  const columns = layout.branches.length;

  return (
    <div className="flex flex-col gap-6" aria-label="Skill tree">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />Mastered</span>
        <span className="inline-flex items-center gap-1"><CircleDot className="size-3.5 text-primary" aria-hidden="true" />Practicing</span>
        <span className="inline-flex items-center gap-1"><Circle className="size-3.5" aria-hidden="true" />Planned</span>
        <span className="inline-flex items-center gap-1"><Lock className="size-3.5" aria-hidden="true" />Prerequisites pending</span>
        <span className="ml-auto">Hover a skill to trace what it needs and unlocks.</span>
      </div>

      {layout.roots.length > 0 && (
        <div className="flex flex-col items-center">
          <div className="flex flex-wrap justify-center gap-3">
            {layout.roots.map((root) => (
              <div key={root.id} className={cn('flex max-w-xl flex-col items-center gap-1 rounded-lg border border-primary/50 bg-primary/5 px-6 py-3 shadow-glow transition-opacity', dimmed(root.id) && 'opacity-35')}>
                <span className="text-xxs font-medium uppercase tracking-widest text-primary">Core</span>
                {node(root, 'root')}
                <span className="text-xs tabular-nums text-muted-foreground">{mastered(skills)} of {skills.length} skills mastered</span>
              </div>
            ))}
          </div>
          {columns > 0 && <span className="h-6 w-px bg-border-strong" aria-hidden="true" />}
        </div>
      )}

      {columns > 0 && (
        <div className="-mt-6 overflow-x-auto pb-2">
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(13.5rem, 1fr))` } as CSSProperties}>
            {layout.branches.map((branch, index) => {
              const accent = BRANCH_ACCENTS[index % BRANCH_ACCENTS.length];
              const members = allBranchSkills(index);
              const done = mastered(members);
              return (
                <section key={branch.skill.id} className="relative flex min-w-0 flex-col pt-6" aria-label={branch.skill.title}>
                  {layout.roots.length > 0 && <>
                    {columns > 1 && <span className={cn('absolute top-0 h-px bg-border-strong', index === 0 ? 'left-1/2 -right-2' : index === columns - 1 ? '-left-2 right-1/2' : '-inset-x-2')} aria-hidden="true" />}
                    <span className="absolute left-1/2 top-0 h-6 w-px bg-border-strong" aria-hidden="true" />
                  </>}
                  <div className="flex flex-1 flex-col gap-3 rounded-lg border border-border bg-card p-3" style={{ borderTop: `3px solid hsl(var(${accent}))` }}>
                    <header className={cn('flex flex-col gap-1.5 transition-opacity', dimmed(branch.skill.id) && 'opacity-35')}>
                      {node(branch.skill, 'branch')}
                      <div className="flex items-center gap-2">
                        <Progress value={members.length ? (done / members.length) * 100 : 0} className="h-1.5" aria-label={`${done} of ${members.length} mastered in ${branch.skill.title}`} />
                        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{done}/{members.length}</span>
                      </div>
                    </header>
                    {branch.tiers.map((tier, tierIndex) => tier.length > 0 && (
                      <div key={tierIndex} className="flex flex-col gap-1">
                        <h4 className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">{layout.tierLabels[tierIndex]}</h4>
                        <ul className="ml-2 flex flex-col gap-0.5 border-l border-border-strong">
                          {tier.map((skill) => (
                            <li key={skill.id} className="relative pl-3">
                              <span className="absolute left-0 top-1/2 h-px w-2.5 bg-border-strong" aria-hidden="true" />
                              {node(skill, tierIndex === branch.tiers.length - 1 && branch.tiers.length > 1 ? 'capstone' : 'skill', accent)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {layout.loose.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Other skills">
          <h4 className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">{columns || layout.roots.length ? 'Other skills' : 'Skills'}</h4>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {layout.loose.map((skill) => <div key={skill.id} className="rounded-md border border-border bg-card">{node(skill, 'skill')}</div>)}
          </div>
        </section>
      )}
    </div>
  );
}
