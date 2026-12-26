import { useMemo, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Card, CardContent, CardHeader, CardTitle, cn } from '@/ui';
import {
  evaluateHostProfile,
  GOVERNANCE_PLUGIN_IDS,
  mergeCrdtDeltasDeterministic,
  type ArchivalExportSummary,
  type CrdtSyncSummary,
  type EpistemicGateSummary,
  type HostManifestV1,
  type LedgerStatusSummary,
  type MorpheEdaViewportSummary,
  type MorpheLayoutGateSummary,
  type OikosRolloutGateSummary,
  type PraxisGraphMonitorSummary,
  type TechneSessionInspectorSummary,
} from './governanceContracts';

export interface GovernanceCockpitPanelProps {
  hostManifest: HostManifestV1;
  ledger: LedgerStatusSummary;
  epistemicGate: EpistemicGateSummary;
  morpheLayoutGate: MorpheLayoutGateSummary;
  oikosRolloutGate: OikosRolloutGateSummary;
  praxisMonitor: PraxisGraphMonitorSummary;
  techneInspector: TechneSessionInspectorSummary;
  morpheEdaViewport: MorpheEdaViewportSummary;
  crdtSync: CrdtSyncSummary;
  archivalExport: ArchivalExportSummary;
  onSignGate?: (gatePluginId: string, artifactRef: string) => void;
  onSyncCrdt?: (resolvedValues: Record<string, string>) => void;
  onExportArchive?: (targetTlp: 'TLP:RED' | 'TLP:AMBER' | 'TLP:CLEAR') => void;
  className?: string;
}

/**
 * Sovereign Governance & Pack 04/05 Cockpit Panel:
 * - `#054` `inbox.audit_decision_ledger` + `#044` Ed25519 signer status & NATS v2.15.4 descriptor
 * - `#016` -> `#015` (`CHORAVP1`) compact-host graceful degradation banner
 * - `#049`, `#050`, `#051` human sign-off gate cards
 * - `#055`, `#056`, `#063` strictly read-only `stateless_projector` monitors (`db_writes == 0`)
 * - `#193` offline CRDT delta-sync & `#197` plain-text archival exit-hatch `.tar.gz` controls
 */
