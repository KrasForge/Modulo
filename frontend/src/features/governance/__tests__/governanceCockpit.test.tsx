import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GovernanceCockpitPanel, type GovernanceCockpitPanelProps } from '../GovernanceCockpitPanel';
import {
  mergeCrdtDeltasDeterministic,
  type CrdtDeltaItem,
} from '../governanceContracts';

function baseProps(): GovernanceCockpitPanelProps {
  return {
    hostManifest: {
      schema: 'oikos.host_manifest-v1',
      host_id: 'laptop-16g',
      profile: 'compact_16gb_noswap',
      ram_gb: 16,
      swap_enabled: false,
      neo4j_opt_in: true,
    },
    ledger: {
      signerKeyId: 'a'.repeat(64),
      natsVersion: '2.15.4',
      natsSubject: 'aristoteles.inbox.decision.hardware',
      totalEntries: 3,
      headHash: `sha256:${'b'.repeat(64)}`,
      merkleRoot: `sha256:${'c'.repeat(64)}`,
      chainValid: true,
    },
    epistemicGate: {
      documentId: 'doc-epistemic-01',
      title: 'Deterministic CRDT Sync Proof',
      verifiedSpanCount: 4,
      totalSpanCount: 4,
      brokenSpanIds: [],
      unresolvedContradictions: 0,
      targetTlp: 'TLP:CLEAR',
      sourceEnclave: 'internal_eng',
    },
    morpheLayoutGate: {
      capsuleId: 'morphe-cap-01',
      pdk: 'sky130_nda',
      custodyMode: 'pdk_nda_airgap',
      powerDeltaMw: -4.2,
      freqMhz: 520,
      areaUm2: 14800,
      staWorstSetupSlackNs: 0.18,
      staWorstHoldSlackNs: 0.09,
      drcViolations: 0,
      lvsMismatches: 0,
      choraWorstDroopMv: 22.5,
      choraPeakJunctionC: 84.3,
      artifactSha256: `sha256:${'d'.repeat(64)}`,
    },
    oikosRolloutGate: {
      rolloutId: 'rollout-07',
      targetHost: 'oikos-node-01',
      nixosGeneration: 'nixos-gen-114',
      addedPaths: ['chora:8200->modulo:8080'],
      removedPaths: ['neo4j:7687->modulo:8080'],
      enclavePurgeTargets: [],
      artifactSha256: `sha256:${'e'.repeat(64)}`,
    },
    praxisMonitor: {
      graphId: 'pg-wave4',
      activeWorktrees: 2,
      maxWorktrees: 4,
      pausedHumanGates: 1,
      gitBundleRecoveryRef: 'bundle://praxis/pg-wave4/recover.bundle',
      nodes: [{ nodeId: 'n1', state: 'AWAITING_HUMAN_SIGNOFF', gatePluginId: 'inbox.oikos_rollout_gate' }],
    },
    techneInspector: {
      sessionId: 'techne-sess-12',
      turnCount: 14,
      prefixGuardCacheHitRate: 0.91,
      spill2kibCount: 3,
      lspErrorDelta: -5,
      activeToolMounts: ['rg', 'mvn', 'vitest'],
    },
    morpheEdaViewport: {
      designId: 'alu_top_v3',
      custodyMode: 'pdk_nda_airgap',
      rtlModules: ['alu_top', 'csr_bank'],
      systemrdlCsrCount: 48,
      waveformWindow: '0ns..2500ns (FST)',
      gdsiiLayers: ['M1', 'M2'],
      kicadPcbLayers: 6,
    },
    crdtSync: {
      pendingDeltas: [
        {
          entityId: 'note-1',
          field: 'title',
          value: 'Desktop Version',
          tombstone: false,
          hlcMillis: 1000,
          logicalCounter: 1,
          replicaId: 'desktop-linux',
          enclave: 'personal_vault',
        },
        {
          entityId: 'note-1',
          field: 'title',
          value: 'Android Version',
          tombstone: false,
          hlcMillis: 1000,
          logicalCounter: 1,
          replicaId: 'android-pixel',
          enclave: 'personal_vault',
        },
      ],
      vectorClock: { 'android-pixel': 2, 'desktop-linux': 3 },
      conflictCount: 1,
    },
    archivalExport: {
      archiveName: 'sovereign-backup-2026',
      targetTlp: 'TLP:RED',
      includedFormats: ['Markdown+YAML', 'BibTeX', 'Beancount', 'Parquet JSON'],
      excludedByCustodyCount: 2,
    },
  };
}

