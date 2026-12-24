import { lazy, Suspense, useMemo, useState } from 'react';
import { DecisionForm } from './DecisionForm';
import { localReviews } from './localReviews';
import { frameOf, still, type StoredCard } from './simulationCards';

// The engine and the pictures are loaded only when somebody asks for them.
const RunPlayer = lazy(() => import('../chora/RunPlayer').then(m => ({ default: m.RunPlayer })));
const ChoraCanvas = lazy(() => import('../chora/ChoraCanvas').then(m => ({ default: m.ChoraCanvas })));
const KINDS: Record<string, string> = { model: 'Model', workers: 'Worker pool', market: 'Lending market', board: 'Circuit board' };
const field = 'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

/** A simulation that failed: why, a still picture, and the run itself, which this browser repeats and rewinds. */
export function SimulationCardItem({ review, onDecided }: { review: StoredCard; onDecided: (text: string) => void }) {
  const [live, setLive] = useState(false);
  const { card, title, createdAt } = review.value;
  const source = still(review.value);
  const picture = source && <img src={source} alt={`${card.name}, still picture`} className="h-auto w-full max-w-3xl rounded border border-border" />;
  const frame = useMemo(() => frameOf(review.value), [review.value]);
  const { run } = card;
  return <li className="py-4">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Simulation: {KINDS[card.kind] ?? card.kind}</p>
    <p className="font-medium">{title}</p>
    <p className="text-sm text-muted-foreground"><time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time> · {card.approved ? 'approved' : 'not approved'}</p>
    <dl className="my-3 text-sm">
      {card.summary.map(line => <div key={line.label} className="flex flex-wrap gap-x-2 py-0.5"><dt className="font-medium">{line.label}</dt><dd className="min-w-0 break-words">{line.value}</dd></div>)}
    </dl>
    {live ? <Suspense fallback={<p role="status" className="text-sm">Loading the engine…</p>}>
      {run ? <RunPlayer label={card.name} model={run.model} seed={run.seed} parameters={run.parameters} until={run.tick} expected={run.state_sha256} fallback={picture} />
        : frame && <ChoraCanvas label={card.name} source={{ kind: 'frame', buffer: frame }} fallback={picture} />}
    </Suspense> : picture || <p className="text-sm text-muted-foreground">There is no still picture.</p>}
    {(run || frame) && <button className={`${field} mt-2`} aria-pressed={live} onClick={() => setLive(on => !on)}>{live ? 'Show the still picture' : run ? 'Repeat and rewind the run' : 'Explore the field'}</button>}
    <p className="mt-3 text-sm text-muted-foreground">{card.scope}</p>
    <DecisionForm id={review.key} accept="Accept the risk" reject="Reject the change" decide={async (accepted, reason) => {
      const { receipt } = await localReviews.resolve('simulation_card', review.key, review.artifactSha256, accepted, reason);
      onDecided(`${accepted ? 'Accepted' : 'Rejected'}: ${title}${receipt ? ' (signed)' : ''}`);
    }} />
  </li>;
}
