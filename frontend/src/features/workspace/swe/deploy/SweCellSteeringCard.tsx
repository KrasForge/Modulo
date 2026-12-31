import { useRef, useState } from 'react';
import { OctagonX, Pause, Play, RotateCw, Send } from 'lucide-react';
import { Badge, Button, Input } from '@/ui';
import { Panel } from '../../viewkit';
import type { DeploymentCell, DeploymentRun, SteerAction } from './sweDeployApi';

export function SweCellSteeringCard({
  run,
  cell,
  busy,
  onSteer,
}: {
  run: DeploymentRun;
  cell: DeploymentCell;
  busy: boolean;
  onSteer: (action: SteerAction, note?: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const isPaused = cell.status === 'paused' || cell.status === 'quota_parked';
  const isTerminal = cell.status === 'aborted' || cell.status === 'pr_ready';

  return (
    <Panel title={`Active cell · Wave ${cell.wave_index + 1}`}>
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{cell.status.replace('_', ' ')}</Badge>
          <Badge variant="outline">{cell.pool_assigned}</Badge>
          {cell.pr_number && <Badge variant="outline">PR #{cell.pr_number}</Badge>}
        </div>

        <div className="space-y-1 text-muted-foreground">
          <p className="truncate">
            Branch: <code className="rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">{cell.worktree_branch}</code>
          </p>
          <p className="truncate">
            Base: <code className="rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">{cell.parent_branch}</code>
          </p>
          <p className="truncate">
            Receipt: <code className="text-[11px] text-foreground">{run.approval_receipt_id}</code>
          </p>
        </div>

        {!isTerminal && (
          <>
            <form
              className="flex gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!note.trim()) return;
                void onSteer('inject_note', note.trim()).then(() => setNote(''));
              }}
            >
              <Input
                ref={inputRef}
                aria-label="Steer agent"
                placeholder="Inject steering instruction…"
                value={note}
                maxLength={500}
                className="h-8 text-xs"
                onChange={(e) => setNote(e.target.value)}
              />
              <Button type="submit" size="sm" variant="outline" disabled={busy || !note.trim()}>
                <Send className="size-3.5" aria-hidden="true" />
              </Button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {isPaused ? (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void onSteer('resume', 'Resumed from inspector')}>
                  <Play className="mr-1 size-3.5" aria-hidden="true" />
                  Resume
                </Button>
              ) : (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void onSteer('pause', 'Paused from inspector')}>
                  <Pause className="mr-1 size-3.5" aria-hidden="true" />
                  Pause
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void onSteer('retry_verify', 'Retry verification funnel')}>
                <RotateCw className="mr-1 size-3.5" aria-hidden="true" />
                Retry verification
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void onSteer('abort_and_bundle', 'Aborted and bundled evidence')}>
                <OctagonX className="mr-1 size-3.5 text-destructive" aria-hidden="true" />
                Abort &amp; bundle
              </Button>
            </div>
          </>
        )}

        {cell.steering_notes_json.length > 0 && (
          <div className="space-y-1 border-t border-border pt-2">
            <p className="font-medium text-foreground">Steering log</p>
            <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-muted-foreground">
              {cell.steering_notes_json.slice(-5).map((entry, idx) => (
                <li key={`${entry.at}-${idx}`}>
                  <span className="font-medium text-foreground">{entry.action}</span>
                  {entry.note ? `: ${entry.note}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}
