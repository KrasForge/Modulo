import { beforeEach, expect, test, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
import { layoutReviews, measure, type StoredReview } from '../layoutReviews';

const side = { approved: true, scene_sha256: 'a', receipt_sha256: 'b', renders: {} };
const review = {
  key: 'review-1', version: 3, schemaId: 'chora.layout-review', schemaVersion: 1,
  value: { title: 'Lobby', status: 'pending', createdAt: '2026-12-20T10:00:00Z', pictures: { p: 'data:' }, card: { schema: 'chora.review-card-v1', baseline: side, proposal: side, metrics: [], citations: [], scope: '' } },
} as StoredReview;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => { request.mockReset(); });

test('reads every page and leaves out decided, deleted and foreign records', async () => {
  request.mockResolvedValueOnce(reply({ records: [review, { ...review, value: { ...review.value, status: 'accepted' } }, { ...review, value: null }], nextCursor: 'next' }))
    .mockResolvedValueOnce(reply({ records: [{ ...review, deleted: true }, { ...review, value: { status: 'pending' } }, { ...review, key: 'review-2' }] }));
  expect((await layoutReviews.pending()).map(found => found.key)).toEqual(['review-1', 'review-2']);
  expect(request.mock.calls[1][0]).toContain('cursor=next');
});

test('a decision is bound to the version that was shown and drops the pictures', async () => {
  request.mockResolvedValueOnce(reply(review));
  await layoutReviews.decide(review, false, 'Too narrow');
  const body = JSON.parse(request.mock.calls[0][1].body);
  expect(body).toMatchObject({ expectedVersion: 3, schemaId: 'chora.layout-review', value: { status: 'rejected', reason: 'Too narrow', card: review.value.card } });
  expect(body.value).not.toHaveProperty('pictures');
  request.mockResolvedValueOnce(reply({}, 409));
  await expect(layoutReviews.decide(review, true, 'x')).rejects.toThrow('decided elsewhere');
});

test('measurements are shown in metres, seconds and per cent, without rounding', () => {
  expect([measure(9150, '0.1mm'), measure(9146, '0.1mm'), measure(13050, 'ms'), measure(995000, 'ppm'), measure(2, 'count'), measure(null, 'ms')]).toEqual(['0.915 m', '0.9146 m', '13.05 s', '99.5 %', '2', 'none']);
});
