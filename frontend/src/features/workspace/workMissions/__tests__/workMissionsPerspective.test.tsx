import { fireEvent, render, screen, within } from '@testing-library/react';
import { Gauge, Shield } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkMissionsPerspective } from '../WorkMissionsPerspective';
import {
  MAX_TELEMETRY_RING_CAPACITY,
  appendTelemetryBounded,
  createDefaultWorkMissionsState,
  projectForEnclave,
  validateWorkMissionsDescriptor,
  type TelemetryEvent,
  type WorkMissionsStateV1,
} from '../workMissionsModel';
import type { ViewContribution } from '../../plugins/types';

vi.mock('../../mobile/usePhoneLayout', () => ({ usePhoneLayout: () => false }));

const FLIGHT_DECK_TAB = {
  id: 'flight-deck',
  label: 'Flight Deck',
  icon: Gauge,
  order: 0,
  mode: 'builtin',
  component: () => null,
} as unknown as ViewContribution;

const PRAXIS_TAB = {
  id: 'praxis-tasks',
  label: 'Praxis Tasks',
  icon: Shield,
  order: 20,
  mode: 'automation',
  component: () => <div>Praxis Cockpit</div>,
} as unknown as ViewContribution;

beforeEach(() => {
  localStorage.clear();
});

describe('Work & Missions Workspace Perspective Specification v1.0 (SAB-UI-01..05)', () => {
  it('SAB-UI-01: Zero Plugin #201 Gate — references strictly canonical closed-world plugins #001-#200', () => {
    const audit = validateWorkMissionsDescriptor();
    expect(audit.valid).toBe(true);
    expect(audit.totalClosedWorldPlugins).toBe(200);
    expect(audit.unknownPluginIds).toEqual([]);
    expect(audit.outOfRangePluginNumbers).toEqual([]);
    expect(audit.referencedPluginIds).toContain('core_ops.tlp_custody_firewall');
    expect(audit.referencedPluginIds).toContain('inbox.unified_triage_queue');
    expect(audit.referencedPluginIds).toContain('inbox.ed25519_signer_gate');
    expect(audit.referencedPluginIds).toContain('engineering.praxis_graph_monitor');
    expect(audit.referencedPluginIds).toContain('engineering.chora_sweep_dashboard');
  });

  it('SAB-UI-02: Cross-Enclave Timeline Zero-Leak Test — zero canary occurrences in view-store or DOM across enclaves', () => {
    const canary = 'CANARY_AIRGAP_991';
    const base = createDefaultWorkMissionsState();
    const seeded: WorkMissionsStateV1 = {
      ...base,
      active_enclave: 'internal_eng',
      missions: [
        base.missions[0],
        {
          ...base.missions[1],
          mission_id: 'M-99',
          title: `Airgapped Engagement ${canary}`,
          custody_tier: 'engagement_airgap',
          tlp: 'TLP:RED',
          status: 'active',
          wip_slot: 2,
          weekly_hours_target: 12.0,
          charter_markdown: `Secret scope ${canary}`,
          wikilinks: [`[[${canary}]]`],
        },
      ],
      human_tasks: [
        ...base.human_tasks.filter((t) => t.custody_tier === 'internal_eng'),
        {
          kind: 'human_task',
          id: 'ht-airgap-1',
          mission_id: 'M-99',
          custody_tier: 'engagement_airgap',
          title: `Audit Zero-Day ${canary}`,
          start_hhmm: '14:00',
          duration_min: 180,
          priority: 1,
          energy: 'Deep',
          completed: false,
          spec_markdown: `Exploit PoC ${canary}`,
          wikilinks: [`[[${canary}]]`],
          blocked_by: [],
          logged_minutes: 0,
        },
      ],
    };

    // 1. Verify projected view-store JSON contains 0 occurrences of CANARY_AIRGAP_991
    const projected = projectForEnclave(seeded, 'internal_eng');
    expect(JSON.stringify(projected)).not.toContain(canary);

    // 2. Render full UI in `internal_eng` and verify 0 DOM occurrences + opaque hatched envelope
    const { container } = render(
      <WorkMissionsPerspective
        tabs={[FLIGHT_DECK_TAB, PRAXIS_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        onSelectTab={vi.fn()}
        initialState={seeded}
        disableLivePolling
      />,
    );

    expect(container.innerHTML).not.toContain(canary);
    expect(screen.getByTestId('opaque-wip-slot-2')).toHaveTextContent('[LOCKED ENCLAVE SLOT]');
    const opaqueTimelineSlot = screen.getByTestId('opaque-capacity-slot-engagement_airgap');
    expect(opaqueTimelineSlot).toHaveTextContent('[ENGAGEMENT_AIRGAP • 3.0h Busy]');
  });

  it('SAB-UI-03: Manual Tick Prevention on System Gates — refuses manual completion on ◈ nodes and names required machine receipt', () => {
    render(
      <WorkMissionsPerspective
        tabs={[FLIGHT_DECK_TAB, PRAXIS_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        onSelectTab={vi.fn()}
        initialState={createDefaultWorkMissionsState()}
        disableLivePolling
      />,
    );

    // Click the ◈ badge on Praxis T1..T2 Worktrees
    const gateNode = screen.getByTestId('system-gate-node-sg-praxis-t1-t2');
    expect(gateNode).toHaveAttribute('data-gate-state', 'PAUSED_HUMAN_GATE');
    fireEvent.click(screen.getByTestId('system-gate-badge-sg-praxis-t1-t2'));

    // Refusal banner appears naming required receipt; state remains PAUSED_HUMAN_GATE
    const refusal = screen.getByTestId('system-gate-tick-refused-banner');
    expect(refusal).toHaveTextContent('swe_antislop_gate');
    expect(screen.getByTestId('system-gate-node-sg-praxis-t1-t2')).toHaveAttribute(
      'data-gate-state',
      'PAUSED_HUMAN_GATE',
    );

    // Focusing the ◈ node and pressing `x` also refuses manual completion
    fireEvent.click(gateNode);
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.getByTestId('system-gate-node-sg-praxis-t1-t2')).toHaveAttribute(
      'data-gate-state',
      'PAUSED_HUMAN_GATE',
    );
  });

  it('SAB-UI-04: Artifact Drift Mid-Sign Protection — rejects mutated capsule with 409 ArtifactDrift and refreshes diff; unblocks cleanly when intact', async () => {
    const base = createDefaultWorkMissionsState();
    const drifted: WorkMissionsStateV1 = {
      ...base,
      reviewer_gates: base.reviewer_gates.map((g, idx) =>
        idx === 0
          ? {
              ...g,
              // Simulate 1-byte mutation on disk after initial render
              current_artifact_sha256:
                'ffffffffc3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
            }
          : g,
      ),
    };

    render(
      <WorkMissionsPerspective
        tabs={[FLIGHT_DECK_TAB, PRAXIS_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        onSelectTab={vi.fn()}
        initialState={drifted}
        disableLivePolling
      />,
    );

    // Focus gate #047 and attempt to sign with `s` / button
    fireEvent.click(screen.getByTestId('unblock-gate-card-gate-047-chg-0412'));
    fireEvent.click(screen.getByTestId('sign-ed25519-gate-btn'));

    // Rejects with 409 ArtifactDrift and refreshes diff preview
    expect(screen.getByTestId('inspector-artifact-drift-alert')).toHaveTextContent(
      '409 ArtifactDrift',
    );
    expect(screen.getByTestId('inspector-gate-diff')).toHaveTextContent(
      'REFRESHED AFTER 409 ARTIFACT DRIFT',
    );
    // Gate remains in Unblock Strip and ◈ node remains PAUSED_HUMAN_GATE
    expect(screen.getByTestId('unblock-gate-card-gate-047-chg-0412')).toBeInTheDocument();
    expect(screen.getByTestId('system-gate-node-sg-praxis-t1-t2')).toHaveAttribute(
      'data-gate-state',
      'PAUSED_HUMAN_GATE',
    );

    // Re-signing after reviewing refreshed digest succeeds and transitions ◈ node to RUNNING_CELL
    fireEvent.click(screen.getByTestId('sign-ed25519-gate-btn'));
    expect(screen.queryByTestId('unblock-gate-card-gate-047-chg-0412')).not.toBeInTheDocument();
    expect(screen.getByTestId('system-gate-node-sg-praxis-t1-t2')).toHaveAttribute(
      'data-gate-state',
      'RUNNING_CELL',
    );
  });

  it('SAB-UI-05: 16 GB Compact Memory Budget — telemetry ring buffer stays strictly bounded across soak streams', () => {
    let ring: TelemetryEvent[] = [];
    for (let i = 0; i < 1500; i += 1) {
      ring = appendTelemetryBounded(ring, {
        id: `evt-${i}`,
        ts: '2026-12-27T11:00:00Z',
        source: 'praxis',
        summary: `tick ${i}`,
      });
    }
    expect(ring).toHaveLength(MAX_TELEMETRY_RING_CAPACITY);
    expect(ring[0].id).toBe(`evt-${1500 - MAX_TELEMETRY_RING_CAPACITY}`);
    expect(ring[ring.length - 1].id).toBe('evt-1499');
  });

  it('UI-INV-01 & SAB-LIFE-05: enforces 2/2 WIP swap dialog and resolves Clingo UNSAT overload back to OPTIMAL_SAT', () => {
    const base = createDefaultWorkMissionsState();
    const overloaded: WorkMissionsStateV1 = {
      ...base,
      human_tasks: [
        ...base.human_tasks,
        {
          kind: 'human_task',
          id: 'ht-overload-block',
          mission_id: 'M-14',
          custody_tier: 'internal_eng',
          title: 'Refactor CLI Flags Deep Slice',
          start_hhmm: '12:00',
          duration_min: 300,
          priority: 4,
          energy: 'Deep',
          completed: false,
          spec_markdown: 'Heavy block pushing deep work > 6.0h ceiling',
          wikilinks: [],
          blocked_by: [],
          logged_minutes: 0,
        },
      ],
    };

    render(
      <WorkMissionsPerspective
        tabs={[FLIGHT_DECK_TAB, PRAXIS_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        onSelectTab={vi.fn()}
        initialState={overloaded}
        disableLivePolling
      />,
    );

    // Clingo detects overload and shows [1]/[2]/[3] adjustment banner
    expect(screen.getByTestId('clingo-schedule-pill')).toHaveTextContent('Schedule overloaded');
    expect(screen.getByTestId('clingo-conflict-banner')).toBeInTheDocument();

    // Selecting [1] defers lowest-priority task and snaps back to balanced schedule
    fireEvent.click(screen.getByTestId('clingo-resolve-1'));
    expect(screen.getByTestId('clingo-schedule-pill')).toHaveTextContent('Schedule balanced');
    expect(screen.queryByTestId('clingo-conflict-banner')).not.toBeInTheDocument();

    // Expand Backlog and promote a 3rd staged mission M-16 when 2/2 WIP slots are full
    fireEvent.click(screen.getByRole('button', { name: /Backlog/ }));
    fireEvent.click(screen.getByTestId('activate-staged-M-16'));
    expect(screen.getByTestId('wip-swap-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('swap-into-slot-1'));
    expect(screen.queryByTestId('wip-swap-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-mission-card-M-16')).toBeInTheDocument();
  });

  it('SAB-UI-06 & v2.0 Chords: switches Overview/Dossier/Focus via 1/2/3 without intercepting Alt+1..6, supports Quick-Add, Undo, Workflow Launcher & Focus Split Extraction', () => {
    const globalAltSpy = vi.fn();
    const altListener = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'Digit1') globalAltSpy(e.defaultPrevented);
    };
    window.addEventListener('keydown', altListener);

    render(
      <WorkMissionsPerspective
        tabs={[FLIGHT_DECK_TAB, PRAXIS_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        onSelectTab={vi.fn()}
        initialState={createDefaultWorkMissionsState()}
        disableLivePolling
        ritualHourOverride={9}
      />,
    );

    // Morning Kickoff banner renders before 11:00
    expect(screen.getByTestId('morning-kickoff-banner')).toBeInTheDocument();

    // SAB-UI-06: Alt+1 inside Work & Missions is NOT intercepted (bubbles to global Hub switcher)
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(globalAltSpy).toHaveBeenCalledWith(false);
    window.removeEventListener('keydown', altListener);

    // Token-parsed Quick-Add (`n`) + 10s Undo (`Ctrl/Cmd+Z`)
    fireEvent.keyDown(window, { key: 'n' });
    const quickInput = screen.getByTestId('quick-add-task-input');
    fireEvent.change(quickInput, {
      target: { value: 'Verify Souffle guard @M-14 ~45m 11:30-12:15 !high /implement sub: Step A; Step B' },
    });
    fireEvent.submit(screen.getByTestId('quick-add-task-bar'));
    expect(screen.getByText('Verify Souffle guard')).toBeInTheDocument();
    expect(screen.getByTestId('undo-stack-toast')).toBeInTheDocument();

    // Undo cleanly reverts Quick-Add
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.queryByText('Verify Souffle guard')).not.toBeInTheDocument();

    // Inline Workflow Launcher (`r`) & Mission Tool Dock
    expect(screen.getByTestId('mission-tool-dock')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'r' });
    expect(screen.getByTestId('workflow-dispatch-drawer')).toBeInTheDocument();
    // Without an answer of the server there is nothing to start, and no run is made up (WorkflowDispatchDrawer.test.tsx)
    expect(screen.queryByTestId('workflow-launch-btn')).not.toBeInTheDocument();

    // Cycle Center Canvas lenses via Tab (Today -> Interactive SVG DAG -> 5-Lane Board)
    expect(screen.getByTestId('dual-track-timeline')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByTestId('interactive-dag-canvas')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByTestId('board-lens-surface')).toBeInTheDocument();

    // Dragging an attested ◈ system gate onto Done (`verified`) is refused (SAB-UI-03)
    fireEvent.drop(screen.getByTestId('board-lane-verified'), {
      dataTransfer: { getData: () => 'sg-praxis-t1-t2' },
    });
    expect(screen.getByTestId('system-gate-tick-refused-banner')).toHaveTextContent(
      'Attested System Gate',
    );

    // Plain key `2` switches to Mission Dossier
    fireEvent.keyDown(window, { key: '2' });
    expect(screen.getByTestId('altitude-mission-dossier')).toBeInTheDocument();
    expect(screen.getByTestId('chora-burndown-fan')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('run-shutdown-ritual-btn'));
    expect(screen.getByTestId('shutdown-ritual-summary')).toHaveTextContent('Shutdown complete');

    // Plain key `3` switches to Split-Pane Deep-Work Focus Studio
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByTestId('custody-focus-hairline')).toBeInTheDocument();
    expect(screen.getByTestId('altitude-deep-work-focus')).toHaveAttribute('data-split-mode', 'split');
    expect(screen.getByTestId('focus-reference-pane')).toBeInTheDocument();

    // Highlight CPG span and press Ctrl+Shift+F -> citation-anchored Decision inheriting TLP & enclave
    fireEvent.click(screen.getByTestId('ref-span-cpg-3'));
    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('focus-status-strip')).toHaveTextContent('TLP:AMBER');
    expect(screen.getByTestId('focus-status-strip')).toHaveTextContent('internal_eng');

    // Log distraction (`d`)
    fireEvent.keyDown(window, { key: 'd' });
    const popover = screen.getByTestId('distraction-popover');
    fireEvent.change(within(popover).getByLabelText('5-word distraction cause'), {
      target: { value: 'Slack ping about CI runner' },
    });
    fireEvent.submit(popover);
    expect(screen.getByText(/Distractions: 1/)).toBeInTheDocument();

    // Plain key `1` returns to Overview
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByTestId('altitude-flight-deck')).toBeInTheDocument();
  });
});
