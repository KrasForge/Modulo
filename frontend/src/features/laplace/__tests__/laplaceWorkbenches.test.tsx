import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IncidentPostmortemDesk } from '../IncidentPostmortemDesk';
import { LaplaceTraceViewer } from '../LaplaceTraceViewer';
import type {
  BasanosSeverityLink,
  LaplaceReceiptV1,
  LaplaceSliceV1,
  LaplaceTranscriptV1,
  PostmortemCapsuleSummary,
} from '../laplaceContracts';

const SHA_BIN = `sha256:${'1'.repeat(64)}`;
const SHA_TARGET = `sha256:${'2'.repeat(64)}`;
const SHA_SCHED = `sha256:${'3'.repeat(64)}`;
const SHA_TRANSCRIPT = `sha256:${'4'.repeat(64)}`;
const SHA_POST = `sha256:${'5'.repeat(64)}`;
const SHA_POST_DIVERGED = `sha256:${'6'.repeat(64)}`;
const SHA_SNAP = `sha256:${'7'.repeat(64)}`;

const SAMPLE_TRANSCRIPT: LaplaceTranscriptV1 = {
  schema: 'laplace.transcript-v1',
  transcript_id: 'tr_superblock_torn_flush_01',
  archive_uri: `artifact://${SHA_TRANSCRIPT}`,
  transcript_sha256: SHA_TRANSCRIPT,
  root_snapshot_sha256: SHA_SNAP,
  schedule: {
    schema: 'laplace.schedule-v1',
    schedule_id: 'sched_superblock_torn_flush_01',
    origin_witness_ref: `logos.witness-v1://${SHA_SCHED}`,
    master_seed: 20261226,
    virtual_clock_start_ns: 1766707200000000000,
    quantum_rbc: 5000,
    x_scramble_mode: 'seeded_splitmix64',
    events: [
      { at_epoch: 19, kind: 'syscall_fault', tid: 2, syscall: 'pwrite64', action: 'partial_bytes', bytes: 1536 },
      { at_epoch: 20, kind: 'power_cut_drop_unflushed', assert_post_recovery: 'superblock_generation_monotonic' },
    ],
  },
  timeline: [
    {
      epoch: 19,
      virtual_time_ns: 1766707200000190000,
      tid: 2,
      event_kind: 'syscall_fault',
      symbol: 'pwrite64',
      detail: 'Injected torn write 1536/4096 bytes',
      fault_injected: 'partial_bytes:1536',
      outcome: 'PARTIAL',
      raw_frame: '\u001B[31;1mHOSTILE_ESCAPE\u001B[0m\u001B]0;spoof\u0007 pwrite64(fd=5) => 1536',
    },
    {
      epoch: 20,
      virtual_time_ns: 1766707200000200000,
      tid: 2,
      event_kind: 'power_cut_drop_unflushed',
      symbol: 'snapshot_recover_superblock',
      detail: 'Assertion failed: superblock_generation_monotonic',
      fault_injected: 'power_cut',
      outcome: 'TRAP',
      raw_frame: 'ASSERT(sb.gen >= prev_gen)',
    },
  ],
  fault_matrix: [
    {
      fault_id: 'flt_01',
      at_epoch: 19,
      plane: 'Plane2:SyscallFault',
      fault_kind: 'pwrite64_partial',
      target: 'kernel/snapshot_store.c:412',
      injected_action: 'partial_bytes=1536',
      recovered: false,
      divergence_detected: false,
      notes: 'Torn superblock write before barrier',
    },
  ],
  lane: 'fast',
  custody_class: 'tlp_restricted',
  tlp: 'TLP:AMBER',
  max_exposure: 'tlp_restricted',
};

