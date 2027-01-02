import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CircleParking,
  Clock,
  Compass,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Combobox,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  cn,
} from '@/ui';
import {
  formatRemainingMinutes,
  getIntakeMode,
  INTAKE_MODES,
  routeIntakeMode,
  type IntakeModeId,
  type IntakeSession,
} from './intakeModes';
import {
  IntakeCompletionDrawer,
  type IntakeCompletionDrawerProps,
} from './IntakeCompletionDrawer';
import { callIntakeTool, useIntakeSession, type PreflightBlockerState } from './useIntakeSession';

export interface IntakeSessionPillProps {
  /** Optional controlled session (defaults to the shared `useIntakeSession` store). */
  session?: IntakeSession | null;
  onStart?: (mode: IntakeModeId, intent?: string, decimalPacks?: string[]) => void;
  onPauseToggle?: (session: IntakeSession) => void;
  onExtend?: (session: IntakeSession, durationMinutes: number) => void;
  onPromoteToDeepResearch?: (parent: IntakeSession) => void;
  /** Integrated with `Alt+Shift+S` Park to Context. */
  onParkToContext?: (session: IntakeSession) => void;
  /** Optional observer fired when the user clicks Complete. */
  onComplete?: (session: IntakeSession) => void;
  /** Optional custom executor for `command_intake_mode(action=complete)`. */
  onCompleteExecute?: IntakeCompletionDrawerProps['onExecuteComplete'];
  /** Optional inline remediation handler forwarded to `IntakeCompletionDrawer`. */
  onInlineRemediate?: IntakeCompletionDrawerProps['onInlineRemediate'];
  /** Optional jump navigation handler forwarded to `IntakeCompletionDrawer`. */
  onJumpToRemediation?: IntakeCompletionDrawerProps['onJump'];
  /** Optional controlled preflight blocker state (defaults to the shared store). */
  preflightBlockers?: PreflightBlockerState | null;
  compact?: boolean;
  className?: string;
}

const DEFAULT_EXTEND_MINUTES = 15;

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
 * hub header and `KnowledgePanel`. Never animates or blinks; persists `pendingIntakeOp` to
 * PostgreSQL `plugin_state` before calling `:8100`, opens the Preflight Blocker Popover when
 * `preflight_intake_mode` returns `ready=false`, and sends `command_intake_mode` with
 * `expected_revision` for Pause, Resume, Extend, Promote, and Park (`Alt+Shift+S`).
 */
