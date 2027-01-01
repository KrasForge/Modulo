import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, MessageSquareWarning, OctagonX, Pause, Play, RotateCw, Send } from 'lucide-react';
import { Badge, Button, Input, Textarea } from '@/ui';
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
  const [revOpen, setRevOpen] = useState(false);
  const [revAnchor, setRevAnchor] = useState('');
  const [revComment, setRevComment] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const revRef = useRef<HTMLTextAreaElement>(null);

  const isPaused = cell.status === 'paused' || cell.status === 'quota_parked';
  const isArbitration = cell.status === 'pr_ready';
  const isTerminal = cell.status === 'aborted' || cell.status === 'merged';

  // Keyboard shortcuts (Spec §6.2):
  // - `i` focuses inline Steer agent input when running/paused
  // - `s` signs #048 arbitration when pr_ready
  // - `Shift+R` opens line-anchored Request Changes composer when pr_ready
  useEffect(() => {
    if (isTerminal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;

      if (!event.shiftKey && event.key === 'i' && !isArbitration) {
        event.preventDefault();
        inputRef.current?.focus();
      } else if (isArbitration && event.shiftKey && event.key === 'R') {
        event.preventDefault();
        setRevOpen(true);
        setTimeout(() => revRef.current?.focus(), 0);
      } else if (isArbitration && !event.shiftKey && event.key === 's' && !busy) {
        event.preventDefault();
        void onSteer('sign_arbitration', 'Signed inline #048 diff arbitration');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTerminal, isArbitration, busy, onSteer]);

  return (
    <Panel title={isArbitration ? `Arbitration (#048) · Wave ${cell.wave_index + 1}` : `Active cell · Wave ${cell.wave_index + 1}`}>
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={isArbitration ? 'default' : 'secondary'}>
            ◈ {isArbitration ? 'Arbitration (#048)' : cell.status.replace('_', ' ')}
          </Badge>
          <Badge variant="outline">{cell.pool_assigned}</Badge>
          {cell.mutant_kill_pct != null && (
            <Badge variant="outline">Mutants {Math.round(cell.mutant_kill_pct)}%</Badge>
          )}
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
            Receipt: <code className="text-[11px] text-foreground">{cell.arbitration_receipt_id ?? run.approval_receipt_id}</code>
          </p>
          {cell.diff_sha256 && (
            <p className="truncate">
              Diff: <code className="text-[11px] text-foreground">{cell.diff_sha256.slice(0, 12)}…</code>
            </p>
          )}
          {cell.status === 'quota_parked' && cell.parked_until_utc && (
            <p className="text-warning">
              Quota parked until {new Date(cell.parked_until_utc).toLocaleTimeString()} (20% interactive reserve protected)
            </p>
          )}
        </div>

        {/* Inline #048 Diff Arbitration Controls (Spec §4.3) */}
        {isArbitration && (
          <div className="space-y-2 border-t border-border pt-2">
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void onSteer('sign_arbitration', 'Signed inline #048 diff arbitration')}
                title="Sign #048 diff arbitration & merge (s)"
              >
                <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" />
                Sign &amp; merge (#048) [s]
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setRevOpen((prev) => !prev)}
                title="Attach line-anchored revision comments (Shift+R)"
              >
                <MessageSquareWarning className="mr-1 size-3.5" aria-hidden="true" />
                Request changes [Shift+R]
              </Button>
            </div>
            {revOpen && (
              <form
                className="space-y-1.5 rounded-md border border-border bg-muted/20 p-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!revComment.trim()) return;
                  const payload = revAnchor.trim()
                    ? `${revAnchor.trim()} — ${revComment.trim()}`
                    : revComment.trim();
                  void onSteer('request_changes', payload).then(() => {
                    setRevAnchor('');
                    setRevComment('');
                    setRevOpen(false);
                  });
                }}
              >
                <Input
                  aria-label="Line anchor"
                  placeholder="file:line (optional, e.g. src/governor.rs:42)"
                  value={revAnchor}
                  maxLength={120}
                  className="h-7 font-mono text-[11px]"
                  onChange={(e) => setRevAnchor(e.target.value)}
                />
                <Textarea
                  ref={revRef}
                  aria-label="Revision comment"
                  rows={2}
                  placeholder="Line-anchored revision instruction to resume cell…"
                  value={revComment}
                  maxLength={500}
                  className="min-h-0 text-xs"
                  onChange={(e) => setRevComment(e.target.value)}
                />
                <div className="flex justify-end gap-1.5">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setRevOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="outline" disabled={busy || !revComment.trim()}>
                    Send &amp; resume cell
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Active / Paused Mid-Flight Steering Controls (Spec §4.2) */}
        {!isTerminal && !isArbitration && (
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
                placeholder="Inject steering instruction (i)…"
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