describe('GovernanceCockpitPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  it('renders #016 -> #015 compact degradation, #054 ledger, Pack 04/05 cockpits, and #193/#197 controls', () => {
    const onSignGate = vi.fn();
    const onSyncCrdt = vi.fn();
    const onExportArchive = vi.fn();

    render(
      <GovernanceCockpitPanel
        {...baseProps()}
        onSignGate={onSignGate}
        onSyncCrdt={onSyncCrdt}
        onExportArchive={onExportArchive}
      />,
    );

    const banner = screen.getByTestId('host-profile-degradation-banner');
    expect(banner.getAttribute('data-neo4j-hidden')).toBe('true');
    expect(banner.getAttribute('data-delegate-plugin')).toBe('knowledge.chora_graph_explorer');
    expect(banner.textContent).toContain('#016 hidden -> #015 CHORAVP1');

    expect(screen.getByTestId('merkle-chain-status-badge').textContent).toBe('MERKLE CHAIN VERIFIED');
    expect(screen.getByTestId('merkle-ledger-card').textContent).toContain(
      'NATS v2.15.4 · aristoteles.inbox.decision.hardware',
    );

    // Strictly read-only stateless_projector monitors (MODULO-ARCH-002: db_writes == 0)
    for (const id of ['monitor-praxis-graph', 'monitor-techne-session', 'monitor-morphe-eda']) {
      const el = screen.getByTestId(id);
      expect(el.getAttribute('data-storage')).toBe('stateless_projector');
      expect(el.getAttribute('data-db-writes')).toBe('0');
    }

    // Trigger sign-off, CRDT merge, and exit-hatch export controls
    fireEvent.click(screen.getByTestId('sign-epistemic-btn'));
    expect(onSignGate).toHaveBeenCalledWith('inbox.epistemic_publish_gate', 'doc-epistemic-01');

    fireEvent.click(screen.getByTestId('sign-morphe-btn'));
    expect(onSignGate).toHaveBeenCalledWith('inbox.morphe_layout_reviewer', 'morphe-cap-01');

    fireEvent.click(screen.getByTestId('sign-oikos-btn'));
    expect(onSignGate).toHaveBeenCalledWith('inbox.oikos_rollout_gate', 'rollout-07');

    fireEvent.click(screen.getByTestId('crdt-sync-btn'));
    expect(onSyncCrdt).toHaveBeenCalledWith({ 'note-1::title': 'Desktop Version' });

    fireEvent.click(screen.getByTestId('export-tlp-select'));
    fireEvent.click(screen.getByRole('option', { name: 'TLP:CLEAR (Public Eligible)' }));
    fireEvent.click(screen.getByTestId('export-archive-btn'));
    expect(onExportArchive).toHaveBeenCalledWith('TLP:CLEAR');
  });

  it('fails closed on #049 BROKEN_PROVENANCE_SPAN, #054 tamper/409 drift, and activates #016 on workstation_64gb', () => {
    const props = baseProps();
    props.hostManifest = {
      schema: 'oikos.host_manifest-v1',
      host_id: 'ws-64g',
      profile: 'workstation_64gb',
      ram_gb: 64,
      swap_enabled: true,
      neo4j_opt_in: true,
    };
    props.ledger = {
      ...props.ledger,
      chainValid: false,
      artifactDriftDetected: true,
      violations: ['Entry hash mismatch at #2'],
    };
    props.epistemicGate = {
      ...props.epistemicGate,
      verifiedSpanCount: 3,
      totalSpanCount: 4,
      brokenSpanIds: ['span-4'],
    };

    render(<GovernanceCockpitPanel {...props} />);

    const banner = screen.getByTestId('host-profile-degradation-banner');
    expect(banner.getAttribute('data-neo4j-hidden')).toBe('false');
    expect(banner.textContent).toContain('#016 Neo4j active + #015 CHORAVP1');

    expect(screen.getByTestId('merkle-chain-status-badge').textContent).toBe('TAMPER DETECTED');
    expect(screen.getByTestId('artifact-drift-alert').textContent).toContain('409 ArtifactDrift');
    expect(screen.getByTestId('merkle-violations').textContent).toContain('Entry hash mismatch at #2');

    expect(screen.getByTestId('broken-provenance-alert').textContent).toContain(
      'BROKEN_PROVENANCE_SPAN (span-4)',
    );
    expect((screen.getByTestId('sign-epistemic-btn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('merges #193 CRDT deltas commutatively and idempotently', () => {
    const a: CrdtDeltaItem = {
      entityId: 'n1',
      field: 'body',
      value: 'Alpha',
      tombstone: false,
      hlcMillis: 500,
      logicalCounter: 1,
      replicaId: 'replica-a',
      enclave: 'personal_vault',
    };
    const b: CrdtDeltaItem = {
      entityId: 'n1',
      field: 'body',
      value: 'Beta',
      tombstone: false,
      hlcMillis: 500,
      logicalCounter: 1,
      replicaId: 'replica-b',
      enclave: 'personal_vault',
    };

    const ab = mergeCrdtDeltasDeterministic([a, b]);
    const ba = mergeCrdtDeltasDeterministic([b, a]);
    const dup = mergeCrdtDeltasDeterministic([a, b, a, b]);

    expect(ab).toEqual(ba);
    expect(ab).toEqual(dup);
    expect(ab['n1::body']).toBe('Beta');
  });
});
