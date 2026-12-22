import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const manager = vi.hoisted(() => ({
  getUser: vi.fn(async () => null), signoutRedirect: vi.fn(), revokeTokens: vi.fn(), removeUser: vi.fn(),
  signinRedirectCallback: vi.fn(), signinSilentCallback: vi.fn(), metadataService: { getEndSessionEndpoint: vi.fn() },
  events: new Proxy({}, { get: () => () => undefined }),
}));
vi.mock('oidc-client-ts', async original => ({ ...await original<object>(), UserManager: vi.fn(function () { return manager; }) }));

const assign = vi.fn();
beforeEach(() => { vi.stubGlobal('location', { ...window.location, origin: 'https://modulo.example.com', assign }); });
afterEach(() => { delete window.__MODULO_CONFIG__; vi.unstubAllGlobals(); vi.clearAllMocks(); vi.resetModules(); });

it('uses the standard sign-out of a provider that has one', async () => {
  manager.metadataService.getEndSessionEndpoint.mockResolvedValue('https://login.example/logout');
  const { authService } = await import('../authService');
  await authService.logout();
  expect(manager.signoutRedirect).toHaveBeenCalledOnce();
  expect(assign).not.toHaveBeenCalled();
});

it('revokes, forgets and opens the provider page when there is no standard sign-out', async () => {
  window.__MODULO_CONFIG__ = { oidcLogoutUrl: 'https://modulo.example.com/sso/logout' };
  manager.metadataService.getEndSessionEndpoint.mockResolvedValue(undefined);
  manager.revokeTokens.mockRejectedValue(new Error('no revocation endpoint'));
  const { authService } = await import('../authService');
  await authService.logout();
  expect(manager.signoutRedirect).not.toHaveBeenCalled();
  expect(manager.removeUser).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith('https://modulo.example.com/sso/logout');
});

it('answers a silent renewal to the page that opened the frame', async () => {
  const { authService } = await import('../authService');
  await authService.handleSilentCallback();
  expect(manager.signinSilentCallback).toHaveBeenCalledOnce();
  expect(manager.signinRedirectCallback).not.toHaveBeenCalled();
});

it('reads roles from the groups claim and ignores groups Modulo does not know', async () => {
  manager.signinRedirectCallback.mockResolvedValue({ expired: false, access_token: 'a',
    profile: { sub: 's', groups: ['admin', 'plugin-reviewer', 'admin', 'family'] } });
  const { authService } = await import('../authService');
  expect((await authService.handleCallback('https://modulo.example.com/auth/callback')).roles).toEqual(['ADMIN', 'PLUGIN_REVIEWER']);
});
