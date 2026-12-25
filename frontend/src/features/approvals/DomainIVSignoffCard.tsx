import { useMemo, useState, type ReactNode } from 'react';
import {
  inboxCards,
  InboxCardError,
  KIND_LABELS,
  offeredOutcomes,
  type CardOutcome,
  type InboxCard,
} from './inboxCards';
import {
  defaultHardwareSignoffRationale,
  DOMAIN_IV_SIGNOFF_PLUGIN_ID,
  formatShortSha,
  parseDomainIVSignoffPayload,
} from './domainIVSignoff';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

const ACTION_LABELS: Record<CardOutcome, string> = {
  APPROVED: 'Approve Tapeout Sign-Off',
  REJECTED: 'Reject Sign-Off',
  MERGED: 'Merge',
  WAIVED: 'Waive',
};

interface Props {
  card: InboxCard;
  outcomes: CardOutcome[];
  about?: ReactNode;
  onDecided: (text: string, conflict?: boolean) => void;
}

/**
 * `inbox.domain_iv_signoff` (`MORPHE-117`, `ADR-0018`, `SAB-HW-06`) Reviewer Inbox card.
 *
 * Renders Domain IV hardware sign-off receipts (`aristoteles.morphe.signoff_receipt-v1`) including
 * PPA deltas, STA setup/hold slack & histograms, DRC/LVS counts, Chora PDN droop & junction temp
 * margins, and enforces `TLP:RED` local-only custody lock indicators when `custody_mode == "pdk_nda_airgap"`.
 */
