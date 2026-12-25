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
  BASANOS_FINDING_TRIAGE_PLUGIN_ID,
  formatTlpBadge,
  isTlpDisclosureBlocked,
  parseBasanosFindingPayload,
  parseBasanosLeadsPayload,
  type BasanosLeadDecision,
} from './basanosTriage';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

const FINDING_LABELS: Record<CardOutcome, string> = {
  APPROVED: 'Approve',
  REJECTED: 'Reject',
  MERGED: 'Merge',
  WAIVED: 'Waive',
};

const LEADS_LABELS: Record<CardOutcome, string> = {
  APPROVED: 'Prioritize & Resume p5/p6',
  WAIVED: 'Defer Checkpoint',
  REJECTED: 'Reject Leads',
  MERGED: 'Merge Leads',
};

interface Props {
  card: InboxCard;
  outcomes: CardOutcome[];
  about?: ReactNode;
  onDecided: (text: string, conflict?: boolean) => void;
}

/**
 * `inbox.basanos_finding_triage` (`ADR-0015`: `BASANOS-235`, `BASANOS-249`, `BASANOS-250`) card.
 *
 * Supports both:
 * - `p4` `--leads-only` clustered `exploit-candidates.json` prioritization checkpoints (allowing
 *   reviewers to prioritize or defer clusters before `p5`/`p6` compute burn).
 * - `p7` multi-substrate security finding triage cards with Ed25519 `artifact_sha256` binding and
 *   TLP disclosure visibility.
 */
