import { useMemo } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, cn } from '@/ui';
import {
  evaluateGlossaLowering,
  GLOSSA_LOWERING_DIFF_PLUGIN_ID,
  GLOSSA_LOWERING_DIFF_PLUGIN_NUMBER,
  type GlossaLoweringSpecInput,
} from './logosContracts';

export interface GlossaLoweringDiffProps {
  label?: string;
  spec: GlossaLoweringSpecInput;
  className?: string;
}

/**
 * `#060` `engineering.glossa_lowering_diff` (`ADR-0021`, `LOGOS-238`) read-only stateless
 * projector comparing verified `logos.model-v1` / `SystemRDL` specifications against lowered
 * Rust/C/Wasm/Chora/SystemVerilog artifacts with `systemrdl_sha256` & `bindings_sha256` drift
 * indicators and Plane 5 pre-emit proof gate verification (zero DB writes).
 */
export function GlossaLoweringDiff({
  label = 'Glossa Lowering Diff (#060)',
  spec,
  className,
}: GlossaLoweringDiffProps) {
  const evaluated = useMemo(() => evaluateGlossaLowering(spec), [spec]);

  return (
    <section
      aria-label={label}
      data-testid="glossa-lowering-diff"
      data-plugin-id={GLOSSA_LOWERING_DIFF_PLUGIN_ID}
      data-plugin-number={GLOSSA_LOWERING_DIFF_PLUGIN_NUMBER}
      data-storage="stateless_projector"
      data-db-writes="0"
      data-drift-status={evaluated.driftStatus}
      data-emit-blocked={String(evaluated.emitBlocked)}
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" data-testid="glossa-stateless-badge" className="font-mono text-[11px]">
            stateless_projector · 0 DB writes
          </Badge>
          <Badge variant="secondary" data-testid="glossa-target-badge" className="font-mono text-[11px]">
            {spec.spec_format} → {spec.target}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={evaluated.driftStatus === 'IN_SYNC' ? 'secondary' : 'destructive'}
            data-testid="glossa-drift-badge"
            className="font-mono text-[11px]"
          >
            Drift: {evaluated.driftStatus}
          </Badge>
          <Badge
            variant={evaluated.preEmitProofPassed ? 'secondary' : 'destructive'}
            data-testid="glossa-preemit-badge"
            className="font-mono text-[11px]"
          >
            Pre-Emit Proof: {evaluated.preEmitProofPassed ? 'PASSED' : 'BLOCKED'} ({evaluated.preEmitVerdict})
          </Badge>
        </div>
      </div>

      {evaluated.banners.map((banner) => (
        <Alert
          key={banner.code}
          variant="destructive"
          data-testid={`glossa-banner-${banner.code}`}
        >
          <AlertTitle className="font-mono text-xs">
            {banner.code} ({banner.sabotage_gate})
          </AlertTitle>
          <AlertDescription className="text-xs">{banner.message}</AlertDescription>
        </Alert>
      ))}

      <dl className="grid gap-2 rounded-md border border-border bg-background/70 p-2.5 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">systemrdl_sha256</dt>
          <dd data-testid="glossa-systemrdl-sha" className="truncate font-mono text-[11px] text-foreground">
            observed: {spec.systemrdl_sha256}
          </dd>
          <dd className="truncate font-mono text-[11px] text-muted-foreground">
            expected: {spec.expected_systemrdl_sha256}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">bindings_sha256</dt>
          <dd data-testid="glossa-bindings-sha" className="truncate font-mono text-[11px] text-foreground">
            observed: {spec.bindings_sha256}
          </dd>
          <dd className="truncate font-mono text-[11px] text-muted-foreground">
            expected: {spec.expected_bindings_sha256}
          </dd>
        </div>
      </dl>

      <div className="overflow-x-auto rounded-md border border-border bg-background/60">
        <table data-testid="glossa-diff-table" className="w-full border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-border bg-surface/60 text-left text-muted-foreground">
              <th className="w-10 px-2 py-1">#</th>
              <th className="w-1/2 px-2 py-1">Verified Spec ({spec.spec_id})</th>
              <th className="w-10 border-l border-border px-2 py-1">#</th>
              <th className="w-1/2 px-2 py-1">Lowered Artifact ({spec.target})</th>
            </tr>
          </thead>
          <tbody>
            {evaluated.diffLines.map((row, idx) => (
              <tr
                key={idx}
                data-diff-status={row.status}
                className={cn(
                  'border-b border-border/50 align-top',
                  row.status === 'LOWERED' && 'bg-amber-500/5',
                  row.status === 'EMITTED' && 'bg-emerald-500/5',
                  row.status === 'SPEC_ONLY' && 'bg-sky-500/5',
                )}
              >
                <td className="px-2 py-0.5 text-muted-foreground">{row.spec_line_number ?? ''}</td>
                <td className="whitespace-pre-wrap px-2 py-0.5 text-foreground">{row.spec_line}</td>
                <td className="border-l border-border px-2 py-0.5 text-muted-foreground">
                  {row.lowered_line_number ?? ''}
                </td>
                <td className="whitespace-pre-wrap px-2 py-0.5 text-foreground">{row.lowered_line}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
