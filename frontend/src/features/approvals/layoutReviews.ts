import { PNG, reviewStore, type StoredRecord } from './reviewStore';

/**
 * Baseline/proposal pairs of a building layout, checked by Chora and sent by
 * tools/modulo_mcp/send_layout_review.py. They are records in the owner's layout-reviews
 * namespace. A decision is kept on the record; nothing in Chora or Modulo changes because of it.
 */
export const LAYOUT_REVIEW_NAMESPACE = 'layout-reviews';
export const VIEWS = ['plan', 'isometric', 'heatmap'] as const;

export interface ReviewSide { approved: boolean; scene_sha256: string; receipt_sha256: string; renders: Record<string, string> }
export interface ReviewMetric { name: string; unit: string; limit: number | null; before: number | null; after: number | null; status: [string, string] }
export interface ReviewCitation {
  check: string; value: string; unit: string; quote: string; document_id: string; doc_sha256: string;
  char_start: number; char_end: number; jurisdiction: string; edition: string;
}
export interface LayoutReview {
  title: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
  card: { schema: 'chora.review-card-v1'; baseline: ReviewSide; proposal: ReviewSide; metrics: ReviewMetric[]; citations: ReviewCitation[]; scope: string };
  /** Data URLs by the paths that the card uses. Removed with the decision; the digests stay in the card. */
  pictures?: Record<string, string>;
  reason?: string;
  decidedAt?: string;
}
export type StoredReview = StoredRecord<LayoutReview>;

const side = (value: unknown): boolean => {
  const it = value as ReviewSide | null;
  return typeof it?.approved === 'boolean' && typeof it.scene_sha256 === 'string' && typeof it.renders === 'object' && it.renders !== null;
};
/** A record that another program wrote into the namespace must not break the inbox. */
export function isPendingReview(record: StoredReview): boolean {
  const value = record.value as LayoutReview | null;
  return !record.deleted && value?.status === 'pending' && value.card?.schema === 'chora.review-card-v1'
    && side(value.card.baseline) && side(value.card.proposal) && Array.isArray(value.card.metrics) && Array.isArray(value.card.citations);
}

export const layoutReviews = reviewStore<LayoutReview>(LAYOUT_REVIEW_NAMESPACE, isPendingReview, ['pictures']);

/** The picture of a view, if it is an embedded PNG; never an address that the browser would fetch. */
export function picture(review: LayoutReview, which: 'baseline' | 'proposal', view: string): string | undefined {
  const source = review.pictures?.[review.card[which].renders[view] ?? ''];
  return typeof source === 'string' && PNG.test(source) ? source : undefined;
}

const UNITS: Record<string, [number, string]> = { '0.1mm': [10000, 'm'], ms: [1000, 's'], ppm: [10000, '%'], count: [1, ''] };
/** Not rounded: a value just below its limit must not look equal to it. */
export function measure(value: number | null, unit: string): string {
  if (value === null) return 'none';
  const [scale, name] = UNITS[unit] ?? [1, unit];
  return `${value / scale} ${name}`.trim();
}