export function BasanosFindingTriageCard({ card, outcomes, about, onDecided }: Props) {
  const leadsPayload = useMemo(() => parseBasanosLeadsPayload(card), [card]);
  const findingPayload = useMemo(() => parseBasanosFindingPayload(card), [card]);
  const isLeadsOnly = leadsPayload !== null;

  const [clusterDecisions, setClusterDecisions] = useState<Record<string, BasanosLeadDecision>>(() => {
    const initial: Record<string, BasanosLeadDecision> = {};
    if (leadsPayload) {
      for (const cluster of leadsPayload.clusters) {
        initial[cluster.id] = cluster.defaultAction;
      }
    }
    return initial;
  });
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rationaleId = `basanos-card-${card.id}`;

  const prioritizedLeadIds = useMemo(
    () =>
      leadsPayload
        ? leadsPayload.clusters
            .filter((c) => (clusterDecisions[c.id] ?? c.defaultAction) === 'prioritize')
            .map((c) => c.id)
        : [],
    [leadsPayload, clusterDecisions],
  );
  const deferredLeadIds = useMemo(
    () =>
      leadsPayload
        ? leadsPayload.clusters
            .filter((c) => (clusterDecisions[c.id] ?? c.defaultAction) === 'defer')
            .map((c) => c.id)
        : [],
    [leadsPayload, clusterDecisions],
  );

  const tlp = leadsPayload?.tlp ?? findingPayload.tlp;
  const blockedFromGreenFeed = tlp ? isTlpDisclosureBlocked(tlp, 'green') : false;

  async function decide(outcome: CardOutcome) {
    if (busy || !rationale.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { delivery } = await inboxCards.resolve(
        card,
        outcome,
        rationale.trim(),
        isLeadsOnly ? { prioritizedLeadIds, deferredLeadIds } : undefined,
      );
      const signed = `${card.title}: decision signed (${outcome.toLowerCase()}).`;
      if (delivery?.state === 'REFUSED') {
        onDecided(`${signed} ${card.source} refused it, so the card is open again: ${delivery.error}`, true);
      } else if (delivery?.state === 'PENDING') {
        onDecided(`${signed} ${card.source} could not be reached yet; Modulo keeps trying.`);
      } else {
        onDecided(signed);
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

  const labels = isLeadsOnly ? LEADS_LABELS : FINDING_LABELS;

  return (
    <li
      className="py-4"
      data-testid={isLeadsOnly ? 'basanos-leads-triage-card' : 'basanos-finding-triage-card'}
      data-plugin-id={BASANOS_FINDING_TRIAGE_PLUGIN_ID}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>
          {isLeadsOnly ? 'p4 --leads-only · Exploit Candidates' : (KIND_LABELS[card.kind] ?? card.kind)} · {card.source}
        </span>
        {tlp && (
          <span
            data-testid="basanos-tlp-badge"
            className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
              tlp === 'red'
                ? 'border-destructive text-destructive'
                : 'border-border text-foreground'
            }`}
          >
            {formatTlpBadge(tlp)}
          </span>
        )}
        {isLeadsOnly &&
          leadsPayload.substrates.map((substrate) => (
            <span key={substrate} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case">
              {substrate}
            </span>
          ))}
        {!isLeadsOnly && findingPayload.substrate && (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case">
            {findingPayload.substrate}
          </span>
        )}
        {!isLeadsOnly && findingPayload.severity && (
          <span className="rounded border border-border px-1.5 py-0.5 text-[11px]">
            {findingPayload.severity}
          </span>
        )}
        {!isLeadsOnly && findingPayload.cvss4 && (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case">
            CVSS 4.0 {findingPayload.cvss4}
          </span>
        )}
      </div>

      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 whitespace-pre-wrap text-sm">{card.summary}</p>}
      {about}

      {tlp === 'red' && (
        <p role="note" data-testid="basanos-tlp-red-warning" className="mt-2 max-w-xl rounded border border-destructive/50 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          TLP:RED custody ceiling active — blocked from TLP:GREEN, TLP:CLEAR, and all outbound feed exports.
        </p>
      )}
      {tlp && tlp !== 'red' && blockedFromGreenFeed && (
        <p className="mt-1 text-xs text-muted-foreground">
          {formatTlpBadge(tlp)} exceeds TLP:GREEN feed ceiling (restricted to authorized disclosure recipients).
        </p>
      )}

      {isLeadsOnly && leadsPayload && (
        <section aria-label="Clustered exploit candidates" className="mt-3 max-w-2xl space-y-2 rounded border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold">
              {prioritizedLeadIds.length} prioritized for p5/p6 · {deferredLeadIds.length} deferred
            </span>
            {leadsPayload.estimatedCompute && (
              <span className="text-muted-foreground">
                Est. compute burn:
                {leadsPayload.estimatedCompute.p5Minutes !== undefined && ` p5 ~${leadsPayload.estimatedCompute.p5Minutes}m`}
                {leadsPayload.estimatedCompute.p6Minutes !== undefined && ` p6 ~${leadsPayload.estimatedCompute.p6Minutes}m`}
              </span>
            )}
          </div>

          <ul className="space-y-2">
            {leadsPayload.clusters.map((cluster) => {
              const choice = clusterDecisions[cluster.id] ?? cluster.defaultAction;
              return (
                <li
                  key={cluster.id}
                  data-testid={`basanos-lead-cluster-${cluster.id}`}
                  className="rounded border border-border bg-background/60 p-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="text-xs font-semibold">{cluster.id}</code>
                        <span className="font-medium">{cluster.title}</span>
                        {cluster.substrate && (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{cluster.substrate}</span>
                        )}
                        {cluster.severityHint && (
                          <span className="rounded border border-border px-1.5 py-0.5 text-xs uppercase">
                            {cluster.severityHint}
                          </span>
                        )}
                        {cluster.laneConvergence !== undefined && (
                          <span className="text-xs text-muted-foreground">
                            {cluster.laneConvergence} independent {cluster.laneConvergence === 1 ? 'lane' : 'lanes'}
                          </span>
                        )}
                      </div>
                      {cluster.candidates.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {cluster.candidates.map((cand) => (
                            <li key={cand.id}>
                              <code>{cand.id}</code>
                              {cand.file && (
                                <>
                                  {' · '}
                                  <code>
                                    {cand.file}
                                    {cand.line !== undefined ? `:${cand.line}` : ''}
                                  </code>
                                </>
                              )}
                              {cand.symbol && (
                                <>
                                  {' · '}
                                  <code>{cand.symbol}</code>
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-1.5" role="group" aria-label={`Decision for ${cluster.id}`}>
                      <button
                        type="button"
                        aria-pressed={choice === 'prioritize'}
                        disabled={busy}
                        onClick={() => setClusterDecisions((prev) => ({ ...prev, [cluster.id]: 'prioritize' }))}
                        className={`rounded border px-2 py-1 text-xs font-medium ${
                          choice === 'prioritize'
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        Prioritize
                      </button>
                      <button
                        type="button"
                        aria-pressed={choice === 'defer'}
                        disabled={busy}
                        onClick={() => setClusterDecisions((prev) => ({ ...prev, [cluster.id]: 'defer' }))}
                        className={`rounded border px-2 py-1 text-xs font-medium ${
                          choice === 'defer'
                            ? 'border-foreground bg-muted text-foreground'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        Defer
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!isLeadsOnly && findingPayload.openPoints.length > 0 && (
        <ul className="mt-2 max-w-xl list-disc pl-5 text-sm text-muted-foreground">
          {findingPayload.openPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      )}

      <p className="mt-2 text-sm text-muted-foreground">
        Version {card.revision} · <time dateTime={card.updatedAt}>{new Date(card.updatedAt).toLocaleString()}</time>
        {' · '}Ed25519 <code>modulo.approval.decision.v1</code>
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
        Reason (required, part of the signed decision)
      </label>
      <textarea
        id={rationaleId}
        className={`${field} min-h-16 w-full max-w-xl`}
        value={rationale}
        maxLength={2000}
        disabled={busy}
        onChange={(e) => setRationale(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        {offeredOutcomes(card, outcomes).map((outcome) => (
          <button
            key={outcome}
            type="button"
            className={field}
            disabled={busy || !rationale.trim()}
            onClick={() => void decide(outcome)}
          >
            {labels[outcome]}
          </button>
        ))}
      </div>
    </li>
  );
}