export function IntakeSessionPill({
  session: controlledSession,
  onStart,
  onPauseToggle,
  onExtend,
  onPromoteToDeepResearch,
  onParkToContext,
  onComplete,
  onCompleteExecute,
  onInlineRemediate,
  onJumpToRemediation,
  preflightBlockers: controlledBlockers,
  compact = false,
  className,
}: IntakeSessionPillProps) {
  const store = useIntakeSession();
  const isControlled = controlledSession !== undefined;
  const session = isControlled ? controlledSession : store.session;
  const blockers = controlledBlockers !== undefined ? controlledBlockers : store.preflightBlockers;

  const [selectedMode, setSelectedMode] = useState<IntakeModeId>('exploration');
  const [prompt, setPrompt] = useState('');
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const [completionTarget, setCompletionTarget] = useState<{
    sessionId: string;
    mode: IntakeModeId;
    label: string;
    enclave: string;
    expectedRevision: number;
  } | null>(null);

  const launchStart = (mode: IntakeModeId, trimmedPrompt: string, decimalPacks?: string[], workflow?: string) => {
    if (onStart) {
      onStart(mode, trimmedPrompt, decimalPacks);
      return;
    }
    void store.submitStart({
      mode,
      prompt: trimmedPrompt,
      decimalPacks,
      workflow,
    });
  };

  const handleStart = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed) {
      const routed = routeIntakeMode(trimmed);
      launchStart(routed.mode, trimmed, routed.decimalPacks, routed.workflow);
    } else {
      const def = getIntakeMode(selectedMode);
      launchStart(def.id, '', [...def.defaultDecimalPacks]);
    }
    setPrompt('');
    setLauncherOpen(false);
  };

  const handleCompactStart = () => {
    const def = getIntakeMode(selectedMode);
    launchStart(def.id, '', [...def.defaultDecimalPacks]);
  };

  const handlePauseToggle = () => {
    if (!session) return;
    if (onPauseToggle) onPauseToggle(session);
    else void store.pauseOrResume();
  };

  const handleExtend = () => {
    if (!session) return;
    if (onExtend) onExtend(session, DEFAULT_EXTEND_MINUTES);
    else void store.extend(DEFAULT_EXTEND_MINUTES);
  };

  const handlePromote = () => {
    if (!session) return;
    if (onPromoteToDeepResearch) onPromoteToDeepResearch(session);
    else void store.promoteAsync('deep_research');
  };

  const handlePark = () => {
    if (!session) return;
    if (onParkToContext) {
      onParkToContext(session);
    } else {
      void store.parkAsync({ onParked: dispatchAltShiftS });
    }
  };

  const handleComplete = () => {
    if (!session) return;
    onComplete?.(session);
    setCompletionTarget({
      sessionId: session.sessionId,
      mode: session.mode,
      label: session.label,
      enclave: store.enclave,
      expectedRevision: store.revisions[session.sessionId] ?? 1,
    });
    setCompletionOpen(true);
  };

  const executeCompletion: NonNullable<IntakeCompletionDrawerProps['onExecuteComplete']> = async ({
    sessionId,
    enclave,
    expectedRevision,
    requestKey,
  }) => {
    if (onCompleteExecute) {
      return onCompleteExecute({ sessionId, enclave, expectedRevision, requestKey });
    }
    const inStore = store.sessions.some((s) => s.sessionId === sessionId);
    if (inStore && store.session?.sessionId === sessionId) {
      const res = await store.submitComplete({ enclave, requestKey });
      if (res.status === 'ok' && res.raw) return res.raw;
      if (res.status === 'error' || res.status === 'pending_retry') {
        throw new Error(res.error);
      }
      throw new Error('No active session to complete');
    }
    return callIntakeTool<Record<string, unknown>>('command_intake_mode', {
      namespace: enclave,
      session_id: sessionId,
      command_key: requestKey,
      request_key: requestKey,
      expected_revision: expectedRevision ?? 1,
      action: 'complete',
      payload: null,
    });
  };

  const completionDrawer = (
    <IntakeCompletionDrawer
      open={completionOpen}
      onOpenChange={(nextOpen) => {
        setCompletionOpen(nextOpen);
        if (!nextOpen) setCompletionTarget(null);
      }}
      sessionId={completionTarget?.sessionId ?? null}
      enclave={completionTarget?.enclave ?? store.enclave}
      mode={completionTarget?.mode}
      expectedRevision={completionTarget?.expectedRevision}
      title={completionTarget?.label}
      onExecuteComplete={executeCompletion}
      onInlineRemediate={onInlineRemediate}
      onJump={onJumpToRemediation}
    />
  );

  const handleRetryPreflight = () => {
    if (!blockers) return;
    store.clearPreflightBlockers();
    void store.submitStart({
      mode: blockers.mode,
      prompt: blockers.prompt,
      enclave: blockers.enclave,
    });
  };

  const modeOptions = INTAKE_MODES.map((mode) => ({
    value: mode.id,
    label: `${mode.label} (${mode.defaultMinutes}m${mode.hardCapMinutes ? ' cap' : ''})`,
  }));

  const blockerPopover = (
    <PopoverContent
      align="end"
      role="dialog"
      aria-label="Preflight blocker details"
      data-testid="preflight-blocker-popover"
      className="w-80 space-y-3 border-border-strong bg-surface p-3 text-xs text-foreground shadow-lg"
    >
      {blockers && (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <AlertTriangle className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                Preflight blocked: {getIntakeMode(blockers.mode).label}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Dismiss preflight blocker"
              className="size-6 p-0"
              onClick={() => store.clearPreflightBlockers()}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          <p className="text-[11px] text-muted-foreground">
            Session was not started in enclave <span className="font-mono text-foreground">{blockers.enclave}</span>.
            Resolve the blockers below and retry.
          </p>

          <ul className="space-y-1.5" aria-label="Preflight blockers">
            {blockers.blockers.map((blocker, idx) => (
              <li
                key={`${blocker.code}-${idx}`}
                className="rounded border border-border bg-surface/60 px-2 py-1.5"
              >
                <div className="font-mono text-[11px] font-medium text-foreground">{blocker.code}</div>
                {blocker.detail !== blocker.code && (
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{blocker.detail}</div>
                )}
              </li>
            ))}
          </ul>

          {blockers.remediation.length > 0 && (
            <div className="space-y-1" aria-label="Remediation links">
              <div className="text-[11px] font-medium text-foreground">Remediation</div>
              <ul className="space-y-1">
                {blockers.remediation.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-1.5 pt-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => store.clearPreflightBlockers()}
            >
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={handleRetryPreflight}
            >
              <RefreshCw className="size-3" aria-hidden="true" />
              Retry preflight
            </Button>
          </div>
        </>
      )}
    </PopoverContent>
  );

  if (!session) {
    return (
      <>
      <Popover
        open={Boolean(blockers)}
        onOpenChange={(open) => {
          if (!open) store.clearPreflightBlockers();
        }}
      >
        <PopoverAnchor asChild>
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
                <Combobox
                  aria-label="Intake mode"
                  value={selectedMode}
                  onValueChange={(next) => setSelectedMode(next as IntakeModeId)}
                  options={modeOptions}
                  searchPlaceholder="Filter mode…"
                  className="h-7 min-w-40 px-2 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  disabled={store.isPending}
                  onClick={handleCompactStart}
                >
                  {store.isPending ? 'Starting…' : 'Start'}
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
                <Combobox
                  aria-label="Intake mode"
                  value={selectedMode}
                  onValueChange={(next) => setSelectedMode(next as IntakeModeId)}
                  options={modeOptions}
                  searchPlaceholder="Filter mode…"
                  className="h-7 min-w-40 px-2 text-xs"
                />
                <Input
                  aria-label="Quick /intake prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="/intake prompt (optional auto-route)"
                  className="h-7 min-w-36 flex-1 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  disabled={store.isPending}
                >
                  {store.isPending ? 'Starting…' : 'Start intake'}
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
            {store.pendingOp && !store.isPending && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                data-testid="intake-pending-retry"
                onClick={() => void store.replayPending()}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                Retry pending
              </Button>
            )}
          </div>
        </PopoverAnchor>
        {blockerPopover}
      </Popover>
      {completionDrawer}
      </>
    );
  }

  const packsLabel = session.decimalPacks.join(', ');
  const isPaused = session.status === 'paused' || session.status === 'parked';
  const remainingLabel = formatRemainingMinutes(session.remainingSeconds);
  const pillSummary = [session.label, remainingLabel, packsLabel].filter(Boolean).join(' · ');
  const originLabel = session.originMode ? getIntakeMode(session.originMode).label : null;

  return (
    <>
    <Popover
      open={Boolean(blockers)}
      onOpenChange={(open) => {
        if (!open) store.clearPreflightBlockers();
      }}
    >
      <PopoverAnchor asChild>
        <div
          aria-label="Active intake session"
          data-testid="intake-session-pill"
          data-session-id={session.sessionId}
          data-origin-session-id={session.originSessionId ?? ''}
          data-revision={store.revisions[session.sessionId] ?? 1}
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
              disabled={store.isPending}
              onClick={handlePauseToggle}
            >
              {isPaused ? <Play className="size-3" aria-hidden="true" /> : <Pause className="size-3" aria-hidden="true" />}
              {isPaused ? 'Resume' : 'Pause'}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={store.isPending}
              onClick={handleExtend}
            >
              <Clock className="size-3" aria-hidden="true" />
              Extend
            </Button>

            {session.mode !== 'deep_research' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                disabled={store.isPending}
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
              disabled={store.isPending}
              onClick={handlePark}
            >
              <CircleParking className="size-3" aria-hidden="true" />
              Park to Context
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={store.isPending}
              data-testid="intake-complete-button"
              onClick={handleComplete}
            >
              <CheckCircle2 className="size-3" aria-hidden="true" />
              Complete
            </Button>

            {store.pendingOp && !store.isPending && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                data-testid="intake-pending-retry"
                onClick={() => void store.replayPending()}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                Retry pending
              </Button>
            )}
          </div>
        </div>
      </PopoverAnchor>
      {blockerPopover}
    </Popover>
    {completionDrawer}
    </>
  );
}
