/**
 * ADR-0019 / ADR-0020 Sovereign Governance, Compact Host Degradation, Pack 04/05 Cockpits,
 * Offline CRDT Delta-Sync (#193), and Plain-Text Exit-Hatch Archiver (#197) contracts.
 *
 * All plugin IDs strictly match canonical slots in `shared/plugins/closed-world-registry-200.json`.
 */

export const GOVERNANCE_PLUGIN_IDS = {
  choraGraphExplorer: { id: 'knowledge.chora_graph_explorer', number: 15 },
  neo4jCypherLens: { id: 'knowledge.neo4j_cypher_lens', number: 16 },
  ed25519SignerGate: { id: 'inbox.ed25519_signer_gate', number: 44 },
  epistemicPublishGate: { id: 'inbox.epistemic_publish_gate', number: 49 },
  morpheLayoutReviewer: { id: 'inbox.morphe_layout_reviewer', number: 50 },
  oikosRolloutGate: { id: 'inbox.oikos_rollout_gate', number: 51 },
  auditDecisionLedger: { id: 'inbox.audit_decision_ledger', number: 54 },
  praxisGraphMonitor: { id: 'engineering.praxis_graph_monitor', number: 55 },
  techneSessionInspector: { id: 'engineering.techne_session_inspector', number: 56 },
  morpheEdaViewport: { id: 'engineering.morphe_eda_viewport', number: 63 },
  mobileOfflineCrdtSync: { id: 'core_ops.mobile_offline_crdt_sync', number: 193 },
  universalExportArchiver: { id: 'core_ops.universal_export_archiver', number: 197 },
} as const;

export interface HostManifestV1 {
  schema: 'oikos.host_manifest-v1';
  host_id: string;
  profile: 'compact_16gb_noswap' | 'workstation_64gb' | string;
  ram_gb: number;
  swap_enabled: boolean;
  neo4j_opt_in?: boolean;
}

export interface HostDegradationState {
  degraded: boolean;
  neo4jEnabled: boolean;
  neo4jHidden: boolean;
  delegatePluginId: string;
  delegatePluginNumber: number;
  wireProtocol: 'CHORAVP1';
  reason: string;
}

export function evaluateHostProfile(manifest: HostManifestV1): HostDegradationState {
  const isCompact =
    manifest.profile === 'compact_16gb_noswap' ||
    (manifest.ram_gb > 0 && manifest.ram_gb <= 16 && !manifest.swap_enabled);

  if (isCompact) {
    return {
      degraded: true,
      neo4jEnabled: false,
      neo4jHidden: true,
      delegatePluginId: GOVERNANCE_PLUGIN_IDS.choraGraphExplorer.id,
      delegatePluginNumber: GOVERNANCE_PLUGIN_IDS.choraGraphExplorer.number,
      wireProtocol: 'CHORAVP1',
      reason:
        'compact_16gb_noswap hides #016 knowledge.neo4j_cypher_lens and delegates traversal & bitemporal diffs to #015 knowledge.chora_graph_explorer (CHORAVP1).',
    };
  }

  const neo4jEnabled = manifest.neo4j_opt_in ?? manifest.profile === 'workstation_64gb';
  return {
    degraded: !neo4jEnabled,
    neo4jEnabled,
    neo4jHidden: !neo4jEnabled,
    delegatePluginId: GOVERNANCE_PLUGIN_IDS.choraGraphExplorer.id,
    delegatePluginNumber: GOVERNANCE_PLUGIN_IDS.choraGraphExplorer.number,
    wireProtocol: 'CHORAVP1',
    reason: neo4jEnabled
      ? 'workstation_64gb enables #016 knowledge.neo4j_cypher_lens alongside #015 Chora CHORAVP1.'
      : 'Neo4j opt-in disabled; routing graph queries to #015 Chora CHORAVP1.',
  };
}

export interface LedgerStatusSummary {
  signerKeyId: string;
  natsVersion: '2.15.4';
  natsSubject: string;
  totalEntries: number;
  headHash: string;
  merkleRoot: string;
  chainValid: boolean;
  artifactDriftDetected?: boolean;
  violations?: string[];
}

