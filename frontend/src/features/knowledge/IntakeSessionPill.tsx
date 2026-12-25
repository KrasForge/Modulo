import { useState, type FormEvent } from 'react';
import { ArrowUpRight, CircleParking, Compass, Pause, Play } from 'lucide-react';
import { Badge, Button, Input, cn } from '@/ui';
import {
  formatRemainingMinutes,
  getIntakeMode,
  INTAKE_MODES,
  routeIntakeMode,
  type IntakeModeId,
  type IntakeSession,
} from './intakeModes';
import { useIntakeSession } from './useIntakeSession';

export interface IntakeSessionPillProps {
  /** Optional controlled session (defaults to the shared `useIntakeSession` store). */
  session?: IntakeSession | null;
  onStart?: (mode: IntakeModeId, intent?: string, decimalPacks?: string[]) => void;
  onPauseToggle?: (session: IntakeSession) => void;
  onPromoteToDeepResearch?: (parent: IntakeSession) => void;
  /** Integrated with `Alt+Shift+S` Park to Context. */
  onParkToContext?: (session: IntakeSession) => void;
  compact?: boolean;
  className?: string;
}

function dispatchAltShiftS(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new KeyboardEvent('keydown', {
    code: 'KeyS',
    key: 'S',
    altKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  }));
}

/**
 * Calm, non-blinking Noesis Information Intake Timer & Mode Pill for the `Knowledge` (`Alt+4`)
 * hub header and `KnowledgePanel`. Never animates or blinks; supports 1-click Pause/Resume,
 * Promote to Deep Research (spawning a child session via `originSessionId`), and Park to Context (`Alt+Shift+S`).
 */
export function IntakeSessionPill({
  session: controlledSession,
  onStart,
  onPauseToggle,
  onPromoteToDeepResearch,
  onParkToContext,
  compact = false,
  className,
}: IntakeSessionPillProps) {
  const store = useIntakeSession();
  const isControlled = controlledSession !== undefined;
  const session = isControlled ? controlledSession : store.session;

  const [selectedMode, setSelectedMode] = useState<IntakeModeId>('exploration');
  const [prompt, setPrompt] = useState('');
  const [launcherOpen, setLauncherOpen] = useState(false);

  const handleStart = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed) {
      const routed = routeIntakeMode(trimmed);
      if (onStart) onStart(routed.mode, trimmed, routed.decimalPacks);
      else store.routeAndStart(trimmed);
    } else {
      const def = getIntakeMode(selectedMode);
      if (onStart) onStart(def.id, '', [...def.defaultDecimalPacks]);
      else store.start({ mode: def.id });
    }
    setPrompt('');
    setLauncherOpen(false);
  };

  const handlePauseToggle = () => {
    if (!session) return;
    if (onPauseToggle) onPauseToggle(session);
    else store.togglePause();
  };

  const handlePromote = () => {
    if (!session) return;
    if (onPromoteToDeepResearch) onPromoteToDeepResearch(session);
    else store.promote('deep_research');
  };

  const handlePark = () => {
    if (!session) return;
    if (onParkToContext) {
      onParkToContext(session);
    } else {
      store.park();
      dispatchAltShiftS();
    }
  };

  if (!session) {
    return (
      <div
        aria-label="Intake session launcher"
        className={cn(
          'flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface/60 px-2.5 py-1.5 text-xs',
          className,
        )}
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Compass className="size-3.5 text-muted-foreground" aria-hidden="true" />
          Intake
        </span>
        {compact && !launcherOpen ? (
          <>
            <select
              aria-label="Intake mode"
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value as IntakeModeId)}
              className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground"
            >
              {INTAKE_MODES.map((mode) => (
                <option key={mode.id} value={mode.id}>
                  {mode.label} ({mode.defaultMinutes}m{mode.hardCapMinutes ? ' cap' : ''})
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => {
                const def = getIntakeMode(selectedMode);
                if (onStart) onStart(def.id, '', [...def.defaultDecimalPacks]);
                else store.start({ mode: def.id });
              }}
            >
              Start
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setLauncherOpen(true)}
            >
              /intake
            </Button>
          </>
        ) : (
          <form onSubmit={handleStart} className="flex flex-1 flex-wrap items-center gap-1.5">
            <select
              aria-label="Intake mode"
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value as IntakeModeId)}
              className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground"
            >
              {INTAKE_MODES.map((mode) => (
                <option key={mode.id} value={mode.id}>
                  {mode.label} ({mode.defaultMinutes}m{mode.hardCapMinutes ? ' cap' : ''})
                </option>
              ))}
            </select>
            <Input
              aria-label="Quick /intake prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="/intake prompt (optional auto-route)"
              className="h-7 min-w-36 flex-1 text-xs"
            />
            <Button type="submit" size="sm" variant="outline" className="h-7 px-2 text-xs">
              Start intake
            </Button>
            {compact && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-1.5 text-xs"
                onClick={() => setLauncherOpen(false)}
              >
                Close
              </Button>
            )}
          </form>
        )}
      </div>
    );
  }

  const packsLabel = session.decimalPacks.join(', ');
  const isPaused = session.status === 'paused' || session.status === 'parked';
  const remainingLabel = formatRemainingMinutes(session.remainingSeconds);
  const pillSummary = [session.label, remainingLabel, packsLabel].filter(Boolean).join(' · ');
  const originLabel = session.originMode ? getIntakeMode(session.originMode).label : null;

  return (
    <div
      aria-label="Active intake session"
      data-testid="intake-session-pill"
      data-session-id={session.sessionId}
      data-origin-session-id={session.originSessionId ?? ''}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-full border border-border-strong bg-surface px-3 py-1 text-xs text-foreground',
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
        <Compass className="size-3.5 text-primary" aria-hidden="true" />
        <span>{pillSummary}</span>
      </span>

      {session.hardCapMinutes !== undefined && (
        <Badge variant="outline" className="text-[10px] font-normal">
          {session.hardCapMinutes}m cap
        </Badge>
      )}
      {isPaused && (
        <Badge variant="secondary" className="text-[10px] font-normal">
          {session.status === 'parked' ? 'Parked' : 'Paused'}
        </Badge>
      )}
      {session.originSessionId && (
        <span
          className="text-[11px] text-muted-foreground"
          title={`Promoted child of session ${session.originSessionId}`}
        >
          {originLabel ? `from ${originLabel}` : 'Child session'}
        </span>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-xs"
          onClick={handlePauseToggle}
        >
          {isPaused ? <Play className="size-3" aria-hidden="true" /> : <Pause className="size-3" aria-hidden="true" />}
          {isPaused ? 'Resume' : 'Pause'}
        </Button>

        {session.mode !== 'deep_research' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-xs"
            onClick={handlePromote}
          >
            <ArrowUpRight className="size-3" aria-hidden="true" />
            Promote to Deep Research
          </Button>
        )}

        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-xs"
          title="Park to Context (Alt+Shift+S)"
          onClick={handlePark}
        >
          <CircleParking className="size-3" aria-hidden="true" />
          Park to Context
        </Button>
      </div>
    </div>
  );
}
