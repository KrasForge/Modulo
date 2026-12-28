import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CareerTakeoverCard } from '../CareerTakeoverCard';
import type { InboxCard } from '../inboxCards';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));

const card: InboxCard = {
  id: 'c', source: 'praxis', externalId: 'takeover:run-1', kind: 'career_takeover', title: 'The browser needs you', summary: '', artifactRef: '',
  artifactSha256: 'a'.repeat(64), revision: 1, state: 'OPEN', createdAt: '2026-12-28T10:00:00Z', updatedAt: '2026-12-28T10:00:00Z', payload: { runId: 'run-1', actions: [] },
};
const inputs = () => request.mock.calls.filter(([path]) => path === '/api/career/takeovers/run-1/input').map(([, init]) => JSON.parse(init.body as string) as Record<string, unknown>);
const show = () => { const decided = vi.fn(); render(<ul><CareerTakeoverCard card={card} onDecided={decided} /></ul>); return decided; };

beforeEach(() => {
  request.mockReset().mockImplementation(() => Promise.resolve(new Response('jpg')));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

it('passes clicks and keys on in their order, and says when the person is done', async () => {
  const decided = show();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Open the browser' }));
  const page = await screen.findByAltText('The page in the browser');
  page.getBoundingClientRect = () => ({ left: 10, top: 20, width: 640, height: 450 }) as DOMRect;
  fireEvent.click(page, { clientX: 110, clientY: 70 });
  fireEvent.keyDown(page, { key: 'a' });
  fireEvent.keyDown(page, { key: 'F5' });
  fireEvent.keyDown(page, { key: 'v', ctrlKey: true });
  fireEvent.keyDown(page, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: 'Done, continue' }));
  await waitFor(() => expect(decided).toHaveBeenCalled());
  expect(inputs()).toEqual([{ kind: 'click', x: 200, y: 100 }, { kind: 'key', key: 'a' }, { kind: 'key', key: 'Enter' }, { kind: 'done' }]);
});

it('ends with the browser', async () => {
  request.mockImplementation(() => Promise.resolve(new Response('{}', { status: 410 })));
  const decided = show();
  fireEvent.click(screen.getByRole('button', { name: 'Open the browser' }));
  await waitFor(() => expect(decided).toHaveBeenCalledWith(expect.stringContaining('no longer waits')));
});
