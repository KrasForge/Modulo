import { Button, cn } from '@/ui';
import { describeDifference, type Comparison, type WorktreeState } from './capsule';

/** What became of the working copy of a resumed context. It stays until somebody closes it. */
export interface Resumed {
  slot: number;
  name: string;
  parked: WorktreeState;
  /** Nothing yet, the comparison, or why there is none. */
  result: Comparison | Error | null;
}

const SHOWN = 12;

export function CapsuleNotice({ resumed: { name, parked, result }, onRetry, onClose }: { resumed: Resumed; onRetry: () => void; onClose: () => void }) {
  const failed = result instanceof Error;
  const compared = failed ? null : result;
  const calm = compared?.same === true;
  return (
    <section role={calm || !result ? 'status' : 'alert'} aria-label="Working copy"
      className={cn('z-20 max-h-[40dvh] shrink-0 space-y-2 overflow-y-auto border-b px-4 py-3 text-sm', calm || !result ? 'border-border bg-surface-2' : 'border-warning bg-warning/10')}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-medium">{!result ? `Comparing the working copy of ${name}…`
          : failed ? `The working copy could not be compared: ${result.message}`
            : calm ? `${parked.repository} is as it was parked` : `${parked.repository} has changed since it was parked`}</p>
        {failed && <Button size="sm" className="min-h-11" variant="outline" onClick={onRetry}>Compare again</Button>}
        <Button size="sm" className="min-h-11" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {compared && !calm && <ul className="list-disc pl-5">
        {compared.differences.slice(0, SHOWN).map((one, n) => <li key={n} className="break-all">{describeDifference(one)}</li>)}
        {compared.differences.length > SHOWN && <li>and {compared.differences.length - SHOWN} more</li>}
      </ul>}
      <p className="break-all text-xs text-muted-foreground">
        Parked at {parked.branch ?? 'no branch'} {parked.commit?.slice(0, 10) ?? 'without a commit'}, {parked.changes.length} uncommitted {parked.changes.length === 1 ? 'change' : 'changes'}, digest <code>{parked.changes_sha256}</code>
        {compared && !calm && <>. Now <code>{compared.now.changes_sha256}</code></>}
      </p>
      {parked.next_verification && <p>Next check: <code className="break-all rounded bg-surface-3 px-1.5 py-0.5">{parked.next_verification}</code></p>}
    </section>
  );
}
