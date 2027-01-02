import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/ui';
import {
  callIntakeTool,
  createIntakeRequestKey,
  DEFAULT_INTAKE_ENCLAVE,
  type IntakeToolName,
} from './useIntakeSession';

export interface IntakeInlineRemediationAction {
  readonly id: string;
  readonly label: string;
  readonly tool?: string;
  readonly args?: Record<string, unknown>;
  readonly action?: string;
}

export interface IntakeRemediationAction {
  readonly label: string;
  readonly href?: string;
  readonly code?: string;
  readonly inline?: IntakeInlineRemediationAction;
}

export interface IntakeCompletionCheck {
  readonly code: string;
  readonly label: string;
  readonly detail?: string;
  readonly status: 'passed' | 'unmet';
  readonly remediation: readonly IntakeRemediationAction[];
}

export interface IntakeCompletionEvaluation {
  readonly sessionId: string;
  readonly enclave: string;
  readonly mode?: string;
  readonly status: string;
  readonly revision?: number;
  readonly exitGatePassed: boolean;
  readonly passingChecks: readonly IntakeCompletionCheck[];
  readonly unmetChecks: readonly IntakeCompletionCheck[];
  readonly raw: Record<string, unknown>;
}

export interface IntakeCompletionExecuteParams {
  readonly sessionId: string;
  readonly enclave: string;
  readonly expectedRevision?: number;
  readonly requestKey: string;
}

export interface IntakeCompletionDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string | null;
  enclave?: string;
  mode?: string;
  expectedRevision?: number;
  /** Optional heading label (e.g. stage title or intake mode label). */
  title?: string;
  /** Optional custom executor for `command_intake_mode(action=complete)`. */
  onExecuteComplete?: (params: IntakeCompletionExecuteParams) => Promise<Record<string, unknown>>;
  /** Optional custom executor for inline remediation actions. */
  onInlineRemediate?: (
    check: IntakeCompletionCheck,
    action: IntakeInlineRemediationAction,
  ) => Promise<void> | void;
  /** Optional SPA navigation handler for 1-click remediation jumps. */
  onJump?: (href: string, check: IntakeCompletionCheck) => void;
  /** Fired only when exit contract passes and completion is allowed. */
  onCompleted?: (evaluation: IntakeCompletionEvaluation) => void;
  /** Fired when exit contract fails closed and completion is blocked. */
  onBlocked?: (evaluation: IntakeCompletionEvaluation) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeRevision(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return undefined;
}

