import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  defaultRemediationForUnmetCheck,
  IntakeCompletionDrawer,
  parseCompletionEvaluation,
} from '../IntakeCompletionDrawer';

afterEach(() => {
  cleanup();
});

describe('parseCompletionEvaluation', () => {
  // intake-completion-drawer/REQ-038
  it('fails closed when unmet_checks is non-empty or exit_gate_passed is false', () => {
    const contradictory = parseCompletionEvaluation(
      {
        session_id: 'sess-1',
        status: 'completed',
        exit_gate_passed: true,
        passing_checks: [{ code: 'timebox', label: 'Timebox met' }],
        unmet_checks: [{ code: 'awareness:watermark_not_advanced', detail: 'Watermark behind latest item' }],
      },
      { sessionId: 'sess-1', enclave: 'research', mode: 'awareness' },
    );

    expect(contradictory.exitGatePassed).toBe(false);
    expect(contradictory.status).toBe('active');
    expect(contradictory.passingChecks.map((c) => c.code)).toEqual(['timebox']);
    expect(contradictory.unmetChecks.map((c) => c.code)).toEqual(['awareness:watermark_not_advanced']);
    expect(contradictory.unmetChecks[0].remediation[0].href).toContain('/information-intake');

    const explicitFalse = parseCompletionEvaluation(
      { session_id: 'sess-2', status: 'completed', exit_gate_passed: false },
      { sessionId: 'sess-2', enclave: 'research' },
    );
    expect(explicitFalse.exitGatePassed).toBe(false);
    expect(explicitFalse.status).toBe('active');

    const missingFlagNonTerminal = parseCompletionEvaluation(
      { session_id: 'sess-3', status: 'active' },
      { sessionId: 'sess-3', enclave: 'research' },
    );
    expect(missingFlagNonTerminal.exitGatePassed).toBe(false);
  });

  // intake-completion-drawer/REQ-038
  it('treats duplicate check codes present in both passing and unmet lists as unmet', () => {
    const evaluation = parseCompletionEvaluation(
      {
        session_id: 'sess-dup',
        status: 'active',
        exit_gate_passed: false,
        passing_checks: ['evidence_cited', 'intent_recorded'],
        unmet_completion_checks: ['evidence_cited'],
      },
      { sessionId: 'sess-dup', enclave: 'research' },
    );

    expect(evaluation.passingChecks.map((c) => c.code)).toEqual(['intent_recorded']);
    expect(evaluation.unmetChecks.map((c) => c.code)).toEqual(['evidence_cited']);
  });

  // intake-completion-drawer/REQ-038
  it('parses unified checks[] arrays and provides deterministic remediation jumps for every check', () => {
    const evaluation = parseCompletionEvaluation(
      {
        session_id: 'sess-checks',
        status: 'active',
        exit_gate_passed: false,
        checks: [
          { code: 'sources_attached', label: 'Sources attached', passed: true },
          { code: 'stability_review_missing', title: 'Stability review required', status: 'unmet' },
        ],
      },
      { sessionId: 'sess-checks', enclave: 'research' },
    );

    expect(evaluation.passingChecks).toHaveLength(1);
    expect(evaluation.unmetChecks).toHaveLength(1);
    expect(evaluation.unmetChecks[0].remediation[0].href).toContain('/noesis-iteration?session=sess-checks');
  });

  // intake-completion-drawer/REQ-038
  it('maps domain check codes to direct remediation routes', () => {
    expect(defaultRemediationForUnmetCheck('awareness:watermark_not_advanced', { sessionId: 's1' }).href)
      .toContain('/information-intake?tab=awareness&session=s1');
    expect(defaultRemediationForUnmetCheck('timebox_or_escalation', { sessionId: 's1' }).href)
      .toContain('remediate=escalation');
    expect(defaultRemediationForUnmetCheck('maintenance_health', { sessionId: 's1' }).href)
      .toContain('/noesis-maintenance?session=s1');
    expect(defaultRemediationForUnmetCheck('problem_root_cause', { sessionId: 's1' }).href)
      .toContain('/noesis-problem?session=s1');
    expect(defaultRemediationForUnmetCheck('decision_rationale', { sessionId: 's1' }).href)
      .toContain('/noesis-decision?session=s1');
    expect(defaultRemediationForUnmetCheck('enclave_scope_missing', { sessionId: 's1' }).href)
      .toBe('/settings?section=integrations');
    expect(defaultRemediationForUnmetCheck('custom_unknown_gate', { sessionId: 's1' }).href)
      .toContain('/information-intake?session=s1&check=custom_unknown_gate');
  });
});

