import { beforeEach, expect, test, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
import { localReviews } from '../localReviews';
import { measure } from '../layoutReviews';

const side = { approved: true, scene_sha256: 'a', receipt_sha256: 'b', renders: {} };
const value = { title: 'Lobby', status: 'pending', createdAt: '2026-12-20T10:00:00Z', card: { schema: 'chora.review-card-v1', baseline: side, proposal: side, metrics: [], citations: [], scope: '' } };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => { request.mockReset(); });

test('sorts what waits by kind and leaves out what cannot be shown', async () => {
  request.mockResolvedValueOnce(reply({ reviews: [
    { kind: 'agent_proposal', id: 'p-1', artifactSha256: 'd', value: { id: 'p-1', summary: 'Add' } },
    { kind: 'layout_review', id: 'r-1', artifactSha256: 'e', value },
    { kind: 'layout_review', id: 'r-2', artifactSha256: 'e', value: { status: 'pending', card: { schema: 'chora.review-card-v1' } } },
  ] }));
  const found = await localReviews.open();
  expect(found.proposals).toEqual([{ id: 'p-1', summary: 'Add', artifactSha256: 'd' }]);
  expect(found.layouts.map((one) => one.key)).toEqual(['r-1']);
});

test('a decision names the digest that was shown', async () => {
  request.mockResolvedValueOnce(reply({ value: {}, receipt: null }));
  await localReviews.resolve('layout_review', 'r 1', 'e', false, 'Too narrow');
  expect(request.mock.calls[0][0]).toBe('/api/inbox/reviews/layout_review/r%201/resolution');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ outcome: 'REJECTED', artifactSha256: 'e', rationale: 'Too narrow' });
  request.mockResolvedValueOnce(reply({ code: 'ArtifactDrift' }, 409));
  await expect(localReviews.resolve('layout_review', 'r-1', 'e', true, 'x')).rejects.toThrow('nothing was decided');
});

test('measurements are shown in metres, seconds and per cent, without rounding', () => {
  expect([measure(9150, '0.1mm'), measure(9146, '0.1mm'), measure(13050, 'ms'), measure(995000, 'ppm'), measure(2, 'count'), measure(null, 'ms')]).toEqual(['0.915 m', '0.9146 m', '13.05 s', '99.5 %', '2', 'none']);
});
