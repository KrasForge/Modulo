import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntakeSessionPill } from '../IntakeSessionPill';
import { createIntakeSession } from '../intakeModes';
import {
  configureIntakeSessionBackend,
  getIntakeSessionById,
  resetIntakeSessionStore,
  startIntakeSession,
  type IntakeSessionBackend,
  type IntakeToolName,
  type PendingIntakeOp,
} from '../useIntakeSession';

interface TestRecorder {
  backend: IntakeSessionBackend;
  savedOps: PendingIntakeOp[];
  calls: Array<{ tool: IntakeToolName; args: Record<string, unknown> }>;
  getStoredOp: () => PendingIntakeOp | null;
}

function createRecordingBackend(
  handler?: (tool: IntakeToolName, args: Record<string, unknown>) => Record<string, unknown>,
): TestRecorder {
  let storedOp: PendingIntakeOp | null = null;
  let version = 0;
  let rev = 1;
  const savedOps: PendingIntakeOp[] = [];
  const calls: Array<{ tool: IntakeToolName; args: Record<string, unknown> }> = [];

  const backend: IntakeSessionBackend = {
    async loadPendingOp() {
      return { op: storedOp, version };
    },
    async savePendingOp(op, expectedVersion) {
      if (expectedVersion !== version) throw new Error('VERSION_CONFLICT');
      savedOps.push(op);
      storedOp = op;
      version += 1;
      return version;
    },
    async clearPendingOp(expectedVersion) {
      if (expectedVersion !== version) throw new Error('VERSION_CONFLICT');
      storedOp = null;
      version += 1;
      return version;
    },
    async callTool<T extends Record<string, unknown>>(tool: IntakeToolName, args: Record<string, unknown>): Promise<T> {
      calls.push({ tool, args });
      if (handler) return handler(tool, args) as T;
      if (tool === 'route_intake_mode') {
        return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] } as unknown as T;
      }
      if (tool === 'preflight_intake_mode') {
        return { ready: true, blockers: [] } as unknown as T;
      }
      if (tool === 'start_intake_mode') {
        rev = 1;
        return {
          session_id: 'sess-start-1',
          mode: args.mode,
          status: 'active',
          duration_minutes: 15,
          hard_cap_minutes: 15,
          remaining_seconds: 900,
          decimal_packs: ['d330'],
          workflow: '/brief',
          revision: 1,
        } as unknown as T;
      }
      rev += 1;
      if (args.action === 'promote') {
        return {
          session_id: 'sess-deep-child',
          origin_session_id: args.session_id,
          origin_mode: 'awareness',
          mode: 'deep_research',
          status: 'active',
          duration_minutes: 120,
          remaining_seconds: 7200,
          decimal_packs: ['d070', 'd330'],
          revision: 1,
          parent_revision: rev,
        } as unknown as T;
      }
      return {
        session_id: args.session_id,
        status: args.action === 'pause' ? 'paused' : args.action === 'park' ? 'parked' : 'active',
        revision: rev,
      } as unknown as T;
    },
    getActiveEnclave() {
      return 'research';
    },
  };

  return { backend, savedOps, calls, getStoredOp: () => storedOp };
}

beforeEach(() => {
  configureIntakeSessionBackend(null);
  resetIntakeSessionStore();
});

afterEach(() => {
  cleanup();
  configureIntakeSessionBackend(null);
  resetIntakeSessionStore();
});

