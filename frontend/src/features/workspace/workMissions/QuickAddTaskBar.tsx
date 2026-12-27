import { useMemo, useState } from 'react';
import { CornerDownLeft, Sparkles, X } from 'lucide-react';
import { Button, Input } from '@/ui';
import type { MissionEntityV1 } from './workMissionsModel';
import { parseQuickAddTokens, type ParsedQuickAddTask } from './workMissionsV2Helpers';

export interface QuickAddTaskBarProps {
  missions: readonly MissionEntityV1[];
  defaultMissionId: string;
  suggestedFreeSlot: string;
  onSubmit: (parsed: ParsedQuickAddTask) => void;
  onClose: () => void;
}

/**
 * Token-Parsed Inline Quick-Add Bar (`n`, PR #165 §4.1).
 * Supports `@M-14`, `~45m`, `09:30-10:30`, `!crit`/`!high`/`!low`, `dep:ID`, `/workflow`, and `sub: A; B`.
 */
export function QuickAddTaskBar({
  missions,
  defaultMissionId,
  suggestedFreeSlot,
  onSubmit,
  onClose,
}: QuickAddTaskBarProps) {
  const [raw, setRaw] = useState('');

  const parsed = useMemo(
    () => parseQuickAddTokens(raw, defaultMissionId, suggestedFreeSlot),
    [raw, defaultMissionId, suggestedFreeSlot],
  );

  const appendToken = (token: string) => {
    setRaw((prev) => (prev.trim() ? `${prev.trim()} ${token}` : `${token} `));
  };

  return (
    <form
      data-testid="quick-add-task-bar"
      onSubmit={(e) => {
        e.preventDefault();
        if (!raw.trim()) return;
        onSubmit(parsed);
        setRaw('');
        onClose();
      }}
      className="space-y-2.5 rounded-xl border border-primary/40 bg-surface/70 p-3.5 shadow-sm"
    >
      <div className="flex items-center gap-2">
        <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <Input
          autoFocus
          data-testid="quick-add-task-input"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder={`Add task… e.g. Verify guard chain @${defaultMissionId} ~45m ${suggestedFreeSlot}-${suggestedFreeSlot} !high /implement sub: A; B`}
          aria-label="Quick add task with tokens"
          className="h-8 flex-1 border-border/70 bg-background text-xs"
        />
        <Button type="submit" size="sm" className="h-8 gap-1 px-2.5 text-xs">
          <span>Add</span>
          <CornerDownLeft className="size-3" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Close quick add"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {/* Live parsed token preview + 1-click suggestion chips */}
      <div className="flex flex-wrap items-center gap-1.5 text-xxs">
        <span className="rounded-md bg-surface-2 px-2 py-0.5 font-medium text-foreground">
          @{parsed.missionId}
        </span>
        <span className="rounded-md bg-surface-2 px-2 py-0.5 tabular-nums text-muted-foreground">
          {parsed.unscheduled ? `Unscheduled · ~${parsed.durationMin}m` : `${parsed.startHhmm} · ${parsed.durationMin}m`}
        </span>
        <span className="rounded-md bg-surface-2 px-2 py-0.5 text-muted-foreground">
          P{parsed.priority} · {parsed.energy}
        </span>
        {parsed.workflowHint && (
          <span className="rounded-md bg-primary/15 px-2 py-0.5 font-mono text-primary">
            {parsed.workflowHint}
          </span>
        )}
        {parsed.blockedBy.map((dep) => (
          <span key={dep} className="rounded-md bg-warning/15 px-2 py-0.5 font-mono text-warning">
            dep:{dep}
          </span>
        ))}
        {parsed.subtasks.length > 0 && (
          <span className="rounded-md bg-success/15 px-2 py-0.5 text-success">
            +{parsed.subtasks.length} subtask{parsed.subtasks.length === 1 ? '' : 's'}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const [h, m] = suggestedFreeSlot.split(':').map(Number);
              const endTotal = (h || 9) * 60 + (m || 0) + 45;
              const endStr = `${String(Math.floor(endTotal / 60)).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`;
              appendToken(`${suggestedFreeSlot}-${endStr}`);
            }}
            className="rounded-md border border-border/80 bg-background px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            Next free 45m ({suggestedFreeSlot})
          </button>
          {missions.slice(0, 2).map((m) => (
            <button
              key={m.mission_id}
              type="button"
              onClick={() => appendToken(`@${m.mission_id}`)}
              className="rounded-md border border-border/80 bg-background px-1.5 py-0.5 font-mono text-muted-foreground transition-colors hover:text-foreground"
            >
              @{m.mission_id}
            </button>
          ))}
          <button
            type="button"
            onClick={() => appendToken('/implement')}
            className="rounded-md border border-border/80 bg-background px-1.5 py-0.5 font-mono text-muted-foreground transition-colors hover:text-foreground"
          >
            /implement
          </button>
          <button
            type="button"
            onClick={() => appendToken('!high')}
            className="rounded-md border border-border/80 bg-background px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            !high
          </button>
        </div>
      </div>
    </form>
  );
}
