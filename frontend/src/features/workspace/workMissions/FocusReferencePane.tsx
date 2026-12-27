import { useMemo, useState } from 'react';
import { FileCode2, FileText, GitCompare, Plus, Scale } from 'lucide-react';
import { Button, cn } from '@/ui';
import { LogosProofWorkbench } from '../../logos/LogosProofWorkbench';
import { LaplaceTraceViewer } from '../../laplace/LaplaceTraceViewer';
import {
  ENCLAVE_PROFILES,
  type CustodyEnclave,
  type MissionEntityV1,
  type TlpMarking,
} from './workMissionsModel';

export type ReferenceArtifactKind =
  | 'cpg_058'
  | 'pdf_018'
  | 'spec_diff'
  | 'logos_059'
  | 'laplace_062'
  | 'morphe_063';

export interface ExtractedReferenceSpan {
  quote: string;
  citationSha256: string;
  sourceLabel: string;
  custodyTier: CustodyEnclave;
  tlp: TlpMarking;
}

export interface FocusReferencePaneProps {
  activeEnclave: CustodyEnclave;
  activeMission: MissionEntityV1 | null;
  selectedSpan: ExtractedReferenceSpan | null;
  onSelectSpan: (span: ExtractedReferenceSpan) => void;
  onExtractSubtask: (span: ExtractedReferenceSpan) => void;
  onExtractFinding: (span: ExtractedReferenceSpan) => void;
}

const REFERENCE_TABS: ReadonlyArray<{ id: ReferenceArtifactKind; label: string }> = [
  { id: 'cpg_058', label: 'CPG #058' },
  { id: 'pdf_018', label: 'PDF #018' },
  { id: 'spec_diff', label: 'Spec / Diff' },
  { id: 'logos_059', label: 'Logos #059' },
  { id: 'laplace_062', label: 'Laplace #062' },
  { id: 'morphe_063', label: 'Morphe #063' },
];

interface InspectableSpanRow {
  id: string;
  location: string;
  text: string;
  sha256: string;
  highlight?: 'ok' | 'warn';
}

/**
 * Split-Pane Focus Reference Canvas (`PR #167`, §4.4).
 * Mounts Mission-bound CPG, PDF, Diff, Logos, Laplace, or Morphe artifacts with
 * 1-click and keyboard (`Ctrl/Cmd+Shift+T` / `Ctrl/Cmd+Shift+F`) citation-anchored extraction.
 */
