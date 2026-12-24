import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NoteSummary } from '../NoteSummary';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: vi.fn() }));
const reply = (value: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(value), { status }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

test('the note is sent on the click only, and the summary is shown', async () => {
  vi.mocked(authenticatedRequest).mockImplementation((_, options) => options?.method === 'POST'
    ? reply({ configured: true, state: 'ready', current: true, summary: 'They move on Friday.', key_points: ['Friday'] }) : reply({ configured: true, state: 'none' }));
  render(<NoteSummary noteId={1} />);
  await waitFor(() => expect(authenticatedRequest).toHaveBeenCalledTimes(1));
  expect(vi.mocked(authenticatedRequest).mock.calls[0][1]?.method).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: /Send note to Techne/ }));
  expect(await screen.findByText('They move on Friday.')).toBeVisible();
  expect(JSON.parse(vi.mocked(authenticatedRequest).mock.calls[1][1]!.body as string)).toEqual({ consent: true });
  expect(screen.queryByRole('button', { name: /Send/ })).not.toBeInTheDocument();
});
test('says what is wrong when Techne or Praxis is away', async () => {
  vi.mocked(authenticatedRequest).mockImplementation((_, options) => options?.method === 'POST' ? reply({ code: 'techne_unavailable' }, 503) : reply({ configured: true, state: 'none' }));
  render(<NoteSummary noteId={1} />);
  fireEvent.click(await screen.findByRole('button', { name: /Send note/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Techne does not answer');
  cleanup();
  vi.mocked(authenticatedRequest).mockImplementation(() => reply({ configured: false, state: 'none' }));
  render(<NoteSummary noteId={1} />);
  expect(await screen.findByText(/not set up on this server/)).toBeVisible();
});