const SAMPLE_SLICE: LaplaceSliceV1 = {
  schema: 'laplace.slice-v1',
  slice_id: 'slice_superblock_01',
  trap_site: {
    epoch: 20,
    pc: '0x402a9c',
    symbol: 'snapshot_recover_superblock',
    source_location: 'kernel/snapshot_store.c:488',
    signal_or_assertion: 'SIGABRT: superblock_generation_monotonic',
    untrusted_frame: '\u001B[31massert(hdr->generation >= committed_gen);\u001B[0m',
  },
  causal_chain: [
    {
      hop_index: 1,
      epoch: 19,
      kind: 'last_memory_write',
      address_or_reg: '0x7f001040',
      pc: '0x4027b4',
      symbol: 'snapshot_write_header',
      source_location: 'kernel/snapshot_store.c:412',
      detail: 'Dirty-word write to superblock header prior to partial pwrite64',
      untrusted_frame: 'hdr->generation = next_gen;',
    },
  ],
  spill_transcript_uri: `artifact://${SHA_TRANSCRIPT}`,
  byte_size: 612,
};

const CLEAN_SIGNED_RECEIPT: LaplaceReceiptV1 = {
  schema: 'laplace.receipt-v1',
  receipt_id: 'rcpt_laplace_01',
  laplace_binary_sha256: SHA_BIN,
  target_sha256: SHA_TARGET,
  schedule_sha256: SHA_SCHED,
  transcript_sha256: SHA_TRANSCRIPT,
  canary_double_run: {
    run_a_retired_branches: 4829104,
    run_b_retired_branches: 4829104,
    run_a_post_state_sha256: SHA_POST,
    run_b_post_state_sha256: SHA_POST,
    epochs_diverged: 0,
  },
  outcome: 'REPRODUCED',
  minimized_events_count: 3,
  heavy_flock_wait_ms: 0,
  signature_state: 'SIGNED',
  signature_algorithm: 'Ed25519',
  signer_key_id: 'key_laplace_ci_01',
  signature_b64: 'bGFwbGFjZS12ZXJpZmllZC1lZDI1NTE5LXNpZ25hdHVyZS1wbGFjZWhvbGRlci0wMQ==',
  custody_class: 'tlp_restricted',
  tlp: 'TLP:AMBER',
  max_exposure: 'tlp_restricted',
};

