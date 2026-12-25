import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ShieldAlert, Sliders } from 'lucide-react';
import { Badge, Button, cn } from '@/ui';
import { KIND_LABELS, type CardOutcome, type InboxCard } from '../approvals/inboxCards';
import {
  AGENT_ANOMALY_PLUGIN_ID,
  detectAnomalyBreaches,
  parseAgentAnomalyPayload,
} from './traceInspector';

export interface TuneProfileTrigger {
  processId: string;
  traceId: string;
  profile: string;
  recommendedProfile?: string;
  recommendedMaxTurns?: number;
  recommendedCostCapUsd?: number;
  rationale: string;
  cardId: string;
  artifactSha256: string;
}

export interface AgentAnomalyCardProps {
  card: InboxCard;
  /** 1-click navigation into `platform.trace_inspector` for this run's trace. */
  onInspectTrace: (traceId: string, processId: string, card: InboxCard) => void;
  /**
   * 1-click signed decision / outbox trigger to tune the `Techne` profile or `Praxis` limits.
   * Never mutates sibling engines directly (`ADR-0013` card archetype contract).
   */
  onTuneProfile: (trigger: TuneProfileTrigger, card: InboxCard) => void | Promise<void>;
  /** Optional Inbox approval ledger resolution callback (`APPROVED` / `REJECTED` / `WAIVED`). */
  onResolveCard?: (card: InboxCard, outcome: CardOutcome, rationale: string) => void | Promise<void>;
  className?: string;
}

/**
 * `inbox.agent_anomaly` (`ADR-0014` / `MODULO-224`) actionable Inbox card.
 *
 * Renders breached trajectory thresholds (`cost_usd > 2x median`, `duplicate_failing_calls >= 2`,
 * `scrubber_redactions > 0`, unrecovered `tool_error`) with 1-click "Inspect Trace" and
 * "Tune Profile / Limits" actions routed strictly through signed Inbox decisions & Praxis outbox.
 */
