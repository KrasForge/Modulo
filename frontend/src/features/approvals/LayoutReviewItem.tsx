import { DecisionForm } from './DecisionForm';
import { localReviews } from './localReviews';
import { measure, picture, VIEWS, type StoredReview } from './layoutReviews';

const SIDES = ['baseline', 'proposal'] as const;
const NAMES = { baseline: 'Baseline', proposal: 'Proposal' };

/** One card for a pair of layouts: both renders, every measurement before and after, and the cited rules. */
export function LayoutReviewItem({ review, onDecided }: { review: StoredReview; onDecided: (text: string) => void }) {
  const { card, title, createdAt } = review.value;
  return <li className="py-4">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Layout review</p>
    <p className="font-medium">{title}</p>
    <p className="text-sm text-muted-foreground"><time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time></p>
    <div className="my-3 grid grid-cols-2 gap-3">
      {SIDES.map(side => <p key={side} className="text-sm"><span className="font-medium">{NAMES[side]}</span>: checks {card[side].approved ? 'passed' : 'not passed'}</p>)}
      {VIEWS.flatMap(view => SIDES.map(side => {
        const source = picture(review.value, side, view);
        return source
          ? <img key={`${view}-${side}`} src={source} alt={`${NAMES[side]}, ${view}`} className="h-auto w-full rounded border border-border" />
          : <p key={`${view}-${side}`} className="text-sm text-muted-foreground">No {view} picture</p>;
      }))}
    </div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr className="border-b border-border">{['Check', 'Limit', 'Baseline', 'Proposal'].map(name => <th key={name} scope="col" className="py-1 pr-3 font-medium">{name}</th>)}</tr></thead>
      <tbody>{card.metrics.map(metric => <tr key={metric.name} className="border-b border-border">
        <th scope="row" className="py-1 pr-3 font-normal">{metric.name.replace(/_/g, ' ')}</th>
        <td className="py-1 pr-3">{measure(metric.limit, metric.unit)}</td>
        <td className="py-1 pr-3">{measure(metric.before, metric.unit)} ({metric.status[0]})</td>
        <td className="py-1 pr-3">{measure(metric.after, metric.unit)} ({metric.status[1]})</td>
      </tr>)}</tbody>
    </table></div>
    {card.citations.length > 0 && <section aria-label="Cited limits" className="mt-3 text-sm">
      <p className="font-medium">Cited limits</p>
      <ul>{card.citations.map(cited => <li key={cited.check} className="mt-1">
        <p>{cited.check.replace(/_/g, ' ')}, {cited.value} {cited.unit}: “{cited.quote}”</p>
        <p className="break-all text-xs text-muted-foreground">{cited.document_id}, {cited.jurisdiction}, {cited.edition}, characters {cited.char_start} to {cited.char_end} of SHA-256 {cited.doc_sha256}</p>
      </li>)}</ul>
    </section>}
    <p className="mt-3 text-sm text-muted-foreground">{card.scope}</p>
    <DecisionForm id={review.key} accept="Accept proposal" reject="Reject proposal" decide={async (accepted, reason) => {
      const { receipt } = await localReviews.resolve('layout_review', review.key, review.artifactSha256, accepted, reason);
      onDecided(`${accepted ? 'Accepted' : 'Rejected'}: ${title}${receipt ? ' (signed)' : ''}`);
    }} />
  </li>;
}
