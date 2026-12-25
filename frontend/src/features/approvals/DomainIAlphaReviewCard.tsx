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
  defaultAirGapRationale,
  DOMAIN_I_ALPHA_REVIEW_PLUGIN_ID,
  formatEv,
  formatPercent,
  formatQuantileLabel,
  formatShortDigest,
  parseDomainIAlphaReviewPayload,
} from './domainIAlphaReview';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

const ACTION_LABELS: Record<CardOutcome, string> = {
  APPROVED: 'Approve Air-Gap Export',
  REJECTED: 'Reject',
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
 * `inbox.domain_i_alpha_review` (`MEV-112`, `ADR-0013`) Reviewer Inbox card.
 *
 * Renders Domain I v3.0 keyless alpha-promotion artifacts (`sim_scorecard.json`, `fork-delta`
 * summary, `mev.alpha_spec-v1.json` / `chora.witness-v1` / `logos` safety receipt digests) and
 * provides one-click Approve Air-Gap Export / Reject actions emitting Ed25519-signed
 * `modulo.approval.decision.v1` receipts pinned to `artifact_sha256`.
 */
export function DomainIAlphaReviewCard({ card, outcomes, about, onDecided }: Props) {
  const parsed = useMemo(() => parseDomainIAlphaReviewPayload(card), [card]);
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rationaleId = `domain-i-card-${card.id}`;

  async function decide(outcome: CardOutcome) {
    if (busy) return;
    setBusy(true);
    setError('');
    const finalRationale = rationale.trim() || defaultAirGapRationale(card, parsed, outcome);
    try {
      const receipt = await inboxCards.resolve(card, outcome, finalRationale);
      const summary =
        outcome === 'APPROVED'
          ? `${card.title}: air-gap export receipt signed (approved, receipt ${receipt.id}).`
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
        setError(e instanceof Error ? e.message : 'Unable to record decision.');
      }
    } finally {
      setBusy(false);
    }
  }

  const revertPass = parsed ? parsed.simScorecard.revertRate < 0.02 : false;
  const verdictPositive =
    parsed !== null &&
    ['VIABLE_ALPHA', 'PASS', 'PASSED'].includes(parsed.simScorecard.bribeHaircutVerdict.toUpperCase());
  const quantileLabel = parsed ? formatQuantileLabel(parsed.simScorecard.bribeHaircutQuantile) : 'P75';
  const availableOutcomes = offeredOutcomes(card, outcomes.length ? outcomes : ['APPROVED', 'REJECTED']);

  return (
    <li
      className="py-4"
      data-testid="domain-i-alpha-review-card"
      data-plugin-id={DOMAIN_I_ALPHA_REVIEW_PLUGIN_ID}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>
          {KIND_LABELS[card.kind] ?? card.kind} · {card.source}
        </span>
        {parsed?.archetype && (
          <span
            data-testid="domain-i-archetype-badge"
            className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px]"
          >
            {parsed.archetype}
          </span>
        )}
        {parsed?.chainId !== undefined && (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case">
            Chain {parsed.chainId}
          </span>
        )}
        <span className="rounded border border-border px-1.5 py-0.5 text-[11px]">
          Keyless · Air-Gap Export
        </span>
      </div>

      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 whitespace-pre-wrap text-sm">{card.summary}</p>}
      {about}

      {parsed && (
        <div className="mt-3 max-w-2xl space-y-3">
          <section
            aria-label="Simulation scorecard"
            data-testid="domain-i-sim-scorecard"
            className="rounded border border-border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                sim_scorecard.json
              </h3>
              <span
                data-testid="domain-i-bribe-verdict"
                className={`rounded border px-2 py-0.5 text-xs font-semibold ${
                  verdictPositive
                    ? 'border-primary text-foreground'
                    : 'border-destructive text-destructive'
                }`}
              >
                {quantileLabel} Bribe Haircut: {parsed.simScorecard.bribeHaircutVerdict}
              </span>
            </div>

            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Revert rate</dt>
                <dd
                  data-testid="domain-i-revert-rate"
                  className={`mt-0.5 font-mono text-sm font-semibold ${
                    revertPass ? 'text-foreground' : 'text-destructive'
                  }`}
                >
                  {formatPercent(parsed.simScorecard.revertRate, 2)}
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Exact backrun EV</dt>
                <dd data-testid="domain-i-ev-exact" className="mt-0.5 font-mono text-sm font-semibold">
                  {formatEv(parsed.simScorecard.slipModes.exactBackrun, parsed.simScorecard.numeraire)}
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">+1 tx slip EV</dt>
                <dd data-testid="domain-i-ev-plus1tx" className="mt-0.5 font-mono text-sm font-semibold">
                  {formatEv(parsed.simScorecard.slipModes.plus1Tx, parsed.simScorecard.numeraire)}
                </dd>
              </div>
              <div className="rounded bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">+1 block slip EV</dt>
                <dd data-testid="domain-i-ev-plus1block" className="mt-0.5 font-mono text-sm font-semibold">
                  {formatEv(parsed.simScorecard.slipModes.plus1Block, parsed.simScorecard.numeraire)}
                </dd>
              </div>
            </dl>

            <p className="mt-2 text-xs text-muted-foreground">
              Headline Net EV: <strong>{formatEv(parsed.simScorecard.netEv, parsed.simScorecard.numeraire)}</strong>
              {parsed.simScorecard.lookbackBlocks !== undefined && (
                <> · Lookback {parsed.simScorecard.lookbackBlocks.toLocaleString()} blocks</>
              )}
              {parsed.simScorecard.opportunitiesSimulated !== undefined && (
                <> · {parsed.simScorecard.opportunitiesSimulated.toLocaleString()} replays</>
              )}
            </p>
          </section>

          <section
            aria-label="Fork-delta summary"
            data-testid="domain-i-fork-delta"
            className="rounded border border-border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                fork-delta Summary
              </h3>
              <span data-testid="domain-i-fork-ratio" className="font-mono text-xs font-semibold">
                Novelty ratio: {formatPercent(parsed.forkDelta.forkDeltaRatio, 1)}
              </span>
            </div>
            <p className="mt-1.5 text-sm">
              Fork base: <code data-testid="domain-i-fork-base">{parsed.forkDelta.forkBase}</code>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Modified functions:</span>
              {parsed.forkDelta.modifiedFunctions.length > 0 ? (
                parsed.forkDelta.modifiedFunctions.map((fn) => (
                  <code
                    key={fn}
                    data-testid={`domain-i-modified-fn-${fn}`}
                    className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                  >
                    {fn}
                  </code>
                ))
              ) : (
                <span className="text-xs text-muted-foreground">None (0% clone)</span>
              )}
            </div>
          </section>

          <section
            aria-label="Verification digests and receipts"
            data-testid="domain-i-digests"
            className="rounded border border-border p-3 text-xs"
          >
            <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
              Pinned Digests &amp; Formal Receipts
            </h3>
            <dl className="mt-1.5 space-y-1">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">mev.alpha_spec-v1.json:</dt>
                <dd>
                  <code data-testid="domain-i-alpha-spec-digest" title={parsed.alphaSpecSha256} className="break-all">
                    {formatShortDigest(parsed.alphaSpecSha256)}
                  </code>
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">chora.witness-v1:</dt>
                <dd>
                  <code data-testid="domain-i-chora-witness-ref" title={parsed.choraWitnessRef} className="break-all">
                    {formatShortDigest(parsed.choraWitnessRef)}
                  </code>
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">logos safety receipt:</dt>
                <dd>
                  <code data-testid="domain-i-logos-safety-receipt" title={parsed.logosSafetyReceipt} className="break-all">
                    {formatShortDigest(parsed.logosSafetyReceipt)}
                  </code>
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">artifact_sha256:</dt>
                <dd>
                  <code data-testid="domain-i-artifact-sha256" title={card.artifactSha256} className="break-all">
                    {card.artifactSha256}
                  </code>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}

      <p className="mt-2 text-sm text-muted-foreground">
        Version {card.revision} · <time dateTime={card.updatedAt}>{new Date(card.updatedAt).toLocaleString()}</time>
        {' · '}Ed25519 <code>modulo.approval.decision.v1</code> air-gap export receipt
      </p>

      <details className="mt-2 max-w-xl">
        <summary className="cursor-pointer text-sm">Details</summary>
        {card.artifactRef && <p className="mt-1 break-all text-sm">{card.artifactRef}</p>}
        <p className="mt-1 text-sm">
          SHA-256 <code className="break-all text-xs">{card.artifactSha256}</code>
        </p>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">
          {JSON.stringify(card.payload, null, 2)}
        </pre>
      </details>

      {error && (
        <p role="alert" className="my-2">
          {error}
        </p>
      )}
      <label htmlFor={rationaleId} className="mt-2 block text-sm">
        Review note (optional — defaults to pinned air-gap export statement)
      </label>
      <textarea
        id={rationaleId}
        className={`${field} min-h-14 w-full max-w-xl`}
        value={rationale}
        maxLength={2000}
        disabled={busy}
        placeholder="Optional reviewer note bound into the Ed25519 air-gap export receipt"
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
