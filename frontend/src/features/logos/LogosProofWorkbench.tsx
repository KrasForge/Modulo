import { useMemo } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, cn } from '@/ui';
import {
  evaluateReceiptFailClosed,
  LOGOS_PROOF_WORKBENCH_PLUGIN_ID,
  LOGOS_PROOF_WORKBENCH_PLUGIN_NUMBER,
  STANDARD_LEAN_AXIOMS,
  type LogosArchVerdictV1,
  type LogosEnvelopeV1,
  type LogosReceiptV1,
  type LogosWitnessV1,
} from './logosContracts';

export interface LogosProofWorkbenchProps {
  label?: string;
  receipt: LogosReceiptV1;
  archVerdict?: LogosArchVerdictV1 | null;
  witness?: LogosWitnessV1 | null;
  envelope?: LogosEnvelopeV1 | null;
  className?: string;
}

/**
 * `#059` `engineering.logos_proof_workbench` (`ADR-0021`, `LOGOS-238`) read-only stateless
 * projector displaying `logos.receipt-v1` verdicts, pinned solver SHA-256 digests, Lean 4
 * standard-axiom whitelist status, non-vacuity cover counts, `logos.arch_verdict-v1` custody
 * findings, `logos.witness-v1` traces, and `logos.envelope-v1` bounds with zero DB writes.
 */