describe('ADR-0022 Modulo Laplace projectors & postmortem capsule desk (#062, #070, #045)', () => {
  it('LaplaceTraceViewer (#062) projects timeline, reverse-watchpoint hops, fault matrix, Canary PASS badge, and strips ANSI escapes with 0 DB writes', () => {
    render(
      <LaplaceTraceViewer
        transcript={SAMPLE_TRANSCRIPT}
        slice={SAMPLE_SLICE}
        receipt={CLEAN_SIGNED_RECEIPT}
      />,
    );

    const viewer = screen.getByTestId('laplace-trace-viewer');
    expect(viewer).toHaveAttribute('data-plugin-id', 'engineering.laplace_trace_viewer');
    expect(viewer).toHaveAttribute('data-plugin-number', '62');
    expect(viewer).toHaveAttribute('data-storage', 'stateless_projector');
    expect(viewer).toHaveAttribute('data-db-writes', '0');
    expect(viewer).toHaveAttribute('data-fail-closed', 'false');
    expect(viewer).toHaveAttribute('data-public-garden-blocked', 'true');

    expect(screen.getByTestId('laplace-canary-badge')).toHaveTextContent(
      'CANARY PASS · epochs_diverged=0',
    );
    expect(screen.getByTestId('laplace-timeline-epoch-19')).toHaveTextContent('pwrite64');
    expect(screen.getByTestId('laplace-causal-hop-1')).toHaveTextContent('snapshot_write_header');
    expect(screen.getByTestId('laplace-fault-flt_01')).toHaveTextContent('pwrite64_partial');

    // SAB-LAPLACE-04: ANSI escape sequences stripped from untrusted frames
    expect(screen.getByTestId('laplace-ansi-stripped')).toHaveTextContent('ANSI sequences stripped: 5');
    const frameText = screen.getByTestId('laplace-timeline-frame-19').textContent ?? '';
    expect(frameText).not.toContain('\u001B');
    expect(frameText).toContain('<untrusted_target_code>');
    expect(frameText).toContain('pwrite64(fd=5) => 1536');
  });

  it('LaplaceTraceViewer fails closed on NONDETERMINISM_LEAK_FAULT (SAB-LAPLACE-01) and UNINITIALIZED_HW_STATE_LEAK (SAB-LAPLACE-03)', () => {
    const divergedReceipt: LaplaceReceiptV1 = {
      ...CLEAN_SIGNED_RECEIPT,
      canary_double_run: {
        run_a_retired_branches: 4829104,
        run_b_retired_branches: 4829119,
        run_a_post_state_sha256: SHA_POST,
        run_b_post_state_sha256: SHA_POST_DIVERGED,
        epochs_diverged: 2,
      },
    };

    const { rerender } = render(
      <LaplaceTraceViewer
        transcript={SAMPLE_TRANSCRIPT}
        slice={SAMPLE_SLICE}
        receipt={divergedReceipt}
      />,
    );

    expect(screen.getByTestId('laplace-trace-viewer')).toHaveAttribute('data-fail-closed', 'true');
    expect(screen.getByTestId('laplace-canary-badge')).toHaveTextContent('NONDETERMINISM_LEAK_FAULT');
    expect(screen.getByTestId('laplace-banner-NONDETERMINISM_LEAK_FAULT')).toHaveTextContent(
      'SAB-LAPLACE-01',
    );

    const hwLeakReceipt: LaplaceReceiptV1 = {
      ...CLEAN_SIGNED_RECEIPT,
      outcome: 'UNINITIALIZED_HW_STATE_LEAK',
      canary_double_run: {
        ...CLEAN_SIGNED_RECEIPT.canary_double_run,
        x_scramble_diverged_cycle: 418,
        x_scramble_mmio_addr: '0x4000_1080',
      },
    };
    rerender(
      <LaplaceTraceViewer
        transcript={SAMPLE_TRANSCRIPT}
        slice={SAMPLE_SLICE}
        receipt={hwLeakReceipt}
      />,
    );
    expect(screen.getByTestId('laplace-trace-viewer')).toHaveAttribute('data-fail-closed', 'true');
    expect(screen.getByTestId('laplace-canary-badge')).toHaveTextContent(
      'UNINITIALIZED_HW_STATE_LEAK',
    );
    expect(screen.getByTestId('laplace-banner-UNINITIALIZED_HW_STATE_LEAK')).toHaveTextContent(
      'SAB-LAPLACE-03',
    );
    expect(screen.getByTestId('laplace-banner-UNINITIALIZED_HW_STATE_LEAK')).toHaveTextContent(
      '0x4000_1080',
    );
  });

  it('IncidentPostmortemDesk (#070) attaches signed capsules, blocks Public Garden for restricted custody, and enforces #045 severity-judge verification', () => {
    const onAttach = vi.fn();
    const onBind = vi.fn();
    const attached: PostmortemCapsuleSummary[] = [
      {
        capsule_id: 'cap_inc_070',
        incident_id: 'INC-2026-070',
        postmortem_title: 'Superblock Flush Barrier Regression',
        capsule_sha256: SHA_POST,
        signer_key_id: 'key_laplace_ci_01',
        canary_verified: true,
        epochs_diverged: 0,
        custody_class: 'engagement_airgap',
        tlp: 'TLP:AMBER',
        max_exposure: 'tlp_restricted',
        public_garden_blocked: true,
        basanos_finding_id: 'FIND-BASANOS-045',
        receipt: CLEAN_SIGNED_RECEIPT,
      },
    ];
    const severityLinks: BasanosSeverityLink[] = [
      {
        finding_id: 'FIND-BASANOS-045',
        severity: 'CRITICAL',
        verdict_kind: 'ROOT_CAUSE',
        phase: 'p7',
        capsule_id: 'cap_inc_070',
        canary_verified: true,
        custody_class: 'engagement_airgap',
      },
    ];

    const { rerender } = render(
      <IncidentPostmortemDesk
        incidentId="INC-2026-070"
        postmortemTitle="Superblock Flush Barrier Regression"
        otlpTraceId="00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        p10RegressionMonitor="p10_snapshot_recovery_replay"
        fiveWhys={['Missing fdatasync before superblock slot flip']}
        custodyClass="engagement_airgap"
        maxExposure="tlp_restricted"
        tlp="TLP:AMBER"
        attachedCapsules={attached}
        candidateReceipt={CLEAN_SIGNED_RECEIPT}
        severityLinks={severityLinks}
        onAttachCapsule={onAttach}
        onBindSeverityJudge={onBind}
      />,
    );

    const desk = screen.getByTestId('incident-postmortem-desk');
    expect(desk).toHaveAttribute('data-plugin-id', 'engineering.incident_postmortem_desk');
    expect(desk).toHaveAttribute('data-plugin-number', '70');
    expect(desk).toHaveAttribute('data-public-garden-blocked', 'true');
    expect(screen.getByTestId('postmortem-custody-badge')).toHaveTextContent(
      'Public Garden BLOCKED',
    );
    expect(screen.getByTestId('postmortem-basanos-judge-panel')).toHaveAttribute(
      'data-linked-plugin-id',
      'inbox.basanos_severity_judge',
    );
    expect(screen.getByTestId('postmortem-basanos-judge-panel')).toHaveAttribute(
      'data-linked-plugin-number',
      '45',
    );

    // Verified signed capsule attaches cleanly inside engagement_airgap
    fireEvent.click(screen.getByTestId('postmortem-attach-capsule-btn'));
    expect(onAttach).toHaveBeenCalledWith(CLEAN_SIGNED_RECEIPT);

    // Verified signed capsule binds cleanly to #045 severity judge
    fireEvent.click(screen.getByTestId('bind-severity-btn-FIND-BASANOS-045'));
    expect(onBind).toHaveBeenCalledWith('FIND-BASANOS-045', CLEAN_SIGNED_RECEIPT);

    // Public Garden publish attempt on engagement_airgap fails closed
    fireEvent.click(screen.getByTestId('postmortem-publish-garden-btn'));
    expect(screen.getByTestId('postmortem-rejection-alert')).toHaveTextContent(
      'CUSTODY_PUBLIC_GARDEN_BLOCKED',
    );
    expect(onAttach).toHaveBeenCalledTimes(1);

    // Unverified (epochs_diverged > 0) capsule rejected fail-closed on #045 binding
    const unverifiedReceipt: LaplaceReceiptV1 = {
      ...CLEAN_SIGNED_RECEIPT,
      canary_double_run: {
        ...CLEAN_SIGNED_RECEIPT.canary_double_run,
        epochs_diverged: 1,
      },
    };
    rerender(
      <IncidentPostmortemDesk
        incidentId="INC-2026-070"
        postmortemTitle="Superblock Flush Barrier Regression"
        fiveWhys={['Missing fdatasync before superblock slot flip']}
        custodyClass="engagement_airgap"
        maxExposure="tlp_restricted"
        tlp="TLP:AMBER"
        attachedCapsules={attached}
        candidateReceipt={unverifiedReceipt}
        severityLinks={severityLinks}
        onAttachCapsule={onAttach}
        onBindSeverityJudge={onBind}
      />,
    );

    fireEvent.click(screen.getByTestId('bind-severity-btn-FIND-BASANOS-045'));
    expect(screen.getByTestId('postmortem-rejection-alert')).toHaveTextContent(
      'NONDETERMINISM_LEAK_FAULT',
    );
    expect(onBind).toHaveBeenCalledTimes(1);
  });
});
