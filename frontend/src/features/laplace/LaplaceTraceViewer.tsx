import { useMemo, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, cn } from '@/ui';
import {
  evaluateLaplaceReceiptFailClosed,
  isPublicGardenBlocked,
  LAPLACE_TRACE_VIEWER_PLUGIN_ID,
  LAPLACE_TRACE_VIEWER_PLUGIN_NUMBER,
  stripAnsiEscapes,
  type LaplaceReceiptV1,
  type LaplaceSliceV1,
  type LaplaceTranscriptV1,
} from './laplaceContracts';

export interface LaplaceTraceViewerProps {
  label?: string;
  transcript: LaplaceTranscriptV1;
  slice: LaplaceSliceV1;
  receipt: LaplaceReceiptV1;
  className?: string;
}

/**
 * `#062` `engineering.laplace_trace_viewer` (`ADR-0022`, `LAPLACE-313`) strictly read-only
 * stateless projector (`storage = "stateless_projector"`, `db_writes == 0`, zero SQL write
 * permissions) displaying deterministic execution timelines, reverse-watchpoint causal chains,
 * syscall/IRQ/co-sim fault matrices, Canary Double-Run (`LAPLACE-INV-02`) verification banners,
 * and ANSI-stripped `<untrusted_target_code>` frames (`SAB-LAPLACE-04`).
 */
