import { useState } from 'react';
import { AlertTriangle, MessageSquarePlus, Send, Trash2 } from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import type { LineSteeringComment, ReviewerGateCard } from './workMissionsModel';

export interface SteerableGateDiffProps {
  gate: ReviewerGateCard;
  driftObservedSha256?: string;
  onSubmitSteeringComments: (
    gateId: string,
    comments: LineSteeringComment[],
    summary: string,
  ) => void;
}

/**
 * Interactive Line-Anchored Diff & Visual `409 ArtifactDrift` Comparison (`PR #166`, §4.3, `SAB-UI-04`).
 * - Clicking any diff line attaches a structured `file:line` comment.
 * - On `409 ArtifactDrift`, renders side-by-side Reviewed Digest vs. Current Disk Digest diff.
 */
export function SteerableGateDiff({
  gate,
  driftObservedSha256,
  onSubmitSteeringComments,
}: SteerableGateDiffProps) {
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [draftComment, setDraftComment] = useState('');
  const [comments, setComments] = useState<LineSteeringComment[]>(gate.line_comments ?? []);

  const lines = gate.diff_preview.split('\n');
  const previousLines = gate.previous_diff_preview?.split('\n') ?? null;
  const hasDriftView = Boolean(driftObservedSha256 || previousLines);

  const addComment = () => {
    if (selectedLine === null || !draftComment.trim()) return;
    setComments((prev) => [
      ...prev,
      {
        id: `lc-${Date.now()}`,
        file: gate.artifact_ref,
        line: selectedLine,
        comment: draftComment.trim(),
      },
    ]);
    setDraftComment('');
    setSelectedLine(null);
  };

  return (
    <div data-testid="steerable-gate-diff" className="space-y-2.5 text-xs">
      {/* Side-by-Side 409 ArtifactDrift Diff (`SAB-UI-04`) */}
      {hasDriftView && (
        <div
          data-testid="artifact-drift-diff-viewer"
          className="space-y-2 rounded-lg border border-destructive/50 bg-destructive/5 p-2.5"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>409 ArtifactDrift — Reviewed vs. Current Disk Digest</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded border border-border bg-background p-2">
              <div className="mb-1 font-mono text-xxs text-muted-foreground">
                Reviewed ({gate.artifact_sha256.slice(0, 12)}…)
              </div>
              <pre className="max-h-32 overflow-auto font-mono text-[10px] leading-relaxed text-muted-foreground">
                {(previousLines ?? lines).join('\n')}
              </pre>
            </div>
            <div className="rounded border border-destructive/40 bg-background p-2">
              <div className="mb-1 font-mono text-xxs text-destructive">
                Disk ({(driftObservedSha256 ?? gate.current_artifact_sha256).slice(0, 12)}…)
              </div>
              <pre className="max-h-32 overflow-auto font-mono text-[10px] leading-relaxed text-foreground">
                {lines.join('\n')}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Line-Clickable Syntax-Tinted Diff */}
      <div className="overflow-hidden rounded-lg border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border/70 bg-surface/60 px-2.5 py-1 text-xxs text-muted-foreground">
          <span className="truncate font-mono">{gate.artifact_ref}</span>
          <span>Click any line to attach comment</span>
        </div>
        <div className="max-h-48 overflow-auto font-mono text-[11px] leading-5">
          {lines.map((line, idx) => {
            const lineNum = idx + 1;
            const isAdd = line.startsWith('+') && !line.startsWith('+++');
            const isDel = line.startsWith('-') && !line.startsWith('---');
            const lineHasComment = comments.some((c) => c.line === lineNum);
            return (
              <button
                key={lineNum}
                type="button"
                data-testid={`diff-line-${lineNum}`}
                onClick={() => setSelectedLine(lineNum)}
                className={cn(
                  'flex w-full items-start gap-2 px-2 py-0.5 text-left transition-colors hover:bg-primary/10',
                  isAdd && 'bg-success/10 text-success',
                  isDel && 'bg-destructive/10 text-destructive',
                  selectedLine === lineNum && 'bg-primary/15 ring-1 ring-inset ring-primary/40',
                )}
              >
                <span className="w-6 shrink-0 select-none text-right text-xxs text-muted-foreground/70">
                  {lineNum}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{line || ' '}</span>
                {lineHasComment && (
                  <MessageSquarePlus className="mt-0.5 size-3 shrink-0 text-primary" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Line Comment Composer */}
      {selectedLine !== null && (
        <div className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2">
          <span className="shrink-0 font-mono text-xxs font-medium text-primary">
            L{selectedLine}
          </span>
          <Input
            autoFocus
            data-testid="line-comment-input"
            value={draftComment}
            onChange={(e) => setDraftComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addComment();
              }
            }}
            placeholder={`Add steering note for ${gate.artifact_ref}:L${selectedLine}…`}
            className="h-7 flex-1 bg-background text-xs"
          />
          <Button type="button" size="sm" onClick={addComment} className="h-7 px-2 text-xxs">
            Add
          </Button>
        </div>
      )}

      {/* Staged Line Comments + Send to Praxis */}
      {comments.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-border bg-surface/50 p-2.5">
          <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
            Anchored Steering Comments ({comments.length})
          </div>
          {comments.map((c) => (
            <div
              key={c.id}
              className="flex items-start justify-between gap-2 rounded bg-background px-2 py-1 text-xxs"
            >
              <div className="min-w-0">
                <span className="font-mono font-medium text-primary">
                  {c.file}:L{c.line}
                </span>{' '}
                <span className="text-foreground">{c.comment}</span>
              </div>
              <button
                type="button"
                aria-label="Remove comment"
                onClick={() => setComments((prev) => prev.filter((x) => x.id !== c.id))}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-3" />
              </button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="submit-line-steering-btn"
            onClick={() => {
              const summary = comments
                .map((c) => `${c.file}:L${c.line} — "${c.comment}"`)
                .join('; ');
              onSubmitSteeringComments(gate.id, comments, summary);
            }}
            className="h-7 w-full gap-1.5 text-xxs"
          >
            <Send className="size-3" />
            <span>Request changes &amp; resume Praxis ({comments.length})</span>
          </Button>
        </div>
      )}
    </div>
  );
}