export interface EpistemicGateSummary {
  documentId: string;
  title: string;
  verifiedSpanCount: number;
  totalSpanCount: number;
  brokenSpanIds: string[];
  unresolvedContradictions: number;
  targetTlp: 'TLP:CLEAR' | 'TLP:AMBER' | 'TLP:RED';
  sourceEnclave: string;
}

export interface MorpheLayoutGateSummary {
  capsuleId: string;
  pdk: string;
  custodyMode: 'open_pdk_local' | 'pdk_nda_airgap';
  powerDeltaMw: number;
  freqMhz: number;
  areaUm2: number;
  staWorstSetupSlackNs: number;
  staWorstHoldSlackNs: number;
  drcViolations: number;
  lvsMismatches: number;
  choraWorstDroopMv: number;
  choraPeakJunctionC: number;
  artifactSha256: string;
}

export interface OikosRolloutGateSummary {
  rolloutId: string;
  targetHost: string;
  nixosGeneration: string;
  addedPaths: string[];
  removedPaths: string[];
  enclavePurgeTargets: string[];
  artifactSha256: string;
}

export interface PraxisGraphMonitorSummary {
  graphId: string;
  activeWorktrees: number;
  maxWorktrees: number;
  pausedHumanGates: number;
  gitBundleRecoveryRef: string;
  nodes: Array<{ nodeId: string; state: string; gatePluginId?: string }>;
}

export interface TechneSessionInspectorSummary {
  sessionId: string;
  turnCount: number;
  prefixGuardCacheHitRate: number;
  spill2kibCount: number;
  lspErrorDelta: number;
  activeToolMounts: string[];
}

export interface MorpheEdaViewportSummary {
  designId: string;
  custodyMode: 'open_pdk_local' | 'pdk_nda_airgap';
  rtlModules: string[];
  systemrdlCsrCount: number;
  waveformWindow: string;
  gdsiiLayers: string[];
  kicadPcbLayers: number;
}

export interface CrdtDeltaItem {
  entityId: string;
  field: string;
  value: string | null;
  tombstone: boolean;
  hlcMillis: number;
  logicalCounter: number;
  replicaId: string;
  enclave: string;
}

export interface CrdtSyncSummary {
  pendingDeltas: CrdtDeltaItem[];
  vectorClock: Record<string, number>;
  conflictCount: number;
  lastMergedDigest?: string;
}

export interface ArchivalExportSummary {
  archiveName: string;
  targetTlp: 'TLP:RED' | 'TLP:AMBER' | 'TLP:CLEAR';
  includedFormats: string[];
  excludedByCustodyCount: number;
  lastTarballSha256?: string;
}

/**
 * Pure deterministic LWW-Element-Set CRDT delta merge matching backend `LongevityAndSyncService`
 * total order (hlcMillis -> logicalCounter -> tombstone -> replicaId -> value).
 */
export function mergeCrdtDeltasDeterministic(deltas: CrdtDeltaItem[]): Record<string, string> {
  const winners = new Map<string, CrdtDeltaItem>();
  for (const delta of deltas) {
    const key = `${delta.entityId}::${delta.field}`;
    const current = winners.get(key);
    if (!current || compareCrdtDelta(delta, current) > 0) {
      winners.set(key, delta);
    }
  }
  const active: Record<string, string> = {};
  for (const key of [...winners.keys()].sort()) {
    const winner = winners.get(key)!;
    if (!winner.tombstone && winner.value !== null) {
      active[key] = winner.value;
    }
  }
  return active;
}

function compareCrdtDelta(a: CrdtDeltaItem, b: CrdtDeltaItem): number {
  if (a.hlcMillis !== b.hlcMillis) return a.hlcMillis - b.hlcMillis;
  if (a.logicalCounter !== b.logicalCounter) return a.logicalCounter - b.logicalCounter;
  if (a.tombstone !== b.tombstone) return a.tombstone ? 1 : -1;
  if (a.replicaId !== b.replicaId) return a.replicaId < b.replicaId ? -1 : 1;
  const av = a.value ?? '';
  const bv = b.value ?? '';
  if (av !== bv) return av < bv ? -1 : 1;
  return 0;
}