export function LaplaceTraceViewer({
  label = 'Laplace Trace Viewer (#062)',
  transcript,
  slice,
  receipt,
  className,
}: LaplaceTraceViewerProps) {
  const [selectedEpoch, setSelectedEpoch] = useState<number | null>(null);

  const audit = useMemo(
    () => evaluateLaplaceReceiptFailClosed(receipt, transcript),
    [receipt, transcript],
  );

  const sanitized = useMemo(() => {
    let strippedTotal = 0;

    const timeline = (transcript.timeline ?? []).map((ev) => {
      const sym = stripAnsiEscapes(ev.symbol);
      const det = stripAnsiEscapes(ev.detail);
      const raw = stripAnsiEscapes(ev.raw_frame);
      strippedTotal += sym.strippedCount + det.strippedCount + raw.strippedCount;
      return {
        ...ev,
        symbol: sym.sanitized,
        detail: det.sanitized,
        raw_frame: raw.sanitized,
      };
    });

    const faultMatrix = (transcript.fault_matrix ?? []).map((entry) => {
      const tgt = stripAnsiEscapes(entry.target);
      const act = stripAnsiEscapes(entry.injected_action);
      const notes = stripAnsiEscapes(entry.notes);
      strippedTotal += tgt.strippedCount + act.strippedCount + notes.strippedCount;
      return {
        ...entry,
        target: tgt.sanitized,
        injected_action: act.sanitized,
        notes: notes.sanitized,
      };
    });

    const trapSym = stripAnsiEscapes(slice.trap_site.symbol);
    const trapLoc = stripAnsiEscapes(slice.trap_site.source_location);
    const trapSig = stripAnsiEscapes(slice.trap_site.signal_or_assertion);
    const trapFrame = stripAnsiEscapes(slice.trap_site.untrusted_frame);
    strippedTotal +=
      trapSym.strippedCount +
      trapLoc.strippedCount +
      trapSig.strippedCount +
      trapFrame.strippedCount;

    const causalChain = (slice.causal_chain ?? []).map((hop) => {
      const sym = stripAnsiEscapes(hop.symbol);
      const loc = stripAnsiEscapes(hop.source_location);
      const det = stripAnsiEscapes(hop.detail);
      const frame = stripAnsiEscapes(hop.untrusted_frame);
      strippedTotal +=
        sym.strippedCount + loc.strippedCount + det.strippedCount + frame.strippedCount;
      return {
        ...hop,
        symbol: sym.sanitized,
        source_location: loc.sanitized,
        detail: det.sanitized,
        untrusted_frame: frame.sanitized,
      };
    });

    return {
      strippedTotal,
      timeline,
      faultMatrix,
      trapSite: {
        ...slice.trap_site,
        symbol: trapSym.sanitized,
        source_location: trapLoc.sanitized,
        signal_or_assertion: trapSig.sanitized,
        untrusted_frame: trapFrame.sanitized,
      },
      causalChain,
    };
  }, [transcript, slice]);

  const publicGardenBlocked = isPublicGardenBlocked(
    receipt.custody_class ?? transcript.custody_class,
    receipt.max_exposure ?? transcript.max_exposure,
    receipt.tlp ?? transcript.tlp,
  );

  const visibleTimeline =
    selectedEpoch === null
      ? sanitized.timeline
      : sanitized.timeline.filter((ev) => ev.epoch === selectedEpoch);

  return (
    <section
      aria-label={label}
      data-testid="laplace-trace-viewer"
      data-plugin-id={LAPLACE_TRACE_VIEWER_PLUGIN_ID}
      data-plugin-number={LAPLACE_TRACE_VIEWER_PLUGIN_NUMBER}
      data-storage="stateless_projector"
      data-db-writes="0"
      data-fail-closed={String(audit.failClosed)}
      data-public-garden-blocked={String(publicGardenBlocked)}
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" data-testid="laplace-stateless-badge" className="font-mono text-[11px]">
            stateless_projector · 0 DB writes
          </Badge>
          <Badge
            variant={audit.canaryVerified && !audit.failClosed ? 'secondary' : 'destructive'}
            data-testid="laplace-canary-badge"
            className="font-mono text-[11px]"
          >
            {audit.canaryVerified && !audit.failClosed
              ? `CANARY PASS · epochs_diverged=${audit.epochsDiverged}`
              : `${audit.effectiveOutcome} · epochs_diverged=${audit.epochsDiverged}`}
          </Badge>
          <Badge
            variant={publicGardenBlocked ? 'outline' : 'secondary'}
            data-testid="laplace-custody-badge"
            className="font-mono text-[11px]"
          >
            {publicGardenBlocked ? 'Public Garden: BLOCKED' : 'Public Garden: ELIGIBLE'}
          </Badge>
        </div>
        <span data-testid="laplace-transcript-meta" className="font-mono text-muted-foreground">
          {transcript.transcript_id} · lane: {transcript.lane ?? 'fast'} · flock wait:{' '}
          {receipt.heavy_flock_wait_ms}ms
        </span>
      </div>

      {audit.banners.map((banner) => (
        <Alert
          key={banner.code}
          variant="destructive"
          data-testid={`laplace-banner-${banner.code}`}
        >
          <AlertTitle className="font-mono text-xs">
            {banner.code} ({banner.sabotage_gate})
          </AlertTitle>
          <AlertDescription className="text-xs">{banner.message}</AlertDescription>
        </Alert>
      ))}

      <div className="grid gap-2 rounded-md border border-border bg-background/70 p-2.5 text-xs sm:grid-cols-3">
        <div>
          <div className="text-muted-foreground">Canary Double-Run (LAPLACE-INV-02)</div>
          <div data-testid="laplace-canary-rbc" className="mt-1 font-mono text-[11px] text-foreground">
            rbc A/B: {receipt.canary_double_run.run_a_retired_branches} /{' '}
            {receipt.canary_double_run.run_b_retired_branches}
          </div>
          <div data-testid="laplace-canary-post-state" className="truncate font-mono text-[11px] text-muted-foreground">
            post-state: {receipt.canary_double_run.run_a_post_state_sha256}
          </div>
        </div>

        <div>
          <div className="text-muted-foreground">Deterministic Schedule &amp; Target</div>
          <div className="mt-1 truncate font-mono text-[11px] text-foreground">
            target: {receipt.target_sha256}
          </div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            schedule: {receipt.schedule_sha256} ({receipt.minimized_events_count} events)
          </div>
        </div>

        <div>
          <div className="text-muted-foreground">Untrusted Frame Sanitization (SAB-LAPLACE-04)</div>
          <div data-testid="laplace-ansi-stripped" className="mt-1 font-mono text-[11px] text-foreground">
            ANSI sequences stripped: {sanitized.strippedTotal}
          </div>
          <div className="font-mono text-[11px] text-muted-foreground">
            slice: {slice.slice_id} ({slice.byte_size} B)
          </div>
        </div>
      </div>

      <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
            Deterministic Execution Timeline
          </h3>
          {selectedEpoch !== null && (
            <button
              type="button"
              data-testid="laplace-clear-epoch-filter"
              onClick={() => setSelectedEpoch(null)}
              className="font-mono text-[11px] text-primary underline"
            >
              Show all epochs (filtered: #{selectedEpoch})
            </button>
          )}
        </div>
        <ol data-testid="laplace-timeline-list" className="mt-1.5 space-y-1 font-mono text-[11px]">
          {visibleTimeline.map((ev, idx) => (
            <li
              key={`${ev.epoch}-${ev.tid}-${idx}`}
              data-testid={`laplace-timeline-epoch-${ev.epoch}`}
              className="rounded border border-border/60 bg-surface/50 px-2 py-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedEpoch(ev.epoch === selectedEpoch ? null : ev.epoch)}
                  className="font-semibold text-foreground hover:underline"
                >
                  epoch #{ev.epoch} · tid={ev.tid} · {ev.event_kind} · {ev.symbol}
                </button>
                <span className="text-muted-foreground">{ev.outcome}</span>
              </div>
              <div className="text-muted-foreground">{ev.detail}</div>
              {ev.raw_frame && (
                <pre
                  data-testid={`laplace-timeline-frame-${ev.epoch}`}
                  className="mt-1 overflow-x-auto rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-foreground"
                >
                  {`<untrusted_target_code>${ev.raw_frame}</untrusted_target_code>`}
                </pre>
              )}
            </li>
          ))}
        </ol>
      </div>

      <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
            Reverse-Watchpoint Causal Chain (laplace.slice-v1)
          </h3>
          <span className="font-mono text-[11px] text-muted-foreground">
            trap @{sanitized.trapSite.epoch} · {sanitized.trapSite.pc}
          </span>
        </div>
        <div
          data-testid="laplace-trap-site"
          className="mt-1.5 rounded border border-destructive/40 bg-destructive/5 px-2 py-1.5 font-mono text-[11px]"
        >
          <div className="font-semibold text-destructive">
            TRAP: {sanitized.trapSite.symbol} ({sanitized.trapSite.source_location}) —{' '}
            {sanitized.trapSite.signal_or_assertion}
          </div>
          {sanitized.trapSite.untrusted_frame && (
            <div className="mt-0.5 text-foreground">{sanitized.trapSite.untrusted_frame}</div>
          )}
        </div>
        <ol data-testid="laplace-causal-chain" className="mt-1.5 space-y-1 font-mono text-[11px]">
          {sanitized.causalChain.map((hop) => (
            <li
              key={hop.hop_index}
              data-testid={`laplace-causal-hop-${hop.hop_index}`}
              className="rounded border border-border/60 bg-surface/50 px-2 py-1"
            >
              <div className="font-semibold text-foreground">
                ← hop #{hop.hop_index} [epoch {hop.epoch}] {hop.kind} · {hop.address_or_reg} ·{' '}
                {hop.symbol} ({hop.source_location})
              </div>
              <div className="text-muted-foreground">{hop.detail}</div>
              {hop.untrusted_frame && (
                <div className="mt-0.5 text-foreground">{hop.untrusted_frame}</div>
              )}
            </li>
          ))}
        </ol>
      </div>

      <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
        <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
          Fault-Schedule Matrix
        </h3>
        <ul data-testid="laplace-fault-matrix" className="mt-1.5 space-y-1 font-mono text-[11px]">
          {sanitized.faultMatrix.map((fault) => (
            <li
              key={fault.fault_id}
              data-testid={`laplace-fault-${fault.fault_id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-surface/50 px-2 py-1"
            >
              <span>
                <span className="font-semibold text-foreground">{fault.fault_id}</span> [epoch{' '}
                {fault.at_epoch} · {fault.plane}] {fault.fault_kind} → {fault.target} (
                {fault.injected_action})
              </span>
              <Badge
                variant={fault.divergence_detected ? 'destructive' : 'outline'}
                className="font-mono text-[10px]"
              >
                {fault.divergence_detected
                  ? 'DIVERGED'
                  : fault.recovered
                    ? 'RECOVERED'
                    : 'REPRODUCED'}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