export function AgentAnomalyCard({
  card,
  onInspectTrace,
  onTuneProfile,
  onResolveCard,
  className,
}: AgentAnomalyCardProps) {
  const payload = useMemo(() => parseAgentAnomalyPayload(card.payload), [card.payload]);
  const breaches = useMemo(() => detectAnomalyBreaches(payload), [payload]);
  const [rationale, setRationale] = useState(
    `Tune ${payload.profile} limits after anomaly on ${payload.process_id}`,
  );
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const handleTune = async () => {
    if (busy) return;
    setBusy(true);
    setStatusMessage('');
    try {
      const reason =
        rationale.trim() || `Tune ${payload.profile} limits after anomaly on ${payload.process_id}`;
      const trigger: TuneProfileTrigger = {
        processId: payload.process_id,
        traceId: payload.trace_id,
        profile: payload.profile,
        ...(payload.recommended_profile ? { recommendedProfile: payload.recommended_profile } : {}),
        ...(payload.recommended_max_turns !== undefined
          ? { recommendedMaxTurns: payload.recommended_max_turns }
          : {}),
        ...(payload.recommended_cost_cap_usd !== undefined
          ? { recommendedCostCapUsd: payload.recommended_cost_cap_usd }
          : {}),
        rationale: reason,
        cardId: card.id,
        artifactSha256: card.artifactSha256,
      };
      await onTuneProfile(trigger, card);
      await onResolveCard?.(card, 'APPROVED', reason);
      setStatusMessage('Signed decision queued Praxis outbox trigger to tune profile/limits.');
    } finally {
      setBusy(false);
    }
  };

  const handleWaive = async () => {
    if (busy || !onResolveCard) return;
    setBusy(true);
    setStatusMessage('');
    try {
      const reason = rationale.trim() || `Waived agent anomaly on ${payload.process_id}`;
      await onResolveCard(card, 'WAIVED', reason);
      setStatusMessage('Anomaly card waived via signed Inbox decision.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      aria-label={`Agent anomaly: ${card.title}`}
      data-testid="agent-anomaly-card"
      data-plugin-id={AGENT_ANOMALY_PLUGIN_ID}
      className={cn(
        'space-y-3 rounded-md border border-border bg-surface/50 p-3 text-xs',
        className,
      )}
    >
      <header className="flex flex-wrap items-center gap-2">
        <Badge variant="destructive" className="gap-1 text-xxs">
          <AlertTriangle className="size-3" aria-hidden="true" />
          {KIND_LABELS[card.kind] ?? 'Agent anomaly'}
        </Badge>
        <span className="text-xxs font-medium uppercase tracking-wide text-muted-foreground">
          {card.source}
        </span>
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xxs text-muted-foreground">
          {payload.process_id}
        </code>
        <Badge variant="outline" className="text-xxs font-normal">
          profile: {payload.profile}
        </Badge>
      </header>

      <div>
        <h3 className="text-sm font-semibold text-foreground">{card.title}</h3>
        {card.summary && <p className="mt-0.5 text-muted-foreground">{card.summary}</p>}
      </div>

      {/* Breached Thresholds */}
      {breaches.length > 0 && (
        <ul data-testid="anomaly-breach-list" className="space-y-1.5">
          {breaches.map((breach) => (
            <li
              key={breach.kind}
              role={breach.kind === 'scrubber_redactions' ? 'alert' : undefined}
              data-testid={`anomaly-breach-${breach.kind}`}
              className={cn(
                'flex items-start gap-2 rounded border px-2.5 py-1.5',
                breach.severity === 'critical'
                  ? 'border-destructive/60 bg-destructive/10 text-destructive'
                  : 'border-warning/50 bg-warning/10 text-foreground',
              )}
            >
              {breach.kind === 'scrubber_redactions' ? (
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              )}
              <div>
                <div className="font-semibold">{breach.title}</div>
                <div className="text-xxs opacity-90">{breach.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Recommended Profile / Limit Tuning Preview */}
      {(payload.recommended_profile ||
        payload.recommended_max_turns !== undefined ||
        payload.recommended_cost_cap_usd !== undefined) && (
        <div className="rounded border border-border bg-background/60 px-2.5 py-1.5 text-xxs text-muted-foreground">
          <span className="font-semibold text-foreground">Proposed Praxis/Techne limits: </span>
          {payload.recommended_profile && <span>profile={payload.recommended_profile} </span>}
          {payload.recommended_max_turns !== undefined && (
            <span>max_turns={payload.recommended_max_turns} </span>
          )}
          {payload.recommended_cost_cap_usd !== undefined && (
            <span>cost_cap=${payload.recommended_cost_cap_usd.toFixed(2)}</span>
          )}
        </div>
      )}

      {/* Rationale for Signed Decision */}
      <div className="space-y-1">
        <label
          htmlFor={`anomaly-rationale-${card.id}`}
          className="block text-xxs text-muted-foreground"
        >
          Signed decision rationale (bound to SHA-256 {card.artifactSha256.slice(0, 12)}…)
        </label>
        <input
          id={`anomaly-rationale-${card.id}`}
          type="text"
          value={rationale}
          disabled={busy}
          onChange={(e) => setRationale(e.target.value)}
          className="w-full rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
        />
      </div>

      {/* 1-Click Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="inspect-trace-btn"
          onClick={() => onInspectTrace(payload.trace_id, payload.process_id, card)}
        >
          <Activity className="mr-1.5 size-3.5" aria-hidden="true" />
          Inspect Trace
        </Button>

        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={busy}
          data-testid="tune-profile-btn"
          onClick={() => void handleTune()}
        >
          <Sliders className="mr-1.5 size-3.5" aria-hidden="true" />
          Tune Profile / Limits
        </Button>

        {onResolveCard && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            data-testid="waive-anomaly-btn"
            onClick={() => void handleWaive()}
          >
            Waive
          </Button>
        )}
      </div>

      {statusMessage && (
        <p role="status" data-testid="anomaly-status" className="text-xxs text-muted-foreground">
          {statusMessage}
        </p>
      )}

      <footer className="border-t border-border pt-1.5 text-xxs text-muted-foreground">
        Signed Ed25519 decision · enqueues Praxis outbox trigger (zero direct engine mutation).
      </footer>
    </article>
  );
}
