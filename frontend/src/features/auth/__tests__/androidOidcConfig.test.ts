import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android' } }));

afterEach(() => { delete window.__MODULO_CONFIG__; vi.resetModules(); });

it('returns through the private-use scheme from the system browser, without browser token storage', async () => {
  window.__MODULO_CONFIG__ = { serverOrigin: 'https://modulo.example.com',
    oidcIssuer: 'https://modulo.example.com/sso', oidcClientId: 'modulo-frontend' };
  const { oidcConfig } = await import('../oidcConfig');
  expect(oidcConfig.authority).toBe('https://modulo.example.com/sso');
  expect(oidcConfig.redirect_uri).toBe('com.modulo:/oauth2redirect');
  expect(oidcConfig.post_logout_redirect_uri).toBe('com.modulo:/logout');
  expect(oidcConfig.automaticSilentRenew).toBe(false);
  expect(oidcConfig.scope).toContain('offline_access');
  expect(oidcConfig.silent_redirect_uri).toBeUndefined();
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem');
  await oidcConfig.userStore?.set('test-key', 'test-value');
  expect(await oidcConfig.userStore?.get('test-key')).toBe('test-value');
  expect(storageWrite).not.toHaveBeenCalled();
  storageWrite.mockRestore();
});
