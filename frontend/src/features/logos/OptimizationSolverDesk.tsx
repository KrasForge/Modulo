import { useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from '@/ui';
import {
  OPTIMIZATION_SOLVER_DESK_PLUGIN_ID,
  OPTIMIZATION_SOLVER_DESK_PLUGIN_NUMBER,
  rankBlockersPreview,
  UNIFIED_TRIAGE_QUEUE_PLUGIN_ID,
  UNIFIED_TRIAGE_QUEUE_PLUGIN_NUMBER,
  type BlockerQueueItem,
  type BlockerRankingResult,
  type OptimizationModelSpec,
  type OptimizationSolutionReceipt,
} from './logosContracts';

export interface OptimizationSolverDeskProps {
  label?: string;
  model: OptimizationModelSpec;
  solution?: OptimizationSolutionReceipt | null;
  onSolve?: (model: OptimizationModelSpec) => void;
  blockerItems?: BlockerQueueItem[];
  availableTriageHours?: number | null;
  blockerResult?: BlockerRankingResult | null;
  onRankBlockers?: (items: BlockerQueueItem[]) => void;
  defaultTab?: 'solver' | 'blockers';
  activeTab?: 'solver' | 'blockers';
  className?: string;
}

/**
 * `#100` `data_science.optimization_solver_desk` (`LOGOS-227`, HiGHS 1.16.1 LP/MILP/QP solver
 * with cgroup-pinned thread bounds) paired with `#043` `inbox.unified_triage_queue` (`LOGOS-226`,
 * Clingo ASP blocker ranker & minimal `UNSAT` conflict core inspector).
 */
export function OptimizationSolverDesk({
  label = 'Optimization Solver Desk (#100) & Blocker Ranker (#043)',
  model,
  solution,
  onSolve,
  blockerItems = [],
  availableTriageHours,
  blockerResult,
  onRankBlockers,
  defaultTab = 'solver',
  activeTab,
  className,
}: OptimizationSolverDeskProps) {
  const [internalTab, setInternalTab] = useState<'solver' | 'blockers'>(defaultTab);
  const currentTab = activeTab ?? internalTab;
  const [localBlockerResult, setLocalBlockerResult] = useState<BlockerRankingResult | null>(null);
  const activeBlockerResult = blockerResult ?? localBlockerResult;

  const effectiveThreads =
    solution?.effective_threads ?? Math.min(Math.max(1, model.requested_threads), Math.max(1, model.cgroup_cpu_quota));
  const threadClamped =
    solution?.thread_bound_clamped ?? model.requested_threads > model.cgroup_cpu_quota;

  const handleRankBlockers = () => {
    if (onRankBlockers) {
      onRankBlockers(blockerItems);
    } else {
      setLocalBlockerResult(rankBlockersPreview(blockerItems, availableTriageHours));
    }
  };

  return (
    <section
      aria-label={label}
      data-testid="optimization-solver-desk"
      data-plugin-id={OPTIMIZATION_SOLVER_DESK_PLUGIN_ID}
      data-plugin-number={OPTIMIZATION_SOLVER_DESK_PLUGIN_NUMBER}
      data-storage="stateless_projector"
      data-db-writes="0"
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" className="font-mono text-[11px]">
            stateless_projector · 0 DB writes
          </Badge>
          <Badge variant="secondary" data-testid="solver-thread-badge" className="font-mono text-[11px]">
            HiGHS 1.16.1 · threads={effectiveThreads}/{model.cgroup_cpu_quota}
            {threadClamped ? ' (cgroup-clamped)' : ''}
          </Badge>
        </div>
        <span className="font-mono text-muted-foreground">
          {model.model_id} · {model.problem_type} ({model.sense})
        </span>
      </div>

      <Tabs
        value={currentTab}
        onValueChange={(value) => setInternalTab(value as 'solver' | 'blockers')}
        className="space-y-3"
      >
        <TabsList>
          <TabsTrigger value="solver" data-testid="tab-highs-solver">
            HiGHS LP/MILP/QP (#100)
          </TabsTrigger>
          <TabsTrigger value="blockers" data-testid="tab-clingo-blockers">
            Clingo Blocker Ranker (#043)
          </TabsTrigger>
        </TabsList>

        <TabsContent value="solver" className="space-y-3">
          <div className="rounded-md border border-border bg-background/70 p-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wide text-muted-foreground">
                Formulation ({model.variables.length} vars · {model.constraints.length} constraints)
              </span>
              {onSolve && (
                <Button
                  type="button"
                  size="sm"
                  data-testid="solver-run-button"
                  onClick={() => onSolve(model)}
                >
                  Run HiGHS Solve
                </Button>
              )}
            </div>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <div>
                <div className="font-semibold text-muted-foreground">Decision Variables</div>
                <ul data-testid="solver-variables-list" className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {model.variables.map((v) => (
                    <li key={v.name}>
                      {v.name} ∈ [{v.lower_bound}, {v.upper_bound ?? '+∞'}]
                      {v.integer ? ' ℤ' : ' ℝ'} · c={v.objective_coeff}
                      {v.quadratic_coeff ? ` · q=${v.quadratic_coeff}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-muted-foreground">Linear Constraints</div>
                <ul data-testid="solver-constraints-list" className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {model.constraints.map((c) => (
                    <li key={c.name}>
                      {c.name}:{' '}
                      {Object.entries(c.coefficients)
                        .map(([k, val]) => `${val}*${k}`)
                        .join(' + ')}{' '}
                      {c.relation} {c.rhs}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {solution && (
            <div
              data-testid="solver-solution-panel"
              className="space-y-2 rounded-md border border-border bg-background/70 p-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={solution.verdict === 'OPTIMAL_SAT' ? 'secondary' : 'destructive'}
                    data-testid="solver-verdict-badge"
                    className="font-mono text-[11px]"
                  >
                    {solution.verdict}
                  </Badge>
                  {solution.objective_value !== null && (
                    <span data-testid="solver-objective-value" className="font-mono font-semibold text-foreground">
                      Objective = {solution.objective_value}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  solver={solution.solver}
                </span>
              </div>

              {solution.verdict === 'UNSAT' && solution.unsat_core_atoms && solution.unsat_core_atoms.length > 0 && (
                <Alert variant="destructive" data-testid="solver-unsat-alert">
                  <AlertTitle className="font-mono text-xs">UNSAT Conflict Core</AlertTitle>
                  <AlertDescription className="font-mono text-[11px]">
                    {solution.unsat_core_atoms.join(', ')}
                  </AlertDescription>
                </Alert>
              )}

              {solution.verdict === 'OPTIMAL_SAT' && (
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <div className="font-semibold text-muted-foreground">Primal Variables</div>
                    <ul data-testid="solver-primal-list" className="mt-1 space-y-0.5 font-mono text-[11px]">
                      {Object.entries(solution.primal_variables).map(([name, value]) => (
                        <li key={name} className="flex justify-between">
                          <span>{name}</span>
                          <span>{value}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-muted-foreground">Dual Shadow Prices</div>
                    <ul data-testid="solver-shadow-prices" className="mt-1 space-y-0.5 font-mono text-[11px]">
                      {Object.entries(solution.shadow_prices).map(([name, value]) => (
                        <li key={name} className="flex justify-between">
                          <span>{name}</span>
                          <span>{value}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent
          value="blockers"
          data-testid="clingo-blocker-ranker"
          data-plugin-id={UNIFIED_TRIAGE_QUEUE_PLUGIN_ID}
          data-plugin-number={UNIFIED_TRIAGE_QUEUE_PLUGIN_NUMBER}
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-muted-foreground">
              Clingo ASP Triage Queue ({blockerItems.length} item(s)
              {availableTriageHours != null ? ` · budget=${availableTriageHours}h` : ''})
            </span>
            <Button
              type="button"
              size="sm"
              data-testid="rank-blockers-button"
              onClick={handleRankBlockers}
            >
              Rank Blockers (Clingo)
            </Button>
          </div>

          {activeBlockerResult && (
            <div data-testid="blocker-ranking-result" className="space-y-2 text-xs">
              <div className="flex items-center gap-2">
                <Badge
                  variant={activeBlockerResult.status === 'OPTIMAL_SAT' ? 'secondary' : 'destructive'}
                  data-testid="blocker-status-badge"
                  className="font-mono text-[11px]"
                >
                  {activeBlockerResult.status}
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">
                  solver={activeBlockerResult.solver}
                </span>
              </div>

              {activeBlockerResult.status === 'UNSAT' ? (
                <Alert variant="destructive" data-testid="blocker-unsat-core-alert">
                  <AlertTitle className="font-mono text-xs">
                    UNSAT Blocker Conflict Core (SAB-LOGOS-05)
                  </AlertTitle>
                  <AlertDescription className="space-y-1 text-xs">
                    {activeBlockerResult.summary && <p>{activeBlockerResult.summary}</p>}
                    <ul data-testid="blocker-unsat-core-atoms" className="list-disc pl-4 font-mono text-[11px]">
                      {activeBlockerResult.unsat_core_atoms.map((atom) => (
                        <li key={atom}>{atom}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : (
                <ol data-testid="blocker-ordered-queue" className="space-y-1.5">
                  {activeBlockerResult.ordered_queue.map((entry) => (
                    <li
                      key={entry.item_id}
                      data-testid={`blocker-rank-${entry.rank}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background/70 px-2.5 py-1.5"
                    >
                      <div>
                        <span className="font-mono font-semibold text-foreground">
                          #{entry.rank} {entry.item_id}
                        </span>{' '}
                        <span className="text-foreground">{entry.title}</span>
                        {entry.blocked_by.length > 0 && (
                          <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                            after: [{entry.blocked_by.join(', ')}]
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                        <span>unblocks={entry.transitive_unblocks_count}</span>
                        {entry.deadline_hours !== null && <span>due={entry.deadline_hours}h</span>}
                        <span>score={entry.effective_priority_score}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
