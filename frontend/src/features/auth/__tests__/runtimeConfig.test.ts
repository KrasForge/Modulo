import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { delete window.__MODULO_CONFIG__; vi.unstubAllEnvs(); vi.resetModules(); });
it('uses the container settings and leaves every endpoint to discovery', async () => {
  window.__MODULO_CONFIG__ = { oidcIssuer: 'https://staging.example/sso', oidcClientId: 'staging-client',
    oidcAudience: 'staging-api', oidcLogoutUrl: 'https://staging.example/sso/logout' };
  const { oidcConfig, oidcLogoutUrl } = await import('../oidcConfig');
  expect(oidcConfig.authority).toBe('https://staging.example/sso');
  expect(oidcConfig.client_id).toBe('staging-client');
  expect(oidcConfig.extraQueryParams).toEqual({ audience: 'staging-api' });
  expect(oidcConfig.metadata).toBeUndefined();
  expect(oidcConfig.scope).toBe('openid profile email groups');
  expect(oidcLogoutUrl).toBe('https://staging.example/sso/logout');
});
it('retains Vite settings for local development', async () => {
  vi.stubEnv('VITE_OIDC_ISSUER', 'http://localhost:8180/development');
  const { oidcConfig } = await import('../oidcConfig');
  expect(oidcConfig.authority).toBe('http://localhost:8180/development');
});