describe('IntakeCompletionDrawer', () => {
  // intake-completion-drawer/REQ-038
  it('renders every passing check and every unmet_checks item with 1-click jump or inline remediation', async () => {
    const onExecuteComplete = vi.fn().mockResolvedValue({
      session_id: 'sess-aw-1',
      status: 'active',
      revision: 2,
      exit_gate_passed: false,
      passing_checks: [
        { code: 'intent_recorded', label: 'Session intent recorded', detail: 'Bounded question present' },
        { code: 'sources_reviewed', label: 'Sources reviewed' },
      ],
      unmet_checks: [
        {
          code: 'awareness:watermark_not_advanced',
          label: 'Advance awareness watermark',
          detail: 'Watermark lags by 3 items',
          remediation: [
            {
              label: 'Advance watermark now',
              tool: 'advance_awareness_watermark',
              args: { watermark: 42 },
            },
          ],
        },
        {
          code: 'evidence_citation_missing',
          label: 'Missing citation link',
          href: '/information-intake?tab=sources&session=sess-aw-1',
          jump_label: 'Add citation',
        },
      ],
    });
    const onJump = vi.fn();
    const onBlocked = vi.fn();
    const onCompleted = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <IntakeCompletionDrawer
        open
        onOpenChange={onOpenChange}
        sessionId="sess-aw-1"
        enclave="research"
        mode="awareness"
        expectedRevision={1}
        title="Awareness"
        onExecuteComplete={onExecuteComplete}
        onJump={onJump}
        onBlocked={onBlocked}
        onCompleted={onCompleted}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('completion-blocked-banner')).toBeInTheDocument();
    });

    expect(onExecuteComplete).toHaveBeenCalledTimes(1);
    expect(onExecuteComplete).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'sess-aw-1',
      enclave: 'research',
      expectedRevision: 1,
    }));
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(onCompleted).not.toHaveBeenCalled();

    expect(screen.getByTestId('completion-passing-check-intent_recorded')).toBeInTheDocument();
    expect(screen.getByTestId('completion-passing-check-sources_reviewed')).toBeInTheDocument();
    expect(screen.getByTestId('completion-unmet-check-awareness:watermark_not_advanced')).toBeInTheDocument();
    expect(screen.getByTestId('completion-unmet-check-evidence_citation_missing')).toBeInTheDocument();
    expect(screen.getByTestId('completion-inline-remediate-awareness:watermark_not_advanced')).toBeInTheDocument();

    const drawer = screen.getByTestId('intake-completion-drawer');
    expect(drawer.innerHTML).not.toMatch(/animate-(pulse|ping|bounce)/);

    fireEvent.click(screen.getByTestId('completion-jump-evidence_citation_missing'));
    expect(onJump).toHaveBeenCalledWith(
      '/information-intake?tab=sources&session=sess-aw-1',
      expect.objectContaining({ code: 'evidence_citation_missing' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // intake-completion-drawer/REQ-038
  it('runs inline remediation and re-executes command_intake_mode(action=complete) to pass exit gate', async () => {
    const onExecuteComplete = vi.fn()
      .mockResolvedValueOnce({
        session_id: 'sess-rem-1',
        status: 'active',
        revision: 2,
        exit_gate_passed: false,
        passing_checks: [{ code: 'intent_recorded', label: 'Intent recorded' }],
        unmet_checks: [
          {
            code: 'awareness:watermark_not_advanced',
            label: 'Advance awareness watermark',
            inline_action: {
              id: 'advance',
              label: 'Advance watermark',
              tool: 'advance_awareness_watermark',
              args: { watermark: 99 },
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        session_id: 'sess-rem-1',
        status: 'completed',
        revision: 3,
        exit_gate_passed: true,
        passing_checks: [
          { code: 'intent_recorded', label: 'Intent recorded' },
          { code: 'awareness:watermark_not_advanced', label: 'Awareness watermark advanced' },
        ],
        unmet_checks: [],
      });
    const onInlineRemediate = vi.fn().mockResolvedValue(undefined);
    const onCompleted = vi.fn();

    render(
      <IntakeCompletionDrawer
        open
        onOpenChange={vi.fn()}
        sessionId="sess-rem-1"
        enclave="research"
        onExecuteComplete={onExecuteComplete}
        onInlineRemediate={onInlineRemediate}
        onCompleted={onCompleted}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('completion-inline-remediate-awareness:watermark_not_advanced')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('completion-inline-remediate-awareness:watermark_not_advanced'));

    await waitFor(() => {
      expect(screen.getByTestId('completion-exit-gate-badge')).toHaveTextContent('Exit contract passed');
    });

    expect(onInlineRemediate).toHaveBeenCalledTimes(1);
    expect(onExecuteComplete).toHaveBeenCalledTimes(2);
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('completion-passing-check-awareness:watermark_not_advanced')).toBeInTheDocument();
  });

  // intake-completion-drawer/REQ-038
  it('stays fail-closed when inline remediation or complete fails and supports Retry complete', async () => {
    const onExecuteComplete = vi.fn()
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({
        session_id: 'sess-err-1',
        status: 'completed',
        exit_gate_passed: true,
        passing_checks: [{ code: 'all_ok', label: 'All checks passed' }],
        unmet_checks: [],
      });
    const onCompleted = vi.fn();

    render(
      <IntakeCompletionDrawer
        open
        onOpenChange={vi.fn()}
        sessionId="sess-err-1"
        enclave="research"
        onExecuteComplete={onExecuteComplete}
        onCompleted={onCompleted}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('completion-error')).toHaveTextContent('Network timeout');
    });
    expect(onCompleted).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('completion-retry-button'));
    await waitFor(() => {
      expect(screen.getByTestId('completion-exit-gate-badge')).toHaveTextContent('Exit contract passed');
    });
    expect(onExecuteComplete).toHaveBeenCalledTimes(2);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  // intake-completion-drawer/REQ-038
  it('displays inline remediation errors without closing or marking the session completed', async () => {
    const onExecuteComplete = vi.fn().mockResolvedValue({
      session_id: 'sess-rem-err',
      status: 'active',
      exit_gate_passed: false,
      passing_checks: [],
      unmet_checks: [
        {
          code: 'awareness:watermark_not_advanced',
          inline_action: { id: 'advance', label: 'Advance watermark', tool: 'advance_awareness_watermark' },
        },
      ],
    });
    const onInlineRemediate = vi.fn().mockRejectedValue(new Error('Watermark conflict'));
    const onCompleted = vi.fn();

    render(
      <IntakeCompletionDrawer
        open
        onOpenChange={vi.fn()}
        sessionId="sess-rem-err"
        enclave="research"
        onExecuteComplete={onExecuteComplete}
        onInlineRemediate={onInlineRemediate}
        onCompleted={onCompleted}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('completion-inline-remediate-awareness:watermark_not_advanced')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('completion-inline-remediate-awareness:watermark_not_advanced'));

    await waitFor(() => {
      expect(screen.getByTestId('completion-remediation-error')).toHaveTextContent('Watermark conflict');
    });
    expect(onExecuteComplete).toHaveBeenCalledTimes(1);
    expect(onCompleted).not.toHaveBeenCalled();
    expect(screen.getByTestId('completion-blocked-banner')).toBeInTheDocument();
  });
});
