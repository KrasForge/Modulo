import { useState, type ReactNode } from 'react';
import { inboxCards, InboxCardError, KIND_LABELS, offeredOutcomes, type CardOutcome, type InboxCard } from './inboxCards';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
const LABELS: Record<CardOutcome, string> = { APPROVED: 'Approve', REJECTED: 'Reject', MERGED: 'Merge', WAIVED: 'Waive' };

interface Props {
  card: InboxCard;
  outcomes: CardOutcome[];
  /** More that a reviewer has to know, from the system it came from. */
  about?: ReactNode;
  onDecided: (text: string, conflict?: boolean) => void;
}

/** A card of another system, decided in place. The signed decision names the digest shown here. */
export function InboxCardItem({ card, outcomes, about, onDecided }: Props) {
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rationaleId = `inbox-card-${card.id}`;

  async function decide(outcome: CardOutcome) {
    if (busy || !rationale.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { delivery } = await inboxCards.resolve(card, outcome, rationale.trim());
      const signed = `${card.title}: decision signed (${outcome.toLowerCase()}).`;
      if (delivery?.state === 'REFUSED') onDecided(`${signed} ${card.source} refused it, so the card is open again: ${delivery.error}`, true);
      else if (delivery?.state === 'PENDING') onDecided(`${signed} ${card.source} could not be reached yet; Modulo keeps trying.`);
      else onDecided(signed);
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) onDecided(`${card.title}: ${e.message}`, true);
      else setError(e instanceof Error ? e.message : 'Unable to record decision.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {KIND_LABELS[card.kind] ?? card.kind} · {card.source}
      </p>
      <p className="font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 whitespace-pre-wrap text-sm">{card.summary}</p>}
      {about}
      <p className="mt-1 text-sm text-muted-foreground">
        Version {card.revision} · <time dateTime={card.updatedAt}>{new Date(card.updatedAt).toLocaleString()}</time>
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
      {error && <p role="alert" className="my-2">{error}</p>}
      <label htmlFor={rationaleId} className="mt-2 block text-sm">Reason (required, part of the signed decision)</label>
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
          <button key={outcome} className={field} disabled={busy || !rationale.trim()} onClick={() => void decide(outcome)}>
            {LABELS[outcome]}
          </button>
        ))}
      </div>
    </li>
  );
}