export function GovernanceCockpitPanel({
  hostManifest,
  ledger,
  epistemicGate,
  morpheLayoutGate,
  oikosRolloutGate,
  praxisMonitor,
  techneInspector,
  morpheEdaViewport,
  crdtSync,
  archivalExport,
  onSignGate,
  onSyncCrdt,
  onExportArchive,
  className,
}: GovernanceCockpitPanelProps) {
  const [selectedExportTlp, setSelectedExportTlp] = useState<'TLP:RED' | 'TLP:AMBER' | 'TLP:CLEAR'>(
    archivalExport.targetTlp,
  );

  const hostProfile = useMemo(() => evaluateHostProfile(hostManifest), [hostManifest]);
  const mergedCrdtValues = useMemo(
    () => mergeCrdtDeltasDeterministic(crdtSync.pendingDeltas),
    [crdtSync.pendingDeltas],
  );

  const hasBrokenProvenance =
    epistemicGate.totalSpanCount === 0 ||
    epistemicGate.brokenSpanIds.length > 0 ||
    epistemicGate.verifiedSpanCount < epistemicGate.totalSpanCount;
  const epistemicCleared =
    !hasBrokenProvenance &&
    epistemicGate.unresolvedContradictions === 0 &&
    epistemicGate.targetTlp === 'TLP:CLEAR' &&
    !['personal_vault', 'engagement_airgap', 'pdk_nda_airgap'].includes(epistemicGate.sourceEnclave);

  const morpheNdaLocked = morpheLayoutGate.custodyMode === 'pdk_nda_airgap';
  const morpheReady =
    morpheLayoutGate.staWorstSetupSlackNs >= 0 &&
    morpheLayoutGate.staWorstHoldSlackNs >= 0 &&
    morpheLayoutGate.drcViolations === 0 &&
    morpheLayoutGate.lvsMismatches === 0;

  return (
    <section
      aria-label="Modulo Sovereign Governance Cockpit"
      data-testid="governance-cockpit-panel"
      className={cn('space-y-4 rounded-lg border border-border bg-surface/40 p-4', className)}
    >
      {/* Seam 3: #016 -> #015 Compact Host Degradation Banner */}
      <Alert
        variant={hostProfile.degraded ? 'destructive' : 'default'}
        data-testid="host-profile-degradation-banner"
        data-neo4j-hidden={String(hostProfile.neo4jHidden)}
        data-delegate-plugin={hostProfile.delegatePluginId}
      >
        <AlertTitle className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Host Profile: {hostManifest.profile} ({hostManifest.ram_gb} GB RAM)
          </span>
          <Badge variant="outline" className="font-mono text-[11px]">
            {hostProfile.neo4jHidden
              ? `#016 hidden -> #015 ${hostProfile.wireProtocol}`
              : '#016 Neo4j active + #015 CHORAVP1'}
          </Badge>
        </AlertTitle>
        <AlertDescription className="text-xs">{hostProfile.reason}</AlertDescription>
      </Alert>

      {/* #054 Merkle Audit Decision Ledger + #044 Ed25519 Signer */}
      <Card
        data-testid="merkle-ledger-card"
        data-plugin-id={GOVERNANCE_PLUGIN_IDS.auditDecisionLedger.id}
        data-plugin-number={GOVERNANCE_PLUGIN_IDS.auditDecisionLedger.number}
      >
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>Audit Decision Ledger (#054) &amp; Ed25519 Signer (#044)</span>
            <div className="flex flex-wrap gap-1.5">
              <Badge
                variant={ledger.chainValid ? 'secondary' : 'destructive'}
                data-testid="merkle-chain-status-badge"
                className="font-mono text-[11px]"
              >
                {ledger.chainValid ? 'MERKLE CHAIN VERIFIED' : 'TAMPER DETECTED'}
              </Badge>
              <Badge variant="outline" className="font-mono text-[11px]">
                NATS v{ledger.natsVersion} · {ledger.natsSubject}
              </Badge>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5 text-xs">
          <div className="grid gap-1 sm:grid-cols-2 font-mono">
            <div>Entries: {ledger.totalEntries}</div>
            <div>Ed25519 Key ID: {ledger.signerKeyId.slice(0, 16)}…</div>
            <div className="truncate">Head: {ledger.headHash}</div>
            <div className="truncate">Merkle Root: {ledger.merkleRoot}</div>
          </div>
          {ledger.artifactDriftDetected && (
            <Alert variant="destructive" data-testid="artifact-drift-alert">
              <AlertTitle className="text-xs">409 ArtifactDrift</AlertTitle>
              <AlertDescription className="text-xs">
                Workspace artifact SHA-256 mutated after review; continuation blocked fail-closed.
              </AlertDescription>
            </Alert>
          )}
          {!ledger.chainValid && ledger.violations && ledger.violations.length > 0 && (
            <p className="font-mono text-destructive" data-testid="merkle-violations">
              {ledger.violations.join(' | ')}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Pack 04 Human Sign-Off Gates: #049, #050, #051 */}
      <div className="grid gap-3 md:grid-cols-3">
        {/* #049 inbox.epistemic_publish_gate */}
        <Card
          data-testid="gate-epistemic-publish"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.epistemicPublishGate.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.epistemicPublishGate.number}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs">
              <span>Epistemic Publish Gate (#049)</span>
              <Badge variant={epistemicCleared ? 'secondary' : 'destructive'} className="font-mono text-[10px]">
                {epistemicCleared ? 'TLP:CLEAR READY' : 'BLOCKED'}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-medium">{epistemicGate.title}</div>
            <div className="font-mono text-[11px]">
              Citations: {epistemicGate.verifiedSpanCount}/{epistemicGate.totalSpanCount} · Contradictions:{' '}
              {epistemicGate.unresolvedContradictions}
            </div>
            {hasBrokenProvenance && (
              <div
                data-testid="broken-provenance-alert"
                className="rounded border border-destructive/50 bg-destructive/10 p-1.5 font-mono text-[11px] text-destructive"
              >
                BROKEN_PROVENANCE_SPAN ({epistemicGate.brokenSpanIds.join(', ') || 'missing spans'})
              </div>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!epistemicCleared}
              data-testid="sign-epistemic-btn"
              onClick={() =>
                onSignGate?.(GOVERNANCE_PLUGIN_IDS.epistemicPublishGate.id, epistemicGate.documentId)
              }
            >
              Sign Ed25519 Clearance
            </Button>
          </CardContent>
        </Card>

        {/* #050 inbox.morphe_layout_reviewer */}
        <Card
          data-testid="gate-morphe-layout"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.morpheLayoutReviewer.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.morpheLayoutReviewer.number}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs">
              <span>Morphe Layout Reviewer (#050)</span>
              <Badge variant={morpheNdaLocked ? 'destructive' : 'outline'} className="font-mono text-[10px]">
                {morpheNdaLocked ? 'TLP:RED · NDA AIRGAP' : 'TLP:AMBER'}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-medium">
              {morpheLayoutGate.capsuleId} ({morpheLayoutGate.pdk})
            </div>
            <div className="font-mono text-[11px]">
              PPA: {morpheLayoutGate.powerDeltaMw}mW / {morpheLayoutGate.freqMhz}MHz · STA:{' '}
              {morpheLayoutGate.staWorstSetupSlackNs}ns/{morpheLayoutGate.staWorstHoldSlackNs}ns · DRC/LVS:{' '}
              {morpheLayoutGate.drcViolations}/{morpheLayoutGate.lvsMismatches} · Chora:{' '}
              {morpheLayoutGate.choraWorstDroopMv}mV / {morpheLayoutGate.choraPeakJunctionC}°C
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!morpheReady}
              data-testid="sign-morphe-btn"
              onClick={() =>
                onSignGate?.(GOVERNANCE_PLUGIN_IDS.morpheLayoutReviewer.id, morpheLayoutGate.capsuleId)
              }
            >
              Sign Hardware Gate
            </Button>
          </CardContent>
        </Card>

        {/* #051 inbox.oikos_rollout_gate */}
        <Card
          data-testid="gate-oikos-rollout"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.oikosRolloutGate.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.oikosRolloutGate.number}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs">
              <span>Oikos Rollout Gate (#051)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                {oikosRolloutGate.nixosGeneration}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-medium">
              {oikosRolloutGate.rolloutId} → {oikosRolloutGate.targetHost}
            </div>
            <div className="font-mono text-[11px]">
              policy_reachability_diff: +{oikosRolloutGate.addedPaths.length} / -
              {oikosRolloutGate.removedPaths.length} · Enclave purges:{' '}
              {oikosRolloutGate.enclavePurgeTargets.length}
            </div>
            <Button
              size="sm"
              variant="outline"
              data-testid="sign-oikos-btn"
              onClick={() =>
                onSignGate?.(GOVERNANCE_PLUGIN_IDS.oikosRolloutGate.id, oikosRolloutGate.rolloutId)
              }
            >
              Sign Rollout Receipt
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Pack 05 Read-Only Stateless Projectors: #055, #056, #063 (MODULO-ARCH-002: db_writes == 0) */}
      <div className="grid gap-3 md:grid-cols-3">
        <Card
          data-testid="monitor-praxis-graph"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.praxisGraphMonitor.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.praxisGraphMonitor.number}
          data-storage="stateless_projector"
          data-db-writes="0"
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-1 text-xs">
              <span>Praxis Graph Monitor (#055)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                stateless_projector · 0 DB writes
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs font-mono">
            <div>Graph: {praxisMonitor.graphId}</div>
            <div>
              Worktrees: {praxisMonitor.activeWorktrees}/{praxisMonitor.maxWorktrees} · Paused Gates:{' '}
              {praxisMonitor.pausedHumanGates}
            </div>
            <div className="truncate">Recovery: {praxisMonitor.gitBundleRecoveryRef}</div>
          </CardContent>
        </Card>

        <Card
          data-testid="monitor-techne-session"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.techneSessionInspector.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.techneSessionInspector.number}
          data-storage="stateless_projector"
          data-db-writes="0"
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-1 text-xs">
              <span>Techne Session Inspector (#056)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                stateless_projector · 0 DB writes
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs font-mono">
            <div>
              Session: {techneInspector.sessionId} ({techneInspector.turnCount} turns)
            </div>
            <div>
              PrefixGuard Hit: {Math.round(techneInspector.prefixGuardCacheHitRate * 100)}% · 2 KiB Spills:{' '}
              {techneInspector.spill2kibCount}
            </div>
            <div>
              LSP Δ: {techneInspector.lspErrorDelta} · Tools: {techneInspector.activeToolMounts.join(', ')}
            </div>
          </CardContent>
        </Card>

        <Card
          data-testid="monitor-morphe-eda"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.morpheEdaViewport.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.morpheEdaViewport.number}
          data-storage="stateless_projector"
          data-db-writes="0"
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-1 text-xs">
              <span>Morphe EDA Viewport (#063)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                stateless_projector · 0 DB writes
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs font-mono">
            <div>
              Design: {morpheEdaViewport.designId} · CSRs: {morpheEdaViewport.systemrdlCsrCount}
            </div>
            <div>Waveform: {morpheEdaViewport.waveformWindow}</div>
            <div>
              RTL: {morpheEdaViewport.rtlModules.join(', ')} · PCB: {morpheEdaViewport.kicadPcbLayers}L
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Wave 4 Longevity & Sync Closure: #193 CRDT Sync & #197 Exit-Hatch Archiver */}
      <div className="grid gap-3 md:grid-cols-2">
        <Card
          data-testid="panel-crdt-sync"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.mobileOfflineCrdtSync.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.mobileOfflineCrdtSync.number}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs">
              <span>Offline CRDT Delta-Sync (#193)</span>
              <Badge variant="secondary" className="font-mono text-[10px]">
                {Object.keys(mergedCrdtValues).length} active keys · {crdtSync.conflictCount} conflicts
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-mono text-[11px]">
              Vector Clock:{' '}
              {Object.entries(crdtSync.vectorClock)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, v]) => `${k}=${v}`)
                .join(', ')}
            </div>
            <Button
              size="sm"
              variant="outline"
              data-testid="crdt-sync-btn"
              onClick={() => onSyncCrdt?.(mergedCrdtValues)}
            >
              Merge Offline Deltas
            </Button>
          </CardContent>
        </Card>

        <Card
          data-testid="panel-exit-hatch-export"
          data-plugin-id={GOVERNANCE_PLUGIN_IDS.universalExportArchiver.id}
          data-plugin-number={GOVERNANCE_PLUGIN_IDS.universalExportArchiver.number}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs">
              <span>Plain-Text Exit-Hatch Archiver (#197)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                .tar.gz · MANIFEST.sha256
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-mono text-[11px]">
              Formats: {archivalExport.includedFormats.join(', ')} · Custody Excluded:{' '}
              {archivalExport.excludedByCustodyCount}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-[11px] font-mono" htmlFor="exit-hatch-tlp">
                Target TLP:
              </label>
              <select
                id="exit-hatch-tlp"
                data-testid="export-tlp-select"
                value={selectedExportTlp}
                onChange={(e) =>
                  setSelectedExportTlp(e.target.value as 'TLP:RED' | 'TLP:AMBER' | 'TLP:CLEAR')
                }
                className="rounded border border-border bg-background px-2 py-1 text-xs font-mono"
              >
                <option value="TLP:RED">TLP:RED (Personal Vault)</option>
                <option value="TLP:AMBER">TLP:AMBER (Internal Eng)</option>
                <option value="TLP:CLEAR">TLP:CLEAR (Public Eligible)</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                data-testid="export-archive-btn"
                onClick={() => onExportArchive?.(selectedExportTlp)}
              >
                Export Plain-Text .tar.gz
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