export function LogosProofWorkbench({
  label = 'Logos Proof Workbench (#059)',
  receipt,
  archVerdict,
  witness,
  envelope,
  className,
}: LogosProofWorkbenchProps) {
  const audit = useMemo(() => evaluateReceiptFailClosed(receipt), [receipt]);
  const solverEntries = Object.entries(receipt.solver_digests ?? {});
  const verdictVariant = audit.failClosed
    ? 'destructive'
    : audit.effectiveVerdict === 'PROVEN_UNBOUNDED' ||
        audit.effectiveVerdict === 'VERIFIED_BOUNDED' ||
        audit.effectiveVerdict === 'OPTIMAL_SAT'
      ? 'secondary'
      : 'destructive';

  return (
    <section
      aria-label={label}
      data-testid="logos-proof-workbench"
      data-plugin-id={LOGOS_PROOF_WORKBENCH_PLUGIN_ID}
      data-plugin-number={LOGOS_PROOF_WORKBENCH_PLUGIN_NUMBER}
      data-storage="stateless_projector"
      data-db-writes="0"
      data-fail-closed={String(audit.failClosed)}
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" data-testid="logos-stateless-badge" className="font-mono text-[11px]">
            stateless_projector · 0 DB writes
          </Badge>
          <Badge variant={verdictVariant} data-testid="logos-verdict-badge" className="font-mono text-[11px]">
            {audit.effectiveVerdict}
          </Badge>
        </div>
        <span data-testid="logos-receipt-id" className="font-mono text-muted-foreground">
          {receipt.receipt_id} · lane: {receipt.lane ?? 'fast'} · flock wait: {receipt.heavy_flock_wait_ms}ms
        </span>
      </div>

      {audit.banners.map((banner) => (
        <Alert
          key={banner.code}
          variant="destructive"
          data-testid={`logos-banner-${banner.code}`}
        >
          <AlertTitle className="font-mono text-xs">
            {banner.code} ({banner.sabotage_gate})
          </AlertTitle>
          <AlertDescription className="text-xs">{banner.message}</AlertDescription>
        </Alert>
      ))}

      <div className="grid gap-2 rounded-md border border-border bg-background/70 p-2.5 text-xs sm:grid-cols-3">
        <div>
          <div className="text-muted-foreground">Lean 4 Axiom Whitelist</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge
              variant={audit.leanAxiomWhitelistPassed ? 'secondary' : 'destructive'}
              data-testid="logos-lean-axiom-badge"
              className="font-mono text-[11px]"
            >
              {audit.leanAxiomWhitelistPassed
                ? `WHITELIST PASS (${(receipt.lean_axioms_used ?? []).length}/${STANDARD_LEAN_AXIOMS.length})`
                : `UNSOUND AXIOM / SORRY (${audit.nonStandardAxioms.length} non-std, sorry=${receipt.sorry_count ?? 0})`}
            </Badge>
          </div>
          <div data-testid="logos-lean-axioms-list" className="mt-1 font-mono text-[11px] text-muted-foreground">
            {(receipt.lean_axioms_used ?? []).length > 0
              ? receipt.lean_axioms_used.join(', ')
              : 'No Lean axioms used'}
          </div>
        </div>

        <div>
          <div className="text-muted-foreground">Non-Vacuity Cover Gate</div>
          <div className="mt-1 flex items-center gap-1.5">
            <Badge
              variant={audit.nonVacuityPassed ? 'secondary' : 'destructive'}
              data-testid="logos-cover-count-badge"
              className="font-mono text-[11px]"
            >
              {receipt.cover_obligations_satisfied} covers satisfied
            </Badge>
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            spec: {receipt.spec_kind ?? 'lean4'} · {audit.nonVacuityPassed ? 'non-vacuous' : 'VACUOUS'}
          </div>
        </div>

        <div>
          <div className="text-muted-foreground">Bindings &amp; Input Digests</div>
          <div data-testid="logos-input-sha" className="mt-1 truncate font-mono text-[11px] text-foreground">
            input: {receipt.input_sha256}
          </div>
          <div data-testid="logos-bindings-sha" className="truncate font-mono text-[11px] text-muted-foreground">
            bindings: {receipt.bindings_sha256}
          </div>
        </div>
      </div>

      <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
        <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
          Pinned Solver Binary Digests (LOGOS-INV-04)
        </h3>
        <ul data-testid="logos-solver-digests" className="mt-1.5 space-y-1 font-mono text-[11px]">
          {solverEntries.map(([solver, digest]) => (
            <li key={solver} className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{solver}</span>
              <span className="truncate text-muted-foreground">{digest}</span>
            </li>
          ))}
        </ul>
      </div>

      {archVerdict && (
        <div
          data-testid="logos-arch-verdict"
          className="rounded-md border border-border bg-background/60 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wide text-muted-foreground">
              Arch Verdict · {archVerdict.pack_id}
            </span>
            <Badge
              variant={archVerdict.status === 'PASS' ? 'secondary' : 'destructive'}
              data-testid="logos-arch-status-badge"
              className="font-mono text-[11px]"
            >
              {archVerdict.status} · {archVerdict.wall_ms}ms
            </Badge>
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            merkle: {archVerdict.facts_merkle_root}
          </div>
          {archVerdict.violations.length > 0 ? (
            <ul data-testid="logos-arch-violations" className="mt-2 space-y-1">
              {archVerdict.violations.map((v, idx) => (
                <li
                  key={`${v.rule_id}-${v.subject_id}-${idx}`}
                  className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 font-mono text-[11px]"
                >
                  <span className="font-semibold text-destructive">{v.rule_id}</span> [{v.subject_id}{' '}
                  #{v.plugin_number}] {v.file}:{v.line} — {v.message}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-1 text-muted-foreground">
              Zero custody violations across {archVerdict.registered_plugin_count ?? 200}/200 closed-world plugins.
            </div>
          )}
        </div>
      )}

      {witness && (
        <div
          data-testid="logos-witness-trace"
          className="rounded-md border border-border bg-background/60 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wide text-muted-foreground">
              Witness Trace ({witness.witness_kind})
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {witness.witness_id} · {witness.solver}
            </span>
          </div>
          <p className="mt-1 text-foreground">{witness.summary}</p>
          {witness.steps && witness.steps.length > 0 && (
            <ol data-testid="logos-witness-steps" className="mt-1.5 space-y-1 font-mono text-[11px]">
              {witness.steps.map((step, idx) => (
                <li key={idx} className="rounded bg-surface/60 px-2 py-1">
                  #{idx}: {JSON.stringify(step)}
                </li>
              ))}
            </ol>
          )}
          {witness.unsat_core_atoms && witness.unsat_core_atoms.length > 0 && (
            <ul data-testid="logos-witness-unsat-core" className="mt-1.5 space-y-1 font-mono text-[11px]">
              {witness.unsat_core_atoms.map((atom) => (
                <li key={atom} className="text-destructive">
                  {atom}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {envelope && (
        <div
          data-testid="logos-envelope-panel"
          className="rounded-md border border-border bg-background/60 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wide text-muted-foreground">
              Chora Operating Envelope (logos.envelope-v1)
            </span>
            <Badge variant="secondary" className="font-mono text-[11px]">
              {envelope.proof_status} · {envelope.non_vacuous_covers_hit} covers
            </Badge>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px]">
            <span>max_sustained_alpha={envelope.operating_bounds.max_sustained_toggle_alpha}</span>
            <span>max_burst_alpha={envelope.operating_bounds.max_burst_toggle_alpha}</span>
            <span>window={envelope.operating_bounds.max_burst_window_cycles}cyc</span>
            <span>states=[{envelope.operating_bounds.legal_power_states.join(', ')}]</span>
          </div>
          {envelope.operating_bounds.parameter_clamps.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 font-mono text-[11px]">
              {envelope.operating_bounds.parameter_clamps.map((clamp) => (
                <li key={clamp.expr}>
                  [{clamp.proven ? 'PROVEN' : 'UNPROVEN'}] {clamp.expr}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