export function FocusReferencePane({
  activeEnclave,
  activeMission,
  selectedSpan,
  onSelectSpan,
  onExtractSubtask,
  onExtractFinding,
}: FocusReferencePaneProps) {
  const [kind, setKind] = useState<ReferenceArtifactKind>('cpg_058');
  const tlp = activeMission?.tlp ?? ENCLAVE_PROFILES[activeEnclave].defaultTlp;
  const repoLabel = activeMission?.resource_bindings?.repo_path ?? 'KrasForge/Basanos';

  const spanRows = useMemo<InspectableSpanRow[]>(() => {
    if (kind === 'cpg_058') {
      return [
        {
          id: 'cpg-1',
          location: `${repoLabel}:crates/basanos-cpg/src/export.rs:L42`,
          text: 'fn export_project(ctx: &Ctx, id: ProjId) -> Result<Bundle, ApiErr>',
          sha256: 'sha256:9b2d4e18c3a4f701e8214b6a7c50d912',
        },
        {
          id: 'cpg-2',
          location: `${repoLabel}:crates/basanos-cpg/src/export.rs:L44`,
          text: '├── authn_middleware (verified)',
          sha256: 'sha256:4e71a9c280b3d5f612398ac47b60e12d',
          highlight: 'ok',
        },
        {
          id: 'cpg-3',
          location: `${repoLabel}:crates/basanos-cpg/src/export.rs:L49`,
          text: '└── MISSING: tenant_owns_project(ctx, id) sibling guard',
          sha256: 'sha256:e7c109b4a5d2881f33c4e9a10b22f09a',
          highlight: 'warn',
        },
      ];
    }
    if (kind === 'pdf_018') {
      return [
        {
          id: 'pdf-1',
          location: 'ADR-0015-Rev-2.2.pdf#p14:L8-L12',
          text: 'Every p4 blind lane assumption MUST be externalized to safety-assumptions.json and challenged in p5.',
          sha256: 'sha256:7f11c8a920d3e44291b0cc8140aa219e',
        },
        {
          id: 'pdf-2',
          location: 'ADR-0021-Logos.pdf#p7:L20-L24',
          text: 'Non-vacuity cover obligations must exceed 0 before PROVEN_UNBOUNDED receipts are admitted.',
          sha256: 'sha256:88c4e0192fa1b3d07791e23c40ff12aa',
        },
      ];
    }
    if (kind === 'spec_diff') {
      return [
        {
          id: 'diff-1',
          location: '.changes/CHG-0412/spec.toml:L13',
          text: '+enforce_rls_attach_firewall = true',
          sha256: 'sha256:1d7a94c05e823f114b6a7c50d9123f44',
          highlight: 'ok',
        },
        {
          id: 'diff-2',
          location: '.changes/CHG-0412/spec.toml:L14',
          text: '+opaque_capacity_view = "get_opaque_foreign_enclave_envelopes"',
          sha256: 'sha256:3c90e2b144a89d01a8214b6a7c50d912',
          highlight: 'ok',
        },
      ];
    }
    return [
      {
        id: 'morphe-1',
        location: `${activeMission?.resource_bindings?.morphe_design_id ?? 'SKY130-DMA'}:dma_ctrl.rdl:L61`,
        text: 'cdc_sync_2ff(req_valid, clk_core -> clk_axi) // SymbiYosys SVA depth=32',
        sha256: 'sha256:5a81d40299f1c773e8214b6a7c50d912',
        highlight: 'ok',
      },
      {
        id: 'morphe-2',
        location: `${activeMission?.resource_bindings?.morphe_design_id ?? 'SKY130-DMA'}:pdn_sweep.json`,
        text: 'VDD_CORE worst-case IR drop: 2.1% (< 3.0% threshold, PASS)',
        sha256: 'sha256:6b92e51300a2d884f9325c7b8d61e023',
      },
    ];
  }, [kind, repoLabel, activeMission?.resource_bindings?.morphe_design_id]);

  const activeSelection: ExtractedReferenceSpan = selectedSpan ?? {
    quote: spanRows[spanRows.length - 1]?.text ?? 'Reference span',
    citationSha256: spanRows[spanRows.length - 1]?.sha256 ?? 'sha256:0000',
    sourceLabel: spanRows[spanRows.length - 1]?.location ?? repoLabel,
    custodyTier: activeEnclave,
    tlp,
  };

  return (
    <section
      aria-label="Reference artifact pane"
      data-testid="focus-reference-pane"
      className="flex min-h-0 flex-col gap-3 rounded-xl border border-border bg-surface/40 p-4"
    >
      {/* Artifact Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center rounded-lg border border-border/80 bg-surface/70 p-0.5">
          {REFERENCE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`ref-tab-${t.id}`}
              onClick={() => setKind(t.id)}
              className={cn(
                'rounded-md px-2 py-1 text-xxs font-medium transition-colors',
                kind === t.id
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="font-mono text-xxs text-muted-foreground">
          {activeEnclave} · {tlp}
        </span>
      </div>

      {/* Reference Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {kind === 'logos_059' ? (
          <LogosProofWorkbench
            receipt={{
              schema: 'logos.receipt-v1',
              receipt_id: 'rcpt-focus-m14',
              verdict: 'PROVEN_UNBOUNDED',
              spec_kind: 'lean4',
              solver_digests: { lean4: 'sha256:9b2d4e18', souffle: 'sha256:88c4e019' },
              input_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
              lean_axioms_used: ['propext', 'Classical.choice', 'Quot.sound'],
              sorry_count: 0,
              cover_obligations_satisfied: 6,
              bindings_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
              heavy_flock_wait_ms: 14,
              lane: 'fast',
            }}
          />
        ) : kind === 'laplace_062' ? (
          <LaplaceTraceViewer
            transcript={{
              schema: 'laplace.transcript-v1',
              transcript_id: 'tr-focus-m14',
              transcript_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
              root_snapshot_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
              schedule: {
                schema: 'laplace.schedule-v1',
                schedule_id: 'sched-focus-m14',
                master_seed: 42,
                virtual_clock_start_ns: 0,
                quantum_rbc: 10_000,
                events: [{ at_epoch: 1, kind: 'quantum_step', tid: 1 }],
              },
              timeline: [
                {
                  epoch: 1,
                  virtual_time_ns: 1200,
                  tid: 1,
                  event_kind: 'cpg_commit',
                  symbol: 'SubstrateLowerer::deterministic_symbol_uid',
                  detail: 'Deterministic Blake3 NodeUid committed',
                  outcome: 'CLEAN',
                },
              ],
              fault_matrix: [],
            }}
            slice={{
              schema: 'laplace.slice-v1',
              slice_id: 'slice-focus-m14',
              trap_site: {
                epoch: 1,
                pc: '0x00401280',
                symbol: 'SubstrateLowerer::deterministic_symbol_uid',
                source_location: 'crates/basanos-cpg/src/lowering.rs:86',
                signal_or_assertion: 'INVARIANT_HELD',
              },
              causal_chain: [],
              byte_size: 512,
            }}
            receipt={{
              schema: 'laplace.receipt-v1',
              receipt_id: 'lap-rcpt-m14',
              laplace_binary_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
              target_sha256: '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab',
              schedule_sha256: '88c4e0192fa1b3d0e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
              transcript_sha256: '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
              canary_double_run: {
                run_a_retired_branches: 18420,
                run_b_retired_branches: 18420,
                run_a_post_state_sha256: '1d7a94c05e823f11e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                run_b_post_state_sha256: '1d7a94c05e823f11e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501',
                epochs_diverged: 0,
              },
              outcome: 'CLEAN',
              minimized_events_count: 1,
              heavy_flock_wait_ms: 8,
            }}
          />
        ) : (
          <div className="space-y-2">
            {spanRows.map((row) => {
              const isSelected = activeSelection.citationSha256 === row.sha256;
              return (
                <button
                  key={row.id}
                  type="button"
                  data-testid={`ref-span-${row.id}`}
                  onClick={() =>
                    onSelectSpan({
                      quote: row.text,
                      citationSha256: row.sha256,
                      sourceLabel: row.location,
                      custodyTier: activeEnclave,
                      tlp,
                    })
                  }
                  className={cn(
                    'flex w-full flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/8'
                      : 'border-border bg-background hover:border-primary/40',
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xxs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-mono">
                      {kind === 'cpg_058' ? (
                        <FileCode2 className="size-3" />
                      ) : kind === 'spec_diff' ? (
                        <GitCompare className="size-3" />
                      ) : (
                        <FileText className="size-3" />
                      )}
                      <span>{row.location}</span>
                    </span>
                    <span className="font-mono opacity-75">{row.sha256.slice(0, 15)}…</span>
                  </div>
                  <div
                    className={cn(
                      'font-mono text-xs leading-relaxed',
                      row.highlight === 'warn'
                        ? 'text-warning'
                        : row.highlight === 'ok'
                          ? 'text-success'
                          : 'text-foreground',
                    )}
                  >
                    {row.text}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Selection-to-Action Extraction Bar (`Ctrl/Cmd+Shift+T`, `Ctrl/Cmd+Shift+F`) */}
      <div
        data-testid="reference-extraction-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-background px-3 py-2 text-xs"
      >
        <div className="min-w-0 flex-1 truncate font-mono text-xxs text-muted-foreground">
          Selected: {activeSelection.sourceLabel} ({activeSelection.citationSha256.slice(0, 14)}…)
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="extract-subtask-btn"
            title="Extract as subtask (Ctrl/Cmd+Shift+T)"
            onClick={() => onExtractSubtask(activeSelection)}
            className="h-7 gap-1 px-2 text-xxs"
          >
            <Plus className="size-3" />
            <span>Subtask</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="extract-finding-btn"
            title="Extract as citation-anchored Decision/Finding (Ctrl/Cmd+Shift+F)"
            onClick={() => onExtractFinding(activeSelection)}
            className="h-7 gap-1 px-2 text-xxs"
          >
            <Scale className="size-3 text-primary" />
            <span>Decision / Finding</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
