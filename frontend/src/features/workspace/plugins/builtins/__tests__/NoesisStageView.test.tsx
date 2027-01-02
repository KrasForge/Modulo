import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NOESIS_STAGE_VIEWS } from '../noesisStages';
import { NoesisStageView } from '../NoesisStageView';

const mock = vi.hoisted(() => ({
  intakeCall: vi.fn(),
  intakePreflight: vi.fn(),
  navigate: vi.fn(),
  preferences: { namespace: 'research', lastSessionId: 'sess-stage-1' as string | undefined },
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mock.navigate,
  };
});

vi.mock('../../usePluginState', () => ({
  usePluginState: () => ({
    value: mock.preferences,
    ready: true,
    pending: false,
    set: vi.fn(),
  }),
}));

vi.mock('../noesisIntakeApi', () => ({
  intakeCall: mock.intakeCall,
  intakePreflight: mock.intakePreflight,
}));

vi.mock('../../../useIncomingHandoff', () => ({
  useIncomingHandoff: () => ({ handoff: undefined, complete: vi.fn(), consume: vi.fn() }),
  handoffText: () => '',
}));

vi.mock('../../../FlowControls', () => ({
  HandOffMenu: () => <div data-testid="mock-handoff-menu" />,
}));

vi.mock('../NoesisDecisionView', () => ({ NoesisDecisionView: () => <div data-testid="stub-decision" /> }));
vi.mock('../NoesisProblemView', () => ({ NoesisProblemView: () => <div data-testid="stub-problem" /> }));
vi.mock('../NoesisPlaybookView', () => ({ NoesisPlaybookView: () => <div data-testid="stub-playbooks" /> }));
vi.mock('../NoesisPracticeView', () => ({ NoesisPracticeView: () => <div data-testid="stub-practice" /> }));
vi.mock('../NoesisCreationView', () => ({ NoesisCreationView: () => <div data-testid="stub-creation" /> }));
vi.mock('../NoesisMaintenanceView', () => ({ NoesisMaintenanceView: () => <div data-testid="stub-maintenance" /> }));
vi.mock('../NoesisIterationView', () => ({ NoesisIterationView: () => <div data-testid="stub-iteration" /> }));

beforeEach(() => {
  vi.clearAllMocks();
  mock.preferences = { namespace: 'research', lastSessionId: 'sess-stage-1' };
  mock.intakePreflight.mockResolvedValue({ available: true });
  mock.intakeCall.mockImplementation(async (tool: string, args: Record<string, unknown>) => {
    if (tool === 'inspect_intake_mode') {
      return {
        session_id: 'sess-stage-1',
        mode: 'exploration',
        status: 'active',
        revision: 2,
        inputs: { intent: 'Investigate exit contract UX' },
      };
    }
    if (tool === 'command_intake_mode' && args.action === 'complete') {
      return {
        session_id: 'sess-stage-1',
        status: 'active',
        revision: 2,
        exit_gate_passed: false,
        passing_checks: [{ code: 'intent_recorded', label: 'Intent recorded' }],
        unmet_checks: [
          {
            code: 'awareness:watermark_not_advanced',
            label: 'Advance awareness watermark',
            detail: 'Still behind current watermark',
          },
        ],
      };
    }
    return {};
  });
});

afterEach(() => {
  cleanup();
});

describe('NoesisStageView completion drawer', () => {
  // intake-completion-drawer/REQ-038
  it.each(NOESIS_STAGE_VIEWS.map((view) => view.stage))(
    'opens IntakeCompletionDrawer and executes command_intake_mode(action=complete) on %s stage',
    async (stage) => {
      render(
        <MemoryRouter>
          <NoesisStageView stage={stage} />
        </MemoryRouter>,
      );

      const completeButton = await waitFor(() => {
        const button = screen.getByTestId(`noesis-stage-complete-${stage}`);
        expect(button).not.toBeDisabled();
        return button;
      });

      fireEvent.click(completeButton);

      await waitFor(() => {
        expect(screen.getByTestId('completion-blocked-banner')).toBeInTheDocument();
      });

      expect(mock.intakeCall).toHaveBeenCalledWith(
        'command_intake_mode',
        expect.objectContaining({
          namespace: 'research',
          session_id: 'sess-stage-1',
          expected_revision: 2,
          action: 'complete',
        }),
      );
      expect(screen.getByTestId('completion-passing-check-intent_recorded')).toBeInTheDocument();
      expect(screen.getByTestId('completion-unmet-check-awareness:watermark_not_advanced')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('completion-jump-awareness:watermark_not_advanced'));
      expect(mock.navigate).toHaveBeenCalledWith(
        expect.stringContaining('/information-intake?tab=awareness&session=sess-stage-1'),
      );
    },
  );

  // intake-completion-drawer/REQ-038
  it('marks session completed and disables Complete when exit_gate_passed is true', async () => {
    mock.intakeCall.mockImplementation(async (tool: string, args: Record<string, unknown>) => {
      if (tool === 'inspect_intake_mode') {
        return {
          session_id: 'sess-stage-1',
          mode: 'decision_support',
          status: 'active',
          revision: 4,
          inputs: { intent: 'Finalize choice' },
        };
      }
      if (tool === 'command_intake_mode' && args.action === 'complete') {
        return {
          session_id: 'sess-stage-1',
          status: 'completed',
          revision: 5,
          exit_gate_passed: true,
          passing_checks: [{ code: 'decision_rationale', label: 'Rationale captured' }],
          unmet_checks: [],
        };
      }
      return {};
    });

    render(
      <MemoryRouter>
        <NoesisStageView stage="decision" />
      </MemoryRouter>,
    );

    const completeButton = await waitFor(() => {
      const button = screen.getByTestId('noesis-stage-complete-decision');
      expect(button).not.toBeDisabled();
      return button;
    });

    fireEvent.click(completeButton);

    await waitFor(() => {
      expect(screen.getByTestId('completion-exit-gate-badge')).toHaveTextContent('Exit contract passed');
    });
    expect(screen.getByTestId('completion-passing-check-decision_rationale')).toBeInTheDocument();
    expect(screen.getByTestId('noesis-stage-complete-decision')).toBeDisabled();
  });

  // intake-completion-drawer/REQ-038
  it('keeps Complete disabled when Noesis is unavailable', async () => {
    mock.intakePreflight.mockResolvedValue({ available: false, reason: 'bridge offline' });

    render(
      <MemoryRouter>
        <NoesisStageView stage="problem" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Noesis is unavailable');
    });
    expect(screen.getByTestId('noesis-stage-complete-problem')).toBeDisabled();
  });
});
