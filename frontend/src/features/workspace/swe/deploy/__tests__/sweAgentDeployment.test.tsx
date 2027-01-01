import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SwePackage } from '../../sweApi';
import { DeployAgentsToolbarButton } from '../DeployAgentsToolbarButton';
import { SweAgentDeploySheet } from '../SweAgentDeploySheet';
import { SweCellSteeringCard } from '../SweCellSteeringCard';
import { SweLiveWaveStrip } from '../SweLiveWaveStrip';
import { useSweDeployments } from '../useSweDeployments';
import { sweDeployApi, SweDeployError, type DeploymentRun, type PreflightDeployPlan } from '../sweDeployApi';

function makePkg(overrides: Partial<SwePackage> = {}): SwePackage {
  return {
    package_id: 'pkg-1',
    repo: 'KrasForge/Modulo',
    mission_id: null,
    parent_id: null,
    wbs_code: '1.1',
    title: 'Implement wave compiler',
    pbs_component_ref: 'backend/src/main/java/com/modulo/swe/',
    story_backbone_step: 'Plan',
    release_slice: 'v1.0',
    preconditions: '',
    out_of_scope: '',
    design_note: '',
    open_questions: [],
    acceptance_ears_json: [{ id: 'REQ-001', text: 'WHEN called, the system SHALL compile waves.' }],
    hill_position_pct: 65,
    wsjf_business_value: 8,
    wsjf_time_criticality: 8,
    wsjf_risk_reduction: 8,
    pert_optimistic_min: 30,
    pert_likely_min: 60,
    pert_pessimistic_min: 120,
    resource: 'agent',
    expedite: false,
    milestone: false,
    change_capsule_id: null,
    pr_number: null,
    status: 'ready',
    revision: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makePreflight(overrides: Partial<PreflightDeployPlan> = {}): PreflightDeployPlan {
  return {
    plan_id: 'krasforge-modulo',
    repo: 'KrasForge/Modulo',
    enclave: 'internal_eng',
    base_commit_sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    capsule_sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    max_active_worktrees: 4,
    cloud_pools_locked: false,
    recommended_pool: 'auto',
    quota_floor_pct: 20,
    quota_parked_expected: false,
    quota: { pools: [{ id: 'claude', remaining_pct: 72 }] },
    ready_count: 2,
    blocked_count: 0,
    waves: [
      {
        wave_index: 0,
        label: 'Wave 0 — Immediate parallel worktrees',
        cells: [
          {
            package_id: 'pkg-1',
            wbs_code: '1.1',
            title: 'Implement wave compiler',
            wave_index: 0,
            wsjf: 24,
            expedite: false,
            component: 'backend/src/main/java/com/modulo/swe/',
            predicted_files: ['backend/src/main/java/com/modulo/swe/'],
            worktree_branch: 'agent/wbs-1-1-implement-wave-compiler',
            parent_branch: 'main',
            stacked_after_wbs: [],
            dependency_wbs: [],
          },
        ],
      },
      {
        wave_index: 1,
        label: 'Wave 1 — Stacked follow-up',
        cells: [
          {
            package_id: 'pkg-2',
            wbs_code: '1.2',
            title: 'Add wave controller',
            wave_index: 1,
            wsjf: 18,
            expedite: false,
            component: 'backend/src/main/java/com/modulo/swe/',
            predicted_files: ['backend/src/main/java/com/modulo/swe/'],
            worktree_branch: 'stack/krasforge-modulo/wave-1/wbs-1-2-add-wave-controller',
            parent_branch: 'agent/wbs-1-1-implement-wave-compiler',
            stacked_after_wbs: ['1.1'],
            dependency_wbs: [],
          },
        ],
      },
    ],
    held_back: [],
    dsm_cycles: [],
    ...overrides,
  };
}

function makeRun(overrides: Partial<DeploymentRun> = {}): DeploymentRun {
  return {
    deployment_id: 'dep-1',
    repo: 'KrasForge/Modulo',
    plan_id: 'krasforge-modulo',
    base_commit_sha: 'aaaa',
    capsule_sha256: 'bbbb',
    approval_receipt_id: 'swe-deploy-123456',
    approval_signature: 'sig-v1:abc',
    wave_handoff_mode: 'manual_gate',
    selected_pool: 'auto',
    max_active_worktrees: 4,
    status: 'running',
    current_wave_index: 0,
    wave_plan_json: [],
    cells: [
      {
        cell_id: 'cell-1',
        deployment_id: 'dep-1',
        package_id: 'pkg-1',
        wbs_code: '1.1',
        package_title: 'Implement wave compiler',
        wave_index: 0,
        worktree_branch: 'agent/wbs-1-1',
        parent_branch: 'main',
        predicted_files_json: ['backend/src/main/java/com/modulo/swe/'],
        praxis_process_id: 'proc-1',
        pool_assigned: 'auto',
        status: 'running',
        pr_number: null,
        steering_notes_json: [],
        started_at: '2026-01-01T00:00:00Z',
        finished_at: null,
        updated_at: '2026-01-01T00:00:00Z',
      },
    ],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('SWE Agent Wave Deployment UI (PR #168-C)', () => {
  it('renders all four adaptive toolbar states (Compile & deploy, Deploy agents, Review blockers, Agents running)', () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();

    // State A: Uncompiled downhill WBS (no change_capsule_id yet)
    const { rerender } = render(
      <DeployAgentsToolbarButton
        leaves={[makePkg({ change_capsule_id: null })]}
        activeRun={null}
        preflight={null}
        preflighting={false}
        maxSlots={4}
        onOpenSheet={onOpen}
        onToggleStrip={onToggle}
      />,
    );
    const compileBtn = screen.getByRole('button', { name: /Compile & deploy \(1\)/i });
    fireEvent.click(compileBtn);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // State B: Ready to deploy (compiled capsule present)
    rerender(
      <DeployAgentsToolbarButton
        leaves={[makePkg({ change_capsule_id: 'wbs-1-1-compiler' })]}
        activeRun={null}
        preflight={null}
        preflighting={false}
        maxSlots={4}
        onOpenSheet={onOpen}
        onToggleStrip={onToggle}
      />,
    );
    const deployBtn = screen.getByRole('button', { name: /Deploy agents \(1 ready\)/i });
    fireEvent.click(deployBtn);
    expect(onOpen).toHaveBeenCalledTimes(2);

    // State C: Blocked / Uphill only
    rerender(
      <DeployAgentsToolbarButton
        leaves={[makePkg({ hill_position_pct: 25, acceptance_ears_json: [] })]}
        activeRun={null}
        preflight={null}
        preflighting={false}
        maxSlots={4}
        onOpenSheet={onOpen}
        onToggleStrip={onToggle}
      />,
    );
    expect(screen.getByRole('button', { name: /Review blockers \(1\)/i })).toBeInTheDocument();

    // State D: Active wave running (click toggles Live Wave Strip)
    rerender(
      <DeployAgentsToolbarButton
        leaves={[makePkg()]}
        activeRun={makeRun()}
        preflight={null}
        preflighting={false}
        maxSlots={4}
        onOpenSheet={onOpen}
        onToggleStrip={onToggle}
      />,
    );
    const liveBtn = screen.getByRole('button', { name: /Agents running \(1\/4\)/i });
    fireEvent.click(liveBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('SAB-DEPLOY-04: auto-expands capsule digest delta diff and blocks launch on 409 ArtifactDrift', () => {
    const onRefresh = vi.fn();
    const onLaunch = vi.fn(async () => {});
    const driftErr = new SweDeployError(409, 'ArtifactDrift', {
      expected_capsule_sha256: 'expected-digest-111',
      actual_capsule_sha256: 'actual-digest-222',
      actual_base_commit_sha: 'deadbeef1234',
    });

    render(
      <SweAgentDeploySheet
        open={true}
        onOpenChange={() => {}}
        preflight={makePreflight()}
        preflighting={false}
        launching={false}
        error={driftErr}
        onRefreshPreflight={onRefresh}
        onLaunch={onLaunch}
      />,
    );

    expect(screen.getByText(/Artifact drift detected/i)).toBeInTheDocument();
    expect(screen.getByText(/capsule_sha256:/i)).toBeVisible();
    expect(screen.getByText(/expected-digest-111/i)).toBeVisible();
    expect(screen.getByText(/actual-digest-222/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /Approve, Sign & Deploy/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Re-compile preflight/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('SAB-DEPLOY-05: locks cloud pools in TLP:RED enclaves and warns on <=20% quota floor', () => {
    const { rerender } = render(
      <SweAgentDeploySheet
        open={true}
        onOpenChange={() => {}}
        preflight={makePreflight({
          enclave: 'engagement_airgap',
          cloud_pools_locked: true,
          recommended_pool: 'local_llama',
        })}
        preflighting={false}
        launching={false}
        error={null}
        onRefreshPreflight={() => {}}
        onLaunch={async () => {}}
      />,
    );

    expect(screen.getByText(/TLP:RED locked/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Claude pool/i)).toBeDisabled();
    expect(screen.getByLabelText(/Local Llama/i)).not.toBeDisabled();

    rerender(
      <SweAgentDeploySheet
        open={true}
        onOpenChange={() => {}}
        preflight={makePreflight({
          enclave: 'internal_eng',
          cloud_pools_locked: false,
          quota_parked_expected: true,
        })}
        preflighting={false}
        launching={false}
        error={null}
        onRefreshPreflight={() => {}}
        onLaunch={async () => {}}
      />,
    );
    expect(screen.getByText(/quota_parked/i)).toBeInTheDocument();
  });

  it('supports per-cell selection, maxTurns, and Basanos reaudit-delta toggle in dispatch sheet', async () => {
    const onLaunch = vi.fn(async () => {});
    render(
      <SweAgentDeploySheet
        open={true}
        onOpenChange={() => {}}
        preflight={makePreflight()}
        preflighting={false}
        launching={false}
        error={null}
        onRefreshPreflight={() => {}}
        onLaunch={onLaunch}
      />,
    );

    // Uncheck second package so only pkg-1 launches
    fireEvent.click(screen.getByLabelText(/Include 1\.2 Add wave controller/i));
    fireEvent.change(screen.getByLabelText(/Max turns per cell/i), { target: { value: '16' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Approve, Sign & Deploy \(1\)/i }));
    });
    expect(onLaunch).toHaveBeenCalledWith(
      expect.objectContaining({
        packageIds: ['pkg-1'],
        maxTurns: 16,
        runBasanosReaudit: true,
        waveHandoffMode: 'auto_on_green',
      }),
    );
  });

  it('renders live wave strip, inspector steering card (i shortcut), and inline #048 arbitration', async () => {
    const onSelect = vi.fn();
    const onAdvance = vi.fn();
    const onSetHandoff = vi.fn();
    const onSteer = vi.fn(async () => {});
    const run = makeRun();

    const { rerender } = render(
      <>
        <SweLiveWaveStrip
          run={run}
          busy={false}
          onSelectPackage={onSelect}
          onPauseWave={() => {}}
          onResumeWave={() => {}}
          onAdvanceWave={onAdvance}
          onSetHandoff={onSetHandoff}
        />
        <SweCellSteeringCard run={run} cell={run.cells[0]} busy={false} onSteer={onSteer} />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /1\.1/i }));
    expect(onSelect).toHaveBeenCalledWith('pkg-1');

    fireEvent.click(screen.getByRole('button', { name: /Complete wave/i }));
    expect(onAdvance).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Auto-advance: off/i }));
    expect(onSetHandoff).toHaveBeenCalledWith('auto_on_green');

    // `i` shortcut focuses Steer agent input
    fireEvent.keyDown(window, { key: 'i' });
    expect(screen.getByLabelText(/Steer agent/i)).toHaveFocus();

    fireEvent.change(screen.getByLabelText(/Steer agent/i), { target: { value: 'Add edge-case test' } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText(/Steer agent/i).closest('form')!);
    });
    expect(onSteer).toHaveBeenCalledWith('inject_note', 'Add edge-case test');

    // Inline #048 arbitration when cell is pr_ready
    const arbCell = { ...run.cells[0], status: 'pr_ready' as const, mutant_kill_pct: 92 };
    rerender(<SweCellSteeringCard run={run} cell={arbCell} busy={false} onSteer={onSteer} />);
    expect(screen.getByText(/Mutants 92%/i)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Sign & merge \(#048\)/i }));
    });
    expect(onSteer).toHaveBeenCalledWith('sign_arbitration', 'Signed inline #048 diff arbitration');

    // Shift+R opens line-anchored Request Changes composer
    fireEvent.keyDown(window, { key: 'R', shiftKey: true });
    fireEvent.change(screen.getByLabelText(/Line anchor/i), { target: { value: 'src/governor.rs:42' } });
    fireEvent.change(screen.getByLabelText(/Revision comment/i), { target: { value: 'Use UnixStream' } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText(/Revision comment/i).closest('form')!);
    });
    expect(onSteer).toHaveBeenCalledWith('request_changes', 'src/governor.rs:42 — Use UnixStream');
  });

  it('shows the run that works, lets the person choose another, and reads it again', async () => {
    const gemini = makeRun({ deployment_id: 'dep-gemini', selected_pool: 'gemini' });
    gemini.cells = [{ ...gemini.cells[0], deployment_id: 'dep-gemini', status: 'pr_ready', pr_number: 199 }];
    const claude = makeRun({ deployment_id: 'dep-claude', selected_pool: 'claude', status: 'paused' });
    const done = makeRun({ deployment_id: 'dep-done', status: 'completed' });
    const list = vi.spyOn(sweDeployApi, 'list').mockResolvedValue({
      repo: 'KrasForge/Modulo', enclave: 'internal_eng', cloud_pools_locked: false, runs: [claude, done, gemini], active_run_count: 2, active_worktrees: 1,
    });
    vi.useFakeTimers();
    try {
      const { result, unmount } = renderHook(() => useSweDeployments('internal_eng', 'KrasForge/Modulo'));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(result.current.openRuns.map((r) => r.deployment_id)).toEqual(['dep-claude', 'dep-gemini']);
      expect(result.current.activeRun?.deployment_id).toBe('dep-gemini');
      expect(result.current.cellForPackage('pkg-1')?.run.deployment_id).toBe('dep-gemini');

      act(() => result.current.selectRun('dep-claude'));
      expect(result.current.activeRun?.deployment_id).toBe('dep-claude');
      expect(result.current.cellForPackage('pkg-1')?.run.deployment_id).toBe('dep-claude');

      const before = list.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(list.mock.calls.length).toBe(before + 1);
      unmount();
    } finally {
      vi.useRealTimers();
      list.mockRestore();
    }

    const strip = { busy: false, onSelectRun: () => {}, onPauseWave: () => {}, onResumeWave: () => {}, onAdvanceWave: () => {}, onSetHandoff: () => {} };
    const { rerender } = render(<SweLiveWaveStrip run={gemini} runs={[claude, gemini]} {...strip} />);
    expect(screen.getByRole('combobox', { name: 'Deployment run' })).toHaveTextContent(/gemini · running/);
    expect(screen.getByText('PR #199')).toBeInTheDocument();
    rerender(<SweLiveWaveStrip run={gemini} runs={[gemini]} {...strip} />);
    expect(screen.queryByRole('combobox', { name: 'Deployment run' })).not.toBeInTheDocument();
  });
});