function humanizeCheckCode(code: string): string {
  return code
    .replace(/[:._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (ch) => ch.toUpperCase());
}

/**
 * Deterministic 1-click remediation jump fallback so every item in `unmet_checks`
 * always exposes an actionable destination even when the server omits explicit links.
 */
export function defaultRemediationForUnmetCheck(
  code: string,
  context: { sessionId: string; enclave?: string; mode?: string },
): IntakeRemediationAction {
  const normalized = code.toLowerCase();
  const sessionParam = `session=${encodeURIComponent(context.sessionId)}`;

  if (normalized.includes('watermark') || normalized.includes('awareness')) {
    return {
      label: 'Advance awareness watermark',
      href: `/information-intake?tab=awareness&${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('timebox') || normalized.includes('escalation')) {
    return {
      label: 'Record escalation or finish time box',
      href: `/information-intake?${sessionParam}&remediate=escalation`,
      code,
    };
  }
  if (normalized.includes('stability') || normalized.includes('iteration')) {
    return {
      label: 'Open Iteration stability review',
      href: `/noesis-iteration?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('maintenance') || normalized.includes('health') || normalized.includes('deferred')) {
    return {
      label: 'Open Maintenance health review',
      href: `/noesis-maintenance?${sessionParam}`,
      code,
    };
  }
  if (
    normalized.includes('problem')
    || normalized.includes('symptom')
    || normalized.includes('root_cause')
    || normalized.includes('verify')
    || normalized.includes('fix')
  ) {
    return {
      label: 'Open Problem-Solving stage',
      href: `/noesis-problem?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('decision') || normalized.includes('rationale') || normalized.includes('criteria')) {
    return {
      label: 'Open Decision Support stage',
      href: `/noesis-decision?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('creation') || normalized.includes('draft') || normalized.includes('wiki')) {
    return {
      label: 'Open Creation stage',
      href: `/noesis-creation?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('playbook') || normalized.includes('sop') || normalized.includes('runbook')) {
    return {
      label: 'Open Playbooks stage',
      href: `/noesis-playbooks?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('practice') || normalized.includes('retrieval')) {
    return {
      label: 'Open Retrieval Practice stage',
      href: `/noesis-practice?${sessionParam}`,
      code,
    };
  }
  if (normalized.includes('evidence') || normalized.includes('citation') || normalized.includes('source')) {
    return {
      label: 'Review sources & citations',
      href: `/information-intake?tab=sources&${sessionParam}`,
      code,
    };
  }
  if (
    normalized.includes('scope')
    || normalized.includes('enclave')
    || normalized.includes('auth')
    || normalized.includes('credential')
    || normalized.includes('token')
  ) {
    return {
      label: 'Open Integration & Enclave Settings',
      href: '/settings?section=integrations',
      code,
    };
  }
  if (normalized.includes('privacy') || normalized.includes('runtime')) {
    return {
      label: 'Review Runtime & Privacy Profile',
      href: '/settings?section=privacy',
      code,
    };
  }
  if (normalized.includes('feed') || normalized.includes('subscription')) {
    return {
      label: 'Configure Feed Subscriptions',
      href: '/information-intake?tab=feeds',
      code,
    };
  }

  return {
    label: 'Jump to remediate check',
    href: `/information-intake?${sessionParam}&check=${encodeURIComponent(code)}`,
    code,
  };
}

function parseInlineAction(
  raw: unknown,
  fallbackId: string,
  fallbackLabel?: string,
): IntakeInlineRemediationAction | undefined {
  if (!isRecord(raw)) return undefined;
  const tool = nonEmptyString(raw.tool);
  const action = nonEmptyString(raw.action);
  const id = nonEmptyString(raw.id) ?? tool ?? action ?? fallbackId;
  const label = nonEmptyString(raw.label) ?? nonEmptyString(raw.title) ?? fallbackLabel ?? humanizeCheckCode(id);
  const args = isRecord(raw.args) ? raw.args : isRecord(raw.arguments) ? raw.arguments : undefined;
  if (!tool && !action && !nonEmptyString(raw.label) && !nonEmptyString(raw.title)) {
    return undefined;
  }
  return { id, label, ...(tool ? { tool } : {}), ...(args ? { args } : {}), ...(action ? { action } : {}) };
}

function parseRemediationActions(
  item: Record<string, unknown>,
  code: string,
  context: { sessionId: string; enclave?: string; mode?: string },
): IntakeRemediationAction[] {
  const actions: IntakeRemediationAction[] = [];

  const pushFromUnknown = (candidate: unknown, index: number) => {
    if (typeof candidate === 'string') {
      const text = candidate.trim();
      if (!text) return;
      if (text.startsWith('/') || /^https?:\/\//i.test(text)) {
        actions.push({ label: 'Jump to remediate', href: text, code });
      } else {
        const fallback = defaultRemediationForUnmetCheck(code, context);
        actions.push({ label: text, href: fallback.href, code });
      }
      return;
    }
    if (!isRecord(candidate)) return;
    const href = nonEmptyString(candidate.href)
      ?? nonEmptyString(candidate.url)
      ?? nonEmptyString(candidate.route)
      ?? nonEmptyString(candidate.target);
    const label = nonEmptyString(candidate.label)
      ?? nonEmptyString(candidate.title)
      ?? (href ? 'Jump to remediate' : undefined);
    const inline = parseInlineAction(
      candidate.inline ?? (candidate.tool || candidate.action ? candidate : undefined),
      `${code}-inline-${index}`,
      label,
    );
    if (href && inline) {
      actions.push({ label: label ?? inline.label, href, code, inline });
    } else if (href) {
      actions.push({ label: label ?? 'Jump to remediate', href, code });
    } else if (inline) {
      actions.push({ label: label ?? inline.label, code, inline });
    }
  };

  if (Array.isArray(item.remediation)) {
    item.remediation.forEach((entry, idx) => pushFromUnknown(entry, idx));
  } else if (item.remediation !== undefined) {
    pushFromUnknown(item.remediation, 0);
  }

  const directHref = nonEmptyString(item.jump_href)
    ?? nonEmptyString(item.href)
    ?? nonEmptyString(item.url)
    ?? nonEmptyString(item.route)
    ?? nonEmptyString(item.target);
  if (directHref && !actions.some((a) => a.href === directHref)) {
    const label = nonEmptyString(item.jump_label) ?? nonEmptyString(item.remediation_label) ?? 'Jump to remediate';
    actions.push({ label, href: directHref, code });
  }

  const directInline = parseInlineAction(
    item.inline_action ?? item.remediation_action,
    `${code}-inline`,
    nonEmptyString(item.remediation_label) ?? nonEmptyString(item.action_label),
  );
  if (directInline && !actions.some((a) => a.inline?.id === directInline.id)) {
    actions.push({ label: directInline.label, code, inline: directInline });
  }

  if (actions.length === 0) {
    actions.push(defaultRemediationForUnmetCheck(code, context));
  }

  return actions;
}

function parseSingleCheck(
  entry: unknown,
  status: 'passed' | 'unmet',
  index: number,
  context: { sessionId: string; enclave?: string; mode?: string },
): IntakeCompletionCheck | null {
  if (typeof entry === 'string') {
    const code = entry.trim();
    if (!code) return null;
    return {
      code,
      label: humanizeCheckCode(code),
      status,
      remediation: status === 'unmet' ? [defaultRemediationForUnmetCheck(code, context)] : [],
    };
  }
  if (!isRecord(entry)) return null;

  const code = nonEmptyString(entry.code)
    ?? nonEmptyString(entry.id)
    ?? nonEmptyString(entry.name)
    ?? nonEmptyString(entry.check)
    ?? `${status}_check_${index + 1}`;
  const label = nonEmptyString(entry.label)
    ?? nonEmptyString(entry.title)
    ?? humanizeCheckCode(code);
  const detail = nonEmptyString(entry.detail)
    ?? nonEmptyString(entry.message)
    ?? nonEmptyString(entry.description)
    ?? nonEmptyString(entry.reason);

  return {
    code,
    label,
    ...(detail && detail !== label && detail !== code ? { detail } : {}),
    status,
    remediation: status === 'unmet' ? parseRemediationActions(entry, code, context) : [],
  };
}

function dedupeChecks(checks: IntakeCompletionCheck[]): IntakeCompletionCheck[] {
  const seen = new Set<string>();
  const out: IntakeCompletionCheck[] = [];
  for (const check of checks) {
    if (seen.has(check.code)) continue;
    seen.add(check.code);
    out.push(check);
  }
  return out;
}

/**
 * Parses a `command_intake_mode(action=complete)` payload fail-closed.
 * `exitGatePassed` is only `true` when there are zero unmet checks, `exit_gate_passed`
 * is not `false`, and either `exit_gate_passed === true` or `status === 'completed'`.
 */
export function parseCompletionEvaluation(
  response: Record<string, unknown>,
  context: { sessionId: string; enclave: string; mode?: string },
): IntakeCompletionEvaluation {
  const exitGate = isRecord(response.exit_gate) ? response.exit_gate : null;

  const passingSources = [
    response.passing_checks,
    response.passed_checks,
    exitGate?.passing_checks,
    exitGate?.passed_checks,
  ];
  const unmetSources = [
    response.unmet_checks,
    response.unmet_completion_checks,
    exitGate?.unmet_checks,
    exitGate?.unmet_completion_checks,
  ];

  const passingRaw: IntakeCompletionCheck[] = [];
  for (const src of passingSources) {
    if (!Array.isArray(src)) continue;
    src.forEach((entry, idx) => {
      const parsed = parseSingleCheck(entry, 'passed', idx, context);
      if (parsed) passingRaw.push(parsed);
    });
  }

  const unmetRaw: IntakeCompletionCheck[] = [];
  for (const src of unmetSources) {
    if (!Array.isArray(src)) continue;
    src.forEach((entry, idx) => {
      const parsed = parseSingleCheck(entry, 'unmet', idx, context);
      if (parsed) unmetRaw.push(parsed);
    });
  }

  if (Array.isArray(response.checks)) {
    response.checks.forEach((entry, idx) => {
      if (!isRecord(entry)) return;
      const itemStatus = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : '';
      const isPass = entry.passed === true || entry.ok === true || entry.met === true
        || itemStatus === 'passed' || itemStatus === 'pass' || itemStatus === 'ok';
      const isFail = entry.passed === false || entry.ok === false || entry.met === false
        || itemStatus === 'unmet' || itemStatus === 'failed' || itemStatus === 'fail';
      if (isPass) {
        const parsed = parseSingleCheck(entry, 'passed', idx, context);
        if (parsed) passingRaw.push(parsed);
      } else if (isFail) {
        const parsed = parseSingleCheck(entry, 'unmet', idx, context);
        if (parsed) unmetRaw.push(parsed);
      }
    });
  }

  const unmetChecks = dedupeChecks(unmetRaw);
  const unmetCodes = new Set(unmetChecks.map((c) => c.code));
  // Fail-closed: if a check code appears in both passing and unmet lists, treat it as unmet.
  const passingChecks = dedupeChecks(passingRaw).filter((c) => !unmetCodes.has(c.code));

  const rawStatus = nonEmptyString(response.status)?.toLowerCase() ?? 'active';
  const exitGatePassed = unmetChecks.length === 0
    && response.exit_gate_passed !== false
    && (response.exit_gate_passed === true || rawStatus === 'completed');

  const safeStatus = !exitGatePassed && rawStatus === 'completed' ? 'active' : rawStatus;

  return {
    sessionId: nonEmptyString(response.session_id) ?? context.sessionId,
    enclave: context.enclave,
    mode: nonEmptyString(response.mode) ?? context.mode,
    status: safeStatus,
    revision: normalizeRevision(response.revision),
    exitGatePassed,
    passingChecks,
    unmetChecks,
    raw: response,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === 'string' && error.trim()) return error.trim();
  return 'Completion check failed';
}

export function IntakeCompletionDrawer({
  open,
  onOpenChange,
  sessionId,
  enclave = DEFAULT_INTAKE_ENCLAVE,
  mode,
  expectedRevision,
  title,
  onExecuteComplete,
  onInlineRemediate,
  onJump,
  onCompleted,
  onBlocked,
}: IntakeCompletionDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<IntakeCompletionEvaluation | null>(null);
  const [remediatingId, setRemediatingId] = useState<string | null>(null);
  const [remediationError, setRemediationError] = useState<string | null>(null);

  const onExecuteCompleteRef = useRef(onExecuteComplete);
  onExecuteCompleteRef.current = onExecuteComplete;
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;
  const onBlockedRef = useRef(onBlocked);
  onBlockedRef.current = onBlocked;
  const expectedRevisionRef = useRef(expectedRevision);
  expectedRevisionRef.current = expectedRevision;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const activeRunIdRef = useRef(0);
  const lastOpenedKeyRef = useRef<string | null>(null);

  const runComplete = useCallback(async (targetSessionId: string, targetEnclave: string) => {
    const runId = activeRunIdRef.current + 1;
    activeRunIdRef.current = runId;
    setLoading(true);
    setError(null);
    setRemediationError(null);

    const requestKey = createIntakeRequestKey('complete');
    const rev = expectedRevisionRef.current;
    const executor = onExecuteCompleteRef.current;

    try {
      const response = executor
        ? await executor({
          sessionId: targetSessionId,
          enclave: targetEnclave,
          expectedRevision: rev,
          requestKey,
        })
        : await callIntakeTool<Record<string, unknown>>('command_intake_mode', {
          namespace: targetEnclave,
          session_id: targetSessionId,
          command_key: requestKey,
          request_key: requestKey,
          ...(rev !== undefined ? { expected_revision: rev } : {}),
          action: 'complete',
          payload: null,
        });

      if (activeRunIdRef.current !== runId) return;

      const parsed = parseCompletionEvaluation(response, {
        sessionId: targetSessionId,
        enclave: targetEnclave,
        mode: modeRef.current,
      });
      setEvaluation(parsed);
      setLoading(false);
      if (parsed.exitGatePassed) {
        onCompletedRef.current?.(parsed);
      } else {
        onBlockedRef.current?.(parsed);
      }
    } catch (cause) {
      if (activeRunIdRef.current !== runId) return;
      setLoading(false);
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    if (!open || !sessionId) {
      lastOpenedKeyRef.current = null;
      return;
    }
    const openKey = `${sessionId}:${enclave}`;
    if (lastOpenedKeyRef.current === openKey) return;
    lastOpenedKeyRef.current = openKey;
    setEvaluation(null);
    void runComplete(sessionId, enclave);
  }, [open, sessionId, enclave, runComplete]);

  const handleJumpClick = (
    event: MouseEvent<HTMLAnchorElement>,
    href: string,
    check: IntakeCompletionCheck,
  ) => {
    if (!onJump) return;
    event.preventDefault();
    onJump(href, check);
    onOpenChange(false);
  };

  const handleInlineRemediate = async (
    check: IntakeCompletionCheck,
    action: IntakeInlineRemediationAction,
  ) => {
    if (!sessionId) return;
    setRemediatingId(`${check.code}:${action.id}`);
    setRemediationError(null);
    try {
      if (onInlineRemediate) {
        await onInlineRemediate(check, action);
      } else if (action.tool) {
        await callIntakeTool<Record<string, unknown>>(action.tool as IntakeToolName, {
          namespace: enclave,
          session_id: sessionId,
          command_key: createIntakeRequestKey('remediate'),
          ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
          ...(action.args ?? {}),
        });
      }
      await runComplete(sessionId, enclave);
    } catch (cause) {
      setRemediationError(errorMessage(cause));
    } finally {
      setRemediatingId(null);
    }
  };

  const heading = title ? `Complete session: ${title}` : 'Complete intake session';
  const passedCount = evaluation?.passingChecks.length ?? 0;
  const unmetCount = evaluation?.unmetChecks.length ?? 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-testid="intake-completion-drawer"
        className="flex w-full flex-col gap-4 overflow-y-auto bg-surface p-5 sm:max-w-lg"
      >
        <SheetHeader className="space-y-1 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="text-base">{heading}</SheetTitle>
            {evaluation && (
              <Badge
                variant={evaluation.exitGatePassed ? 'success' : 'destructive'}
                data-testid="completion-exit-gate-badge"
                className="text-[11px]"
              >
                {evaluation.exitGatePassed ? 'Exit contract passed' : 'Blocked · fail-closed'}
              </Badge>
            )}
          </div>
          <SheetDescription className="text-xs">
            Exit-contract verification via <code className="font-mono">command_intake_mode(action=complete)</code>
            {sessionId ? <> for session <span className="font-mono text-foreground">{sessionId}</span></> : null}
            {' '}in enclave <span className="font-mono text-foreground">{enclave}</span>.
          </SheetDescription>
        </SheetHeader>

        {loading && (
          <div
            role="status"
            data-testid="completion-loading"
            className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground"
          >
            <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Evaluating exit contract checks…</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="completion-error"
            className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
          >
            <div className="flex items-center gap-1.5 font-medium text-destructive">
              <XCircle className="size-4 shrink-0" aria-hidden="true" />
              <span>Completion failed — session left open</span>
            </div>
            <p className="text-muted-foreground">{error}</p>
          </div>
        )}

        {remediationError && (
          <div
            role="alert"
            data-testid="completion-remediation-error"
            className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Remediation failed: {remediationError}</span>
          </div>
        )}

        {evaluation && (
          <div className="flex flex-1 flex-col gap-4">
            <div
              data-testid="completion-summary"
              className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs"
            >
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
                {passedCount} passed
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <AlertTriangle className="size-3.5 text-amber-500" aria-hidden="true" />
                {unmetCount} unmet
              </span>
              <span className="ml-auto text-[11px] text-muted-foreground">
                Status: <span className="font-mono text-foreground">{evaluation.status}</span>
              </span>
            </div>

            {!evaluation.exitGatePassed && (
              <div
                role="alert"
                data-testid="completion-blocked-banner"
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
              >
                <p className="font-medium">Session remains open until all exit checks pass.</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Use a 1-click jump or inline remediation action below, then re-run completion.
                </p>
              </div>
            )}

            <section aria-label="Unmet checks" data-testid="completion-unmet-section" className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                Unmet checks ({unmetCount})
              </h3>
              {unmetCount === 0 ? (
                <p className="text-xs text-muted-foreground">No unmet exit checks.</p>
              ) : (
                <ul className="space-y-2">
                  {evaluation.unmetChecks.map((check) => (
                    <li
                      key={check.code}
                      data-testid={`completion-unmet-check-${check.code}`}
                      className="space-y-2 rounded-md border border-amber-500/40 bg-card px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-medium text-foreground">{check.label}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">{check.code}</div>
                          {check.detail && (
                            <p className="text-[11px] text-muted-foreground">{check.detail}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pl-5">
                        {check.remediation.map((action, idx) => (
                          <div key={`${check.code}-rem-${idx}`} className="flex flex-wrap items-center gap-1.5">
                            {action.inline && (
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                className="h-7 gap-1 px-2 text-[11px]"
                                disabled={loading || remediatingId !== null}
                                data-testid={`completion-inline-remediate-${check.code}`}
                                onClick={() => void handleInlineRemediate(check, action.inline!)}
                              >
                                <Wrench className="size-3" aria-hidden="true" />
                                {remediatingId === `${check.code}:${action.inline.id}`
                                  ? 'Applying…'
                                  : action.inline.label}
                              </Button>
                            )}
                            {action.href && (
                              <a
                                href={action.href}
                                data-testid={`completion-jump-${check.code}`}
                                onClick={(event) => handleJumpClick(event, action.href!, check)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2 text-[11px] font-medium text-primary hover:underline"
                              >
                                <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
                                <span>{action.label}</span>
                                <ExternalLink className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Passing checks" data-testid="completion-passing-section" className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                Passing checks ({passedCount})
              </h3>
              {passedCount === 0 ? (
                <p className="text-xs text-muted-foreground">No passing checks reported.</p>
              ) : (
                <ul className="space-y-1.5">
                  {evaluation.passingChecks.map((check) => (
                    <li
                      key={check.code}
                      data-testid={`completion-passing-check-${check.code}`}
                      className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs"
                    >
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-medium text-foreground">{check.label}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{check.code}</div>
                        {check.detail && (
                          <p className="text-[11px] text-muted-foreground">{check.detail}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        <SheetFooter className="mt-auto flex flex-row flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {sessionId && (!evaluation || !evaluation.exitGatePassed || Boolean(error)) && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={loading || remediatingId !== null}
              data-testid="completion-retry-button"
              onClick={() => void runComplete(sessionId, enclave)}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {error ? 'Retry complete' : 'Re-check & Complete'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="completion-close-button"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