export function DomainIVSignoffCard({ card, outcomes, about, onDecided }: Props) {
  const parsed = useMemo(() => parseDomainIVSignoffPayload(card), [card]);
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rationaleId = `domain-iv-card-${card.id}`;

  async function decide(outcome: CardOutcome) {
    if (busy) return;
    setBusy(true);
    setError('');
    const finalRationale = rationale.trim() || defaultHardwareSignoffRationale(card, parsed, outcome);
    try {
      const receipt = await inboxCards.resolve(card, outcome, finalRationale);
      const summary =
        outcome === 'APPROVED'
          ? `${card.title}: hardware sign-off receipt signed (approved, receipt ${receipt.id}).`
          : `${card.title}: decision signed (${outcome.toLowerCase()}, receipt ${receipt.id}).`;
      if (receipt.delivery?.state === 'REFUSED') {
        onDecided(`${summary} ${card.source} refused it, so the card is open again: ${receipt.delivery.error}`, true);
      } else if (receipt.delivery?.state === 'PENDING') {
        onDecided(`${summary} ${card.source} could not be reached yet; Modulo keeps trying.`);
      } else {
        onDecided(summary);
      }
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) {
        onDecided(`${card.title}: ${e.message}`, true);
      } else {
        setError(e instanceof Error ? e.message : 'Unable to record hardware sign-off decision.');
      }
    } finally {
      setBusy(false);
    }
  }

  const availableOutcomes = offeredOutcomes(card, outcomes.length ? outcomes : ['APPROVED', 'REJECTED']);
  const gates = parsed?.verificationGates;
  const staClean = gates ? gates.staWorstSetupSlackNs >= 0 && gates.staWorstHoldSlackNs >= 0 : false;
  const drcLvsClean = gates ? gates.drcViolations === 0 && gates.lvsMismatches === 0 : false;
  const droopMarginMv = gates ? gates.maxAllowableDroopMv - gates.choraWorstDroopMv : 0;
  const thermalMarginC = gates ? gates.maxJunctionTempC - gates.choraPeakJunctionC : 0;
  const physicsClean = gates ? droopMarginMv > 0 && thermalMarginC > 0 : false;
  const histMax = parsed?.staSlackHistogram.reduce((acc, b) => Math.max(acc, b.count), 1) ?? 1;

  return (
    <li
      className="py-4"
      data-testid="domain-iv-signoff-card"
      data-plugin-id={DOMAIN_IV_SIGNOFF_PLUGIN_ID}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>
          {KIND_LABELS[card.kind] ?? card.kind} · {card.source}
        </span>
        {parsed && (
          <>
            <span
              data-testid="domain-iv-tier-badge"
              className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px]"
            >
              Tier {parsed.tier}
            </span>
            <span
              data-testid="domain-iv-pdk-badge"
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case"
            >
              {parsed.pdk}
            </span>
            <span
              data-testid="domain-iv-custody-badge"
              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                parsed.localOnlyCustody
                  ? 'border-destructive text-destructive'
                  : 'border-border text-foreground'
              }`}
            >
              {parsed.tlpCeiling} · {parsed.custodyMode}
            </span>
          </>
        )}
      </div>

      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 whitespace-pre-wrap text-sm">{card.summary}</p>}
      {about}

      {parsed?.localOnlyCustody && (
        <div
          role="note"
          data-testid="domain-iv-nda-lock-banner"
          className="mt-2 max-w-2xl rounded border border-destructive/60 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <strong>SAB-HW-06 TLP:RED Local-Only Custody Lock:</strong> Commercial NDA PDK enclave (
          <code>pdk_nda_airgap</code>). Outbound RPC, cloud LLM calls, and TLP:AMBER/GREEN exports are
          structurally blocked.
        </div>
      )}

      {parsed && gates && (
        <div className="mt-3 max-w-2xl space-y-3">
          {parsed.ppaDeltas && (
            <section
              aria-label="PPA deltas"
              data-testid="domain-iv-ppa-deltas"
              className="rounded border border-border p-3 text-sm"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                PPA Deltas
              </h3>
              <dl className="mt-2 grid grid-cols-3 gap-2">
                <div className="rounded bg-muted/50 p-2">
                  <dt className="text-xs text-muted-foreground">Area delta</dt>
                  <dd data-testid="domain-iv-area-delta" className="mt-0.5 font-mono text-sm font-semibold">
                    {parsed.ppaDeltas.areaDeltaPct !== undefined
                      ? `${parsed.ppaDeltas.areaDeltaPct > 0 ? '+' : ''}${parsed.ppaDeltas.areaDeltaPct.toFixed(1)}%`
                      : '—'}
                  </dd>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <dt className="text-xs text-muted-foreground">Power delta</dt>
                  <dd data-testid="domain-iv-power-delta" className="mt-0.5 font-mono text-sm font-semibold">
                    {parsed.ppaDeltas.powerDeltaMw !== undefined
                      ? `${parsed.ppaDeltas.powerDeltaMw > 0 ? '+' : ''}${parsed.ppaDeltas.powerDeltaMw.toFixed(2)} mW`
                      : '—'}
                  </dd>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <dt className="text-xs text-muted-foreground">Freq delta</dt>
                  <dd data-testid="domain-iv-freq-delta" className="mt-0.5 font-mono text-sm font-semibold">
                    {parsed.ppaDeltas.freqDeltaMhz !== undefined
                      ? `${parsed.ppaDeltas.freqDeltaMhz > 0 ? '+' : ''}${parsed.ppaDeltas.freqDeltaMhz.toFixed(1)} MHz`
                      : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          )}

          <section
            aria-label="Timing and physical verification"
            data-testid="domain-iv-verification-gates"
            className="rounded border border-border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                STA Slack, DRC/LVS &amp; Formal Gates
              </h3>
              <span
                data-testid="domain-iv-sva-status"
                className="rounded border border-border px-2 py-0.5 font-mono text-xs"
              >
                SVA: {gates.formalSvaStatus} · Kill {(gates.hdlMutationKillRate * 100).toFixed(0)}%
              </span>
            </div>

            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Setup WNS</dt>
                <dd
                  data-testid="domain-iv-setup-slack"
                  className={`mt-0.5 font-mono text-sm font-semibold ${
                    staClean ? 'text-foreground' : 'text-destructive'
                  }`}
                >
                  {gates.staWorstSetupSlackNs >= 0 ? '+' : ''}
                  {gates.staWorstSetupSlackNs.toFixed(2)} ns
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Hold WNS</dt>
                <dd
                  data-testid="domain-iv-hold-slack"
                  className={`mt-0.5 font-mono text-sm font-semibold ${
                    staClean ? 'text-foreground' : 'text-destructive'
                  }`}
                >
                  {gates.staWorstHoldSlackNs >= 0 ? '+' : ''}
                  {gates.staWorstHoldSlackNs.toFixed(2)} ns
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">DRC / LVS</dt>
                <dd
                  data-testid="domain-iv-drc-lvs"
                  className={`mt-0.5 font-mono text-sm font-semibold ${
                    drcLvsClean ? 'text-foreground' : 'text-destructive'
                  }`}
                >
                  {gates.drcViolations} / {gates.lvsMismatches}
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">CDC / Vacuity</dt>
                <dd data-testid="domain-iv-cdc-vacuity" className="mt-0.5 font-mono text-sm font-semibold">
                  {gates.cdcSouffleViolations} / {gates.coverVacuityFailures}
                </dd>
              </div>
            </dl>

            {parsed.staSlackHistogram.length > 0 && (
              <div data-testid="domain-iv-sta-histogram" className="mt-3 space-y-1">
                <p className="text-xs text-muted-foreground">STA Slack Histogram</p>
                {parsed.staSlackHistogram.map((bucket) => (
                  <div key={bucket.label} className="flex items-center gap-2 text-xs">
                    <span className="w-24 font-mono text-muted-foreground">{bucket.label}</span>
                    <div className="h-2 flex-1 rounded bg-muted">
                      <div
                        className="h-2 rounded bg-primary"
                        style={{ width: `${Math.max(4, Math.round((bucket.count / histMax) * 100))}%` }}
                      />
                    </div>
                    <span className="w-10 text-right font-mono">{bucket.count}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section
            aria-label="Chora multi-physics margins"
            data-testid="domain-iv-chora-physics"
            className="rounded border border-border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Chora Multi-Physics Margins
              </h3>
              <span
                className={`rounded border px-2 py-0.5 text-xs font-semibold ${
                  physicsClean ? 'border-primary text-foreground' : 'border-destructive text-destructive'
                }`}
              >
                {physicsClean ? 'Within Guardband' : 'Margin Violation'}
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2">
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Worst PDN Droop</dt>
                <dd data-testid="domain-iv-chora-droop" className="mt-0.5 font-mono text-sm font-semibold">
                  {gates.choraWorstDroopMv.toFixed(1)} mV (margin +{droopMarginMv.toFixed(1)} mV)
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Peak Junction Temp</dt>
                <dd data-testid="domain-iv-chora-temp" className="mt-0.5 font-mono text-sm font-semibold">
                  {gates.choraPeakJunctionC.toFixed(1)} °C (margin +{thermalMarginC.toFixed(1)} °C)
                </dd>
              </div>
            </dl>
          </section>

          <section
            aria-label="Hardware provenance digests"
            data-testid="domain-iv-digests"
            className="rounded border border-border p-3 text-xs"
          >
            <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
              Pinned Hardware Digests
            </h3>
            <dl className="mt-1.5 space-y-1">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">RTL Commit:</dt>
                <dd>
                  <code data-testid="domain-iv-rtl-sha">{formatShortSha(parsed.rtlCommitSha)}</code>
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">SystemRDL SHA-256:</dt>
                <dd>
                  <code data-testid="domain-iv-rdl-sha">{formatShortSha(parsed.systemrdlSha256)}</code>
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">GDSII SHA-256:</dt>
                <dd>
                  <code data-testid="domain-iv-gds-sha" className="break-all">
                    {parsed.gdsiiSha256}
                  </code>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}

      {error && (
        <p role="alert" className="my-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <label htmlFor={rationaleId} className="mt-2 block text-sm">
        Sign-off note (optional — defaults to pinned GDSII hardware sign-off statement)
      </label>
      <textarea
        id={rationaleId}
        className={`${field} min-h-14 w-full max-w-xl`}
        value={rationale}
        maxLength={2000}
        disabled={busy}
        placeholder="Optional reviewer note bound into the Ed25519 sign-off receipt"
        onChange={(e) => setRationale(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        {availableOutcomes.map((outcome) => (
          <button
            key={outcome}
            type="button"
            className={
              outcome === 'APPROVED'
                ? `${field} border-primary bg-primary font-medium text-primary-foreground`
                : field
            }
            disabled={busy}
            onClick={() => void decide(outcome)}
          >
            {ACTION_LABELS[outcome]}
          </button>
        ))}
      </div>
    </li>
  );
}
