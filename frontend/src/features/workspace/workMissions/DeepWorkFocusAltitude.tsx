import { useEffect, useState } from 'react';
import {
  BellOff,
  Check,
  Coffee,
  Columns2,
  GitCommitHorizontal,
  Pause,
  Play,
  Plus,
  X,
} from 'lucide-react';
import { Button, Checkbox, Input, Textarea, cn } from '@/ui';
import {
  type CustodyEnclave,
  type DistractionEntry,
  type HumanTaskItem,
  type MissionEntityV1,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';
import {
  FocusReferencePane,
  type ExtractedReferenceSpan,
} from './FocusReferencePane';

export interface DeepWorkFocusAltitudeProps {
  activeEnclave: CustodyEnclave;
  focusedTask: HumanTaskItem | null;
  activeMission: MissionEntityV1 | null;
  distractionOpen: boolean;
  recentDistractions: DistractionEntry[];
  onToggleDistractionPopover: (open: boolean) => void;
  onUpdateTaskSpec: (taskId: string, markdown: string) => void;
  onUpdateMissionCharter: (missionId: string, markdown: string) => void;
  onToggleSubtask?: (taskId: string, subtaskId: string) => void;
  onAddSubtask?: (taskId: string, title: string, citationRef?: string) => void;
  onExtractDecisionFinding?: (missionId: string, span: ExtractedReferenceSpan) => void;
  onLogDistraction: (fiveWordCause: string) => void;
  onCompleteFocusBlock: (elapsedMinutes: number, commitRef?: string) => void;
  onOpenQuickCapture: () => void;
  onExitFocus: () => void;
}

const ULTRADIAN_SECONDS = 90 * 60;
const ERGONOMIC_BREAK_SECONDS = 5 * 60;

/**
 * Adaptive Split-Pane Focus Craft Studio (`PR #167`, §4.4).
 * - `Ctrl/Cmd+\` toggles Single-Column Composer <-> 50/50 Reference + Synthesis Split Pane
 * - `Ctrl/Cmd+Shift+T` extracts selected reference span into a Subtask
 * - `Ctrl/Cmd+Shift+F` extracts selected reference span into a citation-anchored Decision/Finding
 * - `Finish` logs elapsed minutes, links bound git branch commit, and offers #145 break countdown
 */
export function DeepWorkFocusAltitude({
  activeEnclave,
  focusedTask,
  activeMission,
  distractionOpen,
  recentDistractions,
  onToggleDistractionPopover,
  onUpdateTaskSpec,
  onUpdateMissionCharter,
  onToggleSubtask,
  onAddSubtask,
  onExtractDecisionFinding,
  onLogDistraction,
  onCompleteFocusBlock,
  onOpenQuickCapture,
  onExitFocus,
}: DeepWorkFocusAltitudeProps) {
  const [splitPane, setSplitPane] = useState(true);
  const [remainingSec, setRemainingSec] = useState<number>(
    focusedTask ? Math.max(15 * 60, focusedTask.duration_min * 60) : ULTRADIAN_SECONDS,
  );
  const [running, setRunning] = useState(true);
  const [distractionCause, setDistractionCause] = useState('');
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [selectedSpan, setSelectedSpan] = useState<ExtractedReferenceSpan | null>(null);
  const [extractionToast, setExtractionToast] = useState<string | null>(null);
  const [breakCountdownSec, setBreakCountdownSec] = useState<number | null>(null);
  const [sessionCommitRef, setSessionCommitRef] = useState('');

  useEffect(() => {
    setRemainingSec(
      focusedTask ? Math.max(15 * 60, focusedTask.duration_min * 60) : ULTRADIAN_SECONDS,
    );
  // Only another task restarts the clock; a change to this one's estimate must not.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedTask?.id]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setRemainingSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (breakCountdownSec === null || breakCountdownSec <= 0) return;
    const timer = window.setInterval(() => {
      setBreakCountdownSec((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [breakCountdownSec]);

  const handleExtractSubtask = (span: ExtractedReferenceSpan) => {
    const title = span.quote.slice(0, 88);
    if (focusedTask && onAddSubtask) {
      onAddSubtask(focusedTask.id, title, `${span.sourceLabel} (${span.citationSha256})`);
    }
    setExtractionToast(`Added subtask anchored to ${span.citationSha256.slice(0, 14)}…`);
  };

  const handleExtractFinding = (span: ExtractedReferenceSpan) => {
    if (activeMission && onExtractDecisionFinding) {
      onExtractDecisionFinding(activeMission.mission_id, span);
    }
    setExtractionToast(
      `Saved ${span.tlp} Decision/Finding in ${span.custodyTier} (${span.citationSha256.slice(0, 14)}…)`,
    );
  };

  // Focus Studio Keyboard Chords: Ctrl/Cmd+\ (Split), Ctrl/Cmd+Shift+T (Subtask), Ctrl/Cmd+Shift+F (Finding)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === '\\') {
        event.preventDefault();
        setSplitPane((v) => !v);
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        const span: ExtractedReferenceSpan = selectedSpan ?? {
          quote: 'Follow up on bound reference span',
          citationSha256: 'sha256:9b2d4e18c3a4f701',
          sourceLabel: activeMission?.resource_bindings?.repo_path ?? 'Reference',
          custodyTier: activeEnclave,
          tlp: activeMission?.tlp ?? 'TLP:AMBER',
        };
        handleExtractSubtask(span);
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        const span: ExtractedReferenceSpan = selectedSpan ?? {
          quote: 'MISSING: tenant_owns_project(ctx, id) sibling guard',
          citationSha256: 'sha256:e7c109b4a5d2881f',
          sourceLabel: activeMission?.resource_bindings?.repo_path ?? 'Reference',
          custodyTier: activeEnclave,
          tlp: activeMission?.tlp ?? 'TLP:AMBER',
        };
        handleExtractFinding(span);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const secs = String(remainingSec % 60).padStart(2, '0');
  const objectiveTitle = focusedTask?.title ?? activeMission?.title ?? 'Deep-Work Session';
  const initialSec = focusedTask
    ? Math.max(15 * 60, focusedTask.duration_min * 60)
    : ULTRADIAN_SECONDS;
  const elapsedMinutes = Math.max(1, Math.round((initialSec - remainingSec) / 60) || 25);
  const subtasks = focusedTask?.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s) => s.done).length;

  return (
    <div
      data-testid="altitude-deep-work-focus"
      data-quiet-mode="deep_work_quiet"
      data-split-mode={splitPane ? 'split' : 'single'}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Minimal serene Focus Bar */}
      <header
        data-testid="deep-work-focus-pill"
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-4"
      >
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <BellOff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate font-medium text-foreground">{objectiveTitle}</span>
          <span className="hidden text-muted-foreground sm:inline">
            · {friendlyEnclaveName(activeEnclave)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            data-testid="focus-ultradian-countdown"
            className="rounded-md bg-surface-2 px-2 py-1 font-mono text-xs font-semibold tabular-nums text-foreground"
          >
            {mins}:{secs}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setRunning((r) => !r)}
            aria-label={running ? 'Pause focus timer' : 'Resume focus timer'}
          >
            {running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </Button>
          <Button
            size="sm"
            variant={splitPane ? 'secondary' : 'outline'}
            data-testid="focus-toggle-split-btn"
            title="Toggle 50/50 Reference Split Pane (Ctrl/Cmd+\)"
            onClick={() => setSplitPane((v) => !v)}
            className="h-8 gap-1 rounded-lg px-2.5 text-xs shadow-none"
          >
            <Columns2 className="size-3.5" />
            <span className="hidden md:inline">Split</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="focus-distraction-hotkey-btn"
            title="Log a distraction (d)"
            onClick={() => onToggleDistractionPopover(!distractionOpen)}
            className="h-8 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
          >
            Log distraction
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="focus-quick-capture-btn"
            title="Quick capture (c)"
            onClick={onOpenQuickCapture}
            className="h-8 gap-1 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none"
          >
            <Plus className="size-3.5" />
            <span>Capture</span>
          </Button>
          <Button
            size="sm"
            data-testid="focus-complete-session-btn"
            onClick={() => {
              const commitTag =
                sessionCommitRef.trim() ||
                (activeMission?.resource_bindings?.git_branch
                  ? `${activeMission.resource_bindings.git_branch}@HEAD`
                  : undefined);
              onCompleteFocusBlock(elapsedMinutes, commitTag);
            }}
            className="h-8 gap-1 rounded-lg px-2.5 text-xs"
          >
            <Check className="size-3.5" />
            <span>Finish</span>
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            data-testid="exit-deep-work-focus-btn"
            title="Exit focus (1)"
            onClick={onExitFocus}
          >
            <X className="size-4" />
          </Button>
        </div>
      </header>

      {/* Inline quick distraction bar */}
      {distractionOpen && (
        <form
          data-testid="distraction-popover"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = distractionCause.trim().split(/\s+/).slice(0, 5).join(' ');
            if (!trimmed) return;
            onLogDistraction(trimmed);
            setDistractionCause('');
            onToggleDistractionPopover(false);
          }}
          className="flex items-center justify-center gap-2 border-b border-border bg-surface/60 px-4 py-2"
        >
          <Input
            autoFocus
            value={distractionCause}
            onChange={(e) => setDistractionCause(e.target.value)}
            placeholder="Briefly note the distraction (up to 5 words)…"
            aria-label="5-word distraction cause"
            className="h-8 max-w-md bg-background text-xs"
          />
          <Button type="submit" size="sm" className="h-8 text-xs">
            Save
          </Button>
        </form>
      )}

      {/* Extraction confirmation & #145 Ergonomic Break strip */}
      {(extractionToast || breakCountdownSec !== null) && (
        <div
          role="status"
          data-testid="focus-status-strip"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-primary/5 px-4 py-1.5 text-xs"
        >
          <span>{extractionToast ?? 'Ergonomic break active (#145)'}</span>
          <div className="flex items-center gap-2">
            {breakCountdownSec !== null && (
              <span className="font-mono font-semibold tabular-nums text-primary">
                Break {String(Math.floor(breakCountdownSec / 60)).padStart(2, '0')}:
                {String(breakCountdownSec % 60).padStart(2, '0')}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setExtractionToast(null);
                setBreakCountdownSec(null);
              }}
              className="text-xxs text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Adaptive Single-Column or 50/50 Reference + Synthesis Split Studio */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div
          className={cn(
            'mx-auto grid gap-5',
            splitPane ? 'max-w-7xl lg:grid-cols-2' : 'max-w-3xl grid-cols-1',
          )}
        >
          {splitPane && (
            <FocusReferencePane
              activeEnclave={activeEnclave}
              activeMission={activeMission}
              selectedSpan={selectedSpan}
              onSelectSpan={setSelectedSpan}
              onExtractSubtask={handleExtractSubtask}
              onExtractFinding={handleExtractFinding}
            />
          )}

          {/* Right / Primary Synthesis & Live Subtask Checklist Pane */}
          <section
            aria-label="Synthesis notes and subtasks"
            className="flex min-h-0 flex-col gap-4 rounded-xl border border-border bg-surface/30 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                {objectiveTitle}
              </h2>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {recentDistractions.length > 0 && (
                  <span>Distractions: {recentDistractions.length}</span>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="start-ergonomic-break-btn"
                  onClick={() => setBreakCountdownSec(ERGONOMIC_BREAK_SECONDS)}
                  className="h-7 gap-1 px-2 text-xxs text-muted-foreground"
                >
                  <Coffee className="size-3" />
                  <span>5m Break</span>
                </Button>
              </div>
            </div>

            <Textarea
              aria-label="Deep-Work Markdown Composer"
              data-testid="deep-work-markdown-composer"
              value={
                focusedTask ? focusedTask.spec_markdown : activeMission?.charter_markdown ?? ''
              }
              onChange={(e) => {
                if (focusedTask) onUpdateTaskSpec(focusedTask.id, e.target.value);
                else if (activeMission)
                  onUpdateMissionCharter(activeMission.mission_id, e.target.value);
              }}
              className="min-h-[34vh] resize-none border border-border/70 bg-background p-3 text-sm leading-7 focus-visible:ring-1"
            />

            {/* Live Subtasks Checklist */}
            {focusedTask && (
              <div className="space-y-2 border-t border-border/70 pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">
                    Subtasks ({doneSubtasks}/{subtasks.length})
                  </span>
                  {activeMission?.resource_bindings?.git_branch && (
                    <span className="inline-flex items-center gap-1 font-mono text-xxs text-muted-foreground">
                      <GitCommitHorizontal className="size-3" />
                      {activeMission.resource_bindings.git_branch}
                    </span>
                  )}
                </div>

                {subtasks.length > 0 && (
                  <div className="space-y-1.5">
                    {subtasks.map((sub) => (
                      <label
                        key={sub.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md bg-background px-2.5 py-1.5 text-xs"
                      >
                        <Checkbox
                          checked={sub.done}
                          onCheckedChange={() => onToggleSubtask?.(focusedTask.id, sub.id)}
                        />
                        <span
                          className={cn(
                            'flex-1',
                            sub.done && 'line-through text-muted-foreground',
                          )}
                        >
                          {sub.title}
                        </span>
                      </label>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newSubtaskTitle.trim()) return;
                    onAddSubtask?.(focusedTask.id, newSubtaskTitle.trim());
                    setNewSubtaskTitle('');
                  }}
                  className="flex items-center gap-1.5"
                >
                  <Input
                    value={newSubtaskTitle}
                    onChange={(e) => setNewSubtaskTitle(e.target.value)}
                    placeholder="Add subtask…"
                    className="h-7 flex-1 bg-background text-xs"
                  />
                  <Button type="submit" size="sm" variant="outline" className="h-7 px-2 text-xxs">
                    Add
                  </Button>
                </form>

                {/* Optional Git Commit Linker on Session Closure */}
                <div className="flex items-center gap-2 pt-1">
                  <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                  <Input
                    value={sessionCommitRef}
                    onChange={(e) => setSessionCommitRef(e.target.value)}
                    placeholder="Optional commit SHA to link on Finish (defaults to bound branch HEAD)…"
                    className="h-7 bg-background font-mono text-xxs"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
