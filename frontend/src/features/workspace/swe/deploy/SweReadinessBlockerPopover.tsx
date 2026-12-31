import { AlertTriangle, ArrowUpRight, FileText, GitFork } from 'lucide-react';
import { Button } from '@/ui';
import type { BlockedPackage } from './sweDeployApi';

const REASON_LABELS: Record<string, string> = {
  uphill: 'Still uphill (< 50%)',
  missing_ears: 'Missing EARS clause',
  open_questions: 'Open questions remain',
  dsm_cycle: 'DSM circular coupling',
};

export function SweReadinessBlockerPopover({
  blocked,
  onJumpToPackage,
  onMoveToCrest,
  onInspectDsm,
}: {
  blocked: readonly BlockedPackage[];
  onJumpToPackage?: (packageId: string) => void;
  onMoveToCrest?: (packageId: string) => void;
  onInspectDsm?: () => void;
}) {
  if (!blocked.length) {
    return <p className="text-xs text-muted-foreground">All packages in scope are ready for deployment.</p>;
  }
  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center gap-1.5 font-medium text-foreground">
        <AlertTriangle className="size-3.5 text-warning" aria-hidden="true" />
        <span>{blocked.length} package{blocked.length === 1 ? '' : 's'} held back</span>
      </div>
      <p className="text-muted-foreground">
        Resolve uphill uncertainty, add EARS acceptance clauses, or break circular module dependencies before launching a wave.
      </p>
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {blocked.map((item) => {
          const isUphill = item.reasons.includes('uphill');
          const isMissingEars = item.reasons.includes('missing_ears');
          const isCyclic = item.reasons.includes('dsm_cycle');
          return (
            <li key={item.package_id} className="space-y-1.5 p-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium text-foreground">
                  {item.wbs_code} {item.title}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{item.hill_position_pct}%</span>
              </div>
              <p className="text-muted-foreground">
                {item.reasons.map((r) => REASON_LABELS[r] ?? r).join(' · ')}
                {item.cycle_modules.length > 0 ? ` (${item.cycle_modules.join(' ⇄ ')})` : ''}
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {isUphill && !isMissingEars && !item.reasons.includes('open_questions') && onMoveToCrest && (
                  <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => onMoveToCrest(item.package_id)}>
                    <ArrowUpRight className="mr-1 size-3" aria-hidden="true" />
                    Move to crest
                  </Button>
                )}
                {(isMissingEars || item.reasons.includes('open_questions') || isUphill) && onJumpToPackage && (
                  <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => onJumpToPackage(item.package_id)}>
                    <FileText className="mr-1 size-3" aria-hidden="true" />
                    {isMissingEars ? 'Add EARS clause' : 'Open package'}
                  </Button>
                )}
                {isCyclic && onInspectDsm && (
                  <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onInspectDsm}>
                    <GitFork className="mr-1 size-3" aria-hidden="true" />
                    Inspect DSM cycle
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
