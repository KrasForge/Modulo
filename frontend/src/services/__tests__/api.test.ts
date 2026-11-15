import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ session: { issuer: 'issuer', subject: 'alice', accessToken: 'token' } as null | { issuer: string; subject: string; accessToken: string } }));
vi.mock('../../features/auth/authService', () => ({ authService: { stateSession: () => auth.session } }));
const dispatched = vi.hoisted(() => ({ actions: [] as unknown[] }));
vi.mock('../../store/store', () => ({ store: { dispatch: (action: unknown) => { dispatched.actions.push(action); } } }));
vi.mock('../../features/auth/authSlice', () => ({ clearCredentials: () => ({ type: 'auth/clearCredentials' }) }));

import { api, apiClient } from '../api';

const cleared = () => dispatched.actions.some(action => (action as { type?: string }).type === 'auth/clearCredentials');

beforeEach(() => {
  auth.session = { issuer: 'issuer', subject: 'alice', accessToken: 'token' };
  dispatched.actions = [];
  vi.stubGlobal('fetch', vi.fn());
});

describe('shared JSON API client', () => {
  it('sends the bearer token and refuses to follow a redirect', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('{"online":true}', { headers: { 'Content-Type': 'application/json' } }));

    await expect(api.get('/network/status')).resolves.toEqual({ online: true });

    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain('/api/network/status');
    expect(new Headers(options!.headers).get('Authorization')).toBe('Bearer token');
    // The login redirect that caused the five-second poll is only visible as an error if the
    // transport declines to follow it; following it returns the login page as a 200.
    expect(options!.redirect).toBe('error');
  });

  it('rejects rather than returning the login page when the session is not accepted', async () => {
    // What Spring Security actually does with an unauthenticated /api/** call: 302 to /login.
    // `redirect: 'error'` turns that into a rejection, so no caller can mistake HTML for JSON.
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.get('/network/status')).rejects.toThrow();
  });

  it('keeps the session when the request merely fails on the network', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.get('/network/status')).rejects.toThrow();
    expect(cleared()).toBe(false);
  });

  it('clears the session only on a real 401 or 403', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('no', { status: 401, statusText: 'Unauthorized' }));
    await expect(api.get('/network/status')).rejects.toThrow('Unauthorized');
    expect(cleared()).toBe(true);
  });

  it('does not clear the session on an unrelated server error', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('boom', { status: 500, statusText: 'Server Error' }));
    await expect(api.get('/network/status')).rejects.toThrow('Server Error');
    expect(cleared()).toBe(false);
  });

  it('sends a JSON content type for bodies and none for plain gets', async () => {
    // A Response body can only be read once, so each call needs its own.
    vi.mocked(fetch).mockImplementation(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));

    await api.post('/conflicts/update', { id: 1 });
    expect(new Headers(vi.mocked(fetch).mock.calls[0][1]!.headers).get('Content-Type')).toBe('application/json');

    await api.get('/network/status');
    expect(new Headers(vi.mocked(fetch).mock.calls[1][1]!.headers).get('Content-Type')).toBeNull();
  });

  it('returns text when the response is not JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('plain', { headers: { 'Content-Type': 'text/plain' } }));
    await expect(apiClient('/network/status')).resolves.toBe('plain');
  });

  it('does not issue an anonymous request', async () => {
    auth.session = null;
    await expect(api.get('/network/status')).rejects.toThrow('Sign in');
    expect(fetch).not.toHaveBeenCalled();
  });
});