describe('IntakeSessionPill', () => {
  it('renders a calm, non-blinking pill with mode, remaining time, and active d<NNN> packs', () => {
    const session = {
      ...createIntakeSession({
        mode: 'exploration',
        durationMinutes: 90,
        decimalPacks: ['d330', 'd340'],
        sessionId: 'sess-exp-1',
      }),
      remainingSeconds: 52 * 60,
    };

    render(<IntakeSessionPill session={session} />);
    const pill = screen.getByTestId('intake-session-pill');
    expect(pill).toHaveTextContent('Exploration · 52m left · d330, d340');
    // Calm styling: never uses blinking / pulse animations.
    expect(pill.className).not.toMatch(/animate-(pulse|ping|bounce)/);
    expect(pill.innerHTML).not.toMatch(/animate-(pulse|ping|bounce)/);
  });

  // crash-safe-session-pill/REQ-034
  it('supports Pause / Resume, Extend, Promote to Deep Research, and Park to Context (Alt+Shift+S) with expected_revision', async () => {
    const recorder = createRecordingBackend();
    configureIntakeSessionBackend(recorder.backend);

    const parent = startIntakeSession({
      mode: 'awareness',
      durationMinutes: 30, // clamped to 15m hard cap
      decimalPacks: ['d070', 'd330'],
      sessionId: 'sess-aware-parent',
    });
    expect(parent.durationMinutes).toBe(15);

    const keydownSpy = vi.fn();
    window.addEventListener('keydown', keydownSpy);

    render(<IntakeSessionPill />);
    const pill = screen.getByTestId('intake-session-pill');
    expect(pill).toHaveTextContent('Awareness · 15m left · d070, d330');
    expect(pill).toHaveTextContent('15m cap');

    // 1. Pause -> Resume
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Paused'));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument());

    // 2. Extend (+15m)
    fireEvent.click(screen.getByRole('button', { name: 'Extend' }));
    await waitFor(() => expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('30m left'));

    // 3. Promote to Deep Research spawns child linked via originSessionId without mutating parent
    fireEvent.click(screen.getByRole('button', { name: 'Promote to Deep Research' }));
    await waitFor(() => {
      expect(screen.getByTestId('intake-session-pill')).toHaveAttribute('data-origin-session-id', 'sess-aware-parent');
    });
    const childPill = screen.getByTestId('intake-session-pill');
    expect(childPill).toHaveTextContent('Deep Research · 120m left · d070, d330');
    expect(childPill).toHaveTextContent('from Awareness');

    const storedParent = getIntakeSessionById('sess-aware-parent');
    expect(storedParent?.mode).toBe('awareness');
    expect(storedParent?.durationMinutes).toBe(15);
    expect(storedParent?.hardCapMinutes).toBe(15);

    // 4. Park to Context dispatches Alt+Shift+S and marks session parked
    fireEvent.click(screen.getByRole('button', { name: 'Park to Context' }));
    await waitFor(() => expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Parked'));
    expect(keydownSpy).toHaveBeenCalled();
    const lastEvent = keydownSpy.mock.calls.at(-1)![0] as KeyboardEvent;
    expect(lastEvent.altKey).toBe(true);
    expect(lastEvent.shiftKey).toBe(true);
    expect(lastEvent.code).toBe('KeyS');

    expect(recorder.savedOps.map((op) => op.kind)).toEqual(['pause', 'resume', 'extend', 'promote', 'park']);
    expect(recorder.calls.filter((c) => c.tool === 'command_intake_mode').map((c) => c.args.expected_revision))
      .toEqual([1, 2, 3, 4, 1]);

    window.removeEventListener('keydown', keydownSpy);
  });

  // crash-safe-session-pill/REQ-032
  it('launches an auto-routed session from the idle /intake switcher after persisting pendingIntakeOp', async () => {
    const recorder = createRecordingBackend();
    configureIntakeSessionBackend(recorder.backend);

    render(<IntakeSessionPill />);
    fireEvent.change(screen.getByLabelText('Quick /intake prompt'), {
      target: { value: 'Morning brief across d330 macro watches' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start intake' }));

    await waitFor(() => {
      expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Awareness · 15m left · d330');
    });
    expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('15m cap');
    expect(recorder.savedOps[0].request_key).toBeTruthy();
    expect(recorder.savedOps[0].enclave).toBe('research');
    expect(recorder.calls.map((c) => c.tool)).toEqual([
      'route_intake_mode',
      'preflight_intake_mode',
      'start_intake_mode',
    ]);
  });

  // crash-safe-session-pill/REQ-033
  it('opens the Preflight Blocker Popover with remediation links and does not start when ready=false', async () => {
    const recorder = createRecordingBackend((tool) => {
      if (tool === 'route_intake_mode') {
        return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] };
      }
      if (tool === 'preflight_intake_mode') {
        return {
          ready: false,
          blockers: [{ code: 'missing_scope', detail: 'Grant reviews:write in enclave research' }],
        };
      }
      throw new Error('start_intake_mode must not be called');
    });
    configureIntakeSessionBackend(recorder.backend);

    render(<IntakeSessionPill />);
    fireEvent.change(screen.getByLabelText('Quick /intake prompt'), {
      target: { value: 'Morning brief across d330 macro watches' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start intake' }));

    await waitFor(() => {
      expect(screen.getByTestId('preflight-blocker-popover')).toBeInTheDocument();
    });
    const popover = screen.getByTestId('preflight-blocker-popover');
    expect(popover).toHaveTextContent('missing_scope');
    expect(popover).toHaveTextContent('Grant reviews:write in enclave research');
    const link = popover.querySelector('a[href="/settings?section=integrations"]');
    expect(link).not.toBeNull();
    expect(screen.queryByTestId('intake-session-pill')).toBeNull();
  });

  // crash-safe-session-pill/REQ-035
  it('offers Retry pending on mid-flight failure and replays the same request_key idempotently', async () => {
    let attempts = 0;
    const keys: string[] = [];
    const recorder = createRecordingBackend((tool, args) => {
      if (tool === 'route_intake_mode') return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] };
      if (tool === 'preflight_intake_mode') return { ready: true, blockers: [] };
      if (tool === 'start_intake_mode') {
        keys.push(String(args.request_key));
        attempts += 1;
        if (attempts === 1) throw new Error('Timeout');
        return {
          session_id: 'sess-retry-1',
          mode: 'awareness',
          status: 'active',
          duration_minutes: 15,
          hard_cap_minutes: 15,
          remaining_seconds: 900,
          decimal_packs: ['d330'],
          revision: 1,
          idempotent: true,
        };
      }
      return {};
    });
    configureIntakeSessionBackend(recorder.backend);

    render(<IntakeSessionPill />);
    fireEvent.change(screen.getByLabelText('Quick /intake prompt'), {
      target: { value: 'Morning brief d330' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start intake' }));

    await waitFor(() => {
      expect(screen.getByTestId('intake-pending-retry')).toBeInTheDocument();
    });
    expect(recorder.getStoredOp()?.request_key).toBe(keys[0]);

    fireEvent.click(screen.getByTestId('intake-pending-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('intake-session-pill')).toHaveAttribute('data-session-id', 'sess-retry-1');
    });
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(recorder.getStoredOp()).toBeNull();
  });

  // intake-completion-drawer/REQ-038
  it('opens IntakeCompletionDrawer on Complete, executes command_intake_mode(action=complete), and stays non-terminal on unmet_checks', async () => {
    const recorder = createRecordingBackend((tool, args) => {
      if (tool === 'command_intake_mode' && args.action === 'complete') {
        return {
          session_id: String(args.session_id),
          status: 'active',
          revision: 2,
          exit_gate_passed: false,
          passing_checks: [{ code: 'intent_recorded', label: 'Intent recorded' }],
          unmet_checks: [{ code: 'awareness:watermark_not_advanced', label: 'Advance watermark' }],
        };
      }
      return {};
    });
    configureIntakeSessionBackend(recorder.backend);

    const active = startIntakeSession({
      sessionId: 'sess-complete-block',
      mode: 'awareness',
      durationMinutes: 45,
      decimalPacks: ['d330'],
    });

    render(<IntakeSessionPill />);
    fireEvent.click(screen.getByTestId('intake-complete-button'));

    await waitFor(() => {
      expect(screen.getByTestId('completion-blocked-banner')).toBeInTheDocument();
    });

    expect(recorder.savedOps.some((op) => op.kind === 'complete' && op.sessionId === active.sessionId)).toBe(true);
    expect(recorder.calls.filter((c) => c.tool === 'command_intake_mode' && c.args.action === 'complete')).toHaveLength(1);
    expect(screen.getByTestId('completion-passing-check-intent_recorded')).toBeInTheDocument();
    expect(screen.getByTestId('completion-unmet-check-awareness:watermark_not_advanced')).toBeInTheDocument();
    expect(screen.getByTestId('completion-jump-awareness:watermark_not_advanced').getAttribute('href'))
      .toContain('/information-intake?tab=awareness&session=sess-complete-block');
    expect(getIntakeSessionById(active.sessionId)?.status).toBe('active');
    expect(recorder.getStoredOp()).toBeNull();
  });

  // intake-completion-drawer/REQ-038
  it('keeps IntakeCompletionDrawer mounted with passing checks after Complete passes', async () => {
    const recorder = createRecordingBackend((tool, args) => {
      if (tool === 'command_intake_mode' && args.action === 'complete') {
        return {
          session_id: String(args.session_id),
          status: 'completed',
          revision: 3,
          exit_gate_passed: true,
          passing_checks: [{ code: 'timebox_met', label: 'Timebox met' }],
          unmet_checks: [],
        };
      }
      return {};
    });
    configureIntakeSessionBackend(recorder.backend);

    const active = startIntakeSession({
      sessionId: 'sess-complete-pass',
      mode: 'exploration',
      durationMinutes: 90,
      decimalPacks: ['d330'],
    });

    render(<IntakeSessionPill />);
    fireEvent.click(screen.getByTestId('intake-complete-button'));

    await waitFor(() => {
      expect(screen.getByTestId('completion-exit-gate-badge')).toHaveTextContent('Exit contract passed');
    });
    expect(screen.getByTestId('completion-passing-check-timebox_met')).toBeInTheDocument();
    expect(getIntakeSessionById(active.sessionId)?.status).toBe('completed');
    expect(recorder.getStoredOp()).toBeNull();
  });
});
