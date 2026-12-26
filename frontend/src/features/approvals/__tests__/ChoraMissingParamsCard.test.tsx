import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChoraMissingParamsCard } from '../ChoraMissingParamsCard';
import { isChoraMissingParamsCard } from '../choraMissingParams';
import { inboxCards, type InboxCard } from '../inboxCards';

const strictMissingParamsCard: InboxCard = {
  id: 'card-chora-01',
  source: 'chora',
  externalId: 'chora:params:praxis_worktree_flock_contention',
  kind: 'chora_missing_params',
  title: 'Chora Missing Parameters: praxis_worktree_flock_contention',
  summary: 'Halted before trajectory 0 due to unbound flock_timeout_ms.',
  artifactRef: 'chora://models/praxis_worktree_flock_contention/needs-parameters',
  artifactSha256: 'c'.repeat(64),
  payload: {
    schema: 'chora.needs_parameters-v1',
    model_id: 'praxis_worktree_flock_contention',
    model_sha256: 'c'.repeat(64),
    allow_caller_assumed: false,
    missing_parameters: [
      {
        key: 'flock_timeout_ms',
        type: 'u64',
        unit: 'ms',
        description: 'Maximum wait time on heavy_solver.flock',
      },
    ],
  },
  revision: 1,
  state: 'OPEN',
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z',
};

const exploratoryMissingParamsCard: InboxCard = {
  ...strictMissingParamsCard,
  id: 'card-chora-02',
  payload: {
    ...strictMissingParamsCard.payload,
    model_id: 'life_personal_runway_stress_test',
    allow_caller_assumed: true,
    missing_parameters: [
      { key: 'emergency_expense_eur', type: 'f64', unit: 'EUR' },
    ],
  },
};

describe('ChoraMissingParamsCard (ADR-0017 MODULO-230 inbox.chora_missing_params)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView ??= () => undefined;
  });

  it('recognizes chora_missing_params cards and forbids caller_assumed in strict zero-guess mode', async () => {
    expect(isChoraMissingParamsCard(strictMissingParamsCard)).toBe(true);
    const resolveSpy = vi.spyOn(inboxCards, 'resolve').mockResolvedValue({
      id: 'rcpt-chora-1',
      outcome: 'APPROVED',
      artifactSha256: strictMissingParamsCard.artifactSha256,
      delivery: null,
    });
    const onDecided = vi.fn();

    render(
      <ChoraMissingParamsCard
        card={strictMissingParamsCard}
        outcomes={['APPROVED', 'REJECTED']}
        onDecided={onDecided}
      />,
    );

    const cardEl = screen.getByTestId('chora-missing-params-card');
    expect(cardEl).toHaveAttribute('data-plugin-id', 'inbox.chora_missing_params');
    expect(screen.getByTestId('chora-params-policy-badge')).toHaveTextContent(
      'strict zero-guess: caller_assumed forbidden',
    );

    // caller_assumed is not offered in strict mode
    const sourceTrigger = screen.getByLabelText('flock_timeout_ms source_kind');
    fireEvent.click(sourceTrigger);
    const optionValues = screen.getAllByRole('option').map((o) => o.textContent?.trim());
    expect(optionValues).not.toContain('caller_assumed');
    expect(optionValues).toEqual(['ast_extracted', 'metron_attested', 'noesis_cited', 'morphe_lumped']);
    fireEvent.click(sourceTrigger);

    // Submitting with empty value blocks client-side
    fireEvent.click(screen.getByRole('button', { name: 'Bind Parameters & Sign' }));
    expect(screen.getByTestId('chora-params-error')).toHaveTextContent(/still unbound/i);
    expect(resolveSpy).not.toHaveBeenCalled();

    // Value without source_ref blocks for attested/extracted sources
    fireEvent.change(screen.getByLabelText('flock_timeout_ms value'), { target: { value: '30000' } });
    fireEvent.click(sourceTrigger);
    fireEvent.click(screen.getByRole('option', { name: 'ast_extracted' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bind Parameters & Sign' }));
    expect(screen.getByTestId('chora-params-error')).toHaveTextContent(/requires a source_ref/i);
    expect(resolveSpy).not.toHaveBeenCalled();

    // Binding value + provenance submits signed resolution with parameterBindings
    fireEvent.change(screen.getByLabelText('flock_timeout_ms source_ref'), {
      target: { value: 'repo://Praxis/src/praxis/worktree.py#L42' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bind Parameters & Sign' }));

    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    expect(resolveSpy).toHaveBeenCalledWith(
      strictMissingParamsCard,
      'APPROVED',
      expect.stringContaining('flock_timeout_ms=30000[ast_extracted]'),
      undefined,
      [
        {
          key: 'flock_timeout_ms',
          value: '30000',
          source_kind: 'ast_extracted',
          source_ref: 'repo://Praxis/src/praxis/worktree.py#L42',
          source_digest: '',
        },
      ],
    );
    expect(onDecided).toHaveBeenCalledWith(expect.stringContaining('parameters bound with provenance'));
  });

  it('offers caller_assumed when allow_caller_assumed is true (exploratory mode)', async () => {
    const resolveSpy = vi.spyOn(inboxCards, 'resolve').mockResolvedValue({
      id: 'rcpt-chora-2',
      outcome: 'APPROVED',
      artifactSha256: exploratoryMissingParamsCard.artifactSha256,
      delivery: null,
    });
    const onDecided = vi.fn();

    render(
      <ChoraMissingParamsCard
        card={exploratoryMissingParamsCard}
        outcomes={['APPROVED', 'REJECTED']}
        onDecided={onDecided}
      />,
    );

    expect(screen.getByTestId('chora-params-policy-badge')).toHaveTextContent(
      'exploratory: caller_assumed allowed',
    );
    const sourceTrigger = screen.getByLabelText('emergency_expense_eur source_kind');
    fireEvent.click(sourceTrigger);
    expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toContain('caller_assumed');
    fireEvent.click(sourceTrigger);

    fireEvent.change(screen.getByLabelText('emergency_expense_eur value'), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bind Parameters & Sign' }));

    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    expect(resolveSpy).toHaveBeenCalledWith(
      exploratoryMissingParamsCard,
      'APPROVED',
      expect.stringContaining('emergency_expense_eur=1500[caller_assumed]'),
      undefined,
      [
        {
          key: 'emergency_expense_eur',
          value: '1500',
          source_kind: 'caller_assumed',
          source_ref: '',
          source_digest: '',
        },
      ],
    );
  });
});
