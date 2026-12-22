import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
const documents = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../deviceDocuments', () => ({ deviceDocuments: () => ({
  get: async (key: string) => documents.get(key), set: async (key: string, value: unknown) => { documents.set(key, value); },
}) }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  CapacitorHttp: { get },
}));

describe('Android server selection and API boundary', () => {
  const originalFetch = window.fetch;
  beforeEach(() => { get.mockReset(); documents.clear(); vi.resetModules(); });
  afterEach(() => { window.fetch = originalFetch; delete window.__MODULO_CONFIG__; });

  it('accepts only a canonical HTTPS origin without credentials or paths', async () => {
    const { normalizeAndroidServer } = await import('../androidServer');
    expect(normalizeAndroidServer(' https://modulo.example.com/ ')).toBe('https://modulo.example.com');
    for (const address of ['http://modulo.example.com', 'https://user:pass@modulo.example.com',
      'https://modulo.example.com/notes', 'https://modulo.example.com/?token=bad',
      'https://modulo.example.com/#part', 'javascript:alert(1)']) {
      expect(() => normalizeAndroidServer(address)).toThrow();
    }
  });

  const up = { status: 200, data: { application: 'modulo', status: 'UP' } };
  const signIn = { oidcIssuer: 'https://modulo.example.com/sso', oidcClientId: 'modulo-frontend', oidcAudience: 'modulo-api',
    oidcLogoutUrl: 'https://modulo.example.com/sso/logout' };

  it('takes the sign-in service from the server and checks its issuer before saving', async () => {
    const { probeAndroidServer } = await import('../androidServer');
    get.mockResolvedValueOnce(up).mockResolvedValueOnce({ status: 200, data: signIn })
      .mockResolvedValueOnce({ status: 200, data: { issuer: signIn.oidcIssuer } });
    await expect(probeAndroidServer('https://modulo.example.com')).resolves.toEqual(signIn);
    expect(get.mock.calls.map(([options]) => options.url)).toEqual([
      'https://modulo.example.com/api/simple-health',
      'https://modulo.example.com/runtime-config.json',
      'https://modulo.example.com/sso/.well-known/openid-configuration',
    ]);
    get.mockReset().mockResolvedValueOnce(up).mockResolvedValueOnce({ status: 200, data: signIn })
      .mockResolvedValueOnce({ status: 200, data: { issuer: 'https://other.example/sso' } });
    await expect(probeAndroidServer('https://modulo.example.com')).rejects.toThrow('sign-in service');
    for (const data of ['<html>', {}, { ...signIn, oidcIssuer: 'http://modulo.example.com/sso' },
      { ...signIn, oidcLogoutUrl: 'javascript:alert(1)' }]) {
      get.mockReset().mockResolvedValueOnce(up).mockResolvedValueOnce({ status: 200, data });
      await expect(probeAndroidServer('https://modulo.example.com')).rejects.toThrow('did not say where');
    }
  });

  it('starts from the kept sign-in settings offline and renews them when it can', async () => {
    const { configureAndroidServer, serverSignIn } = await import('../androidServer');
    get.mockRejectedValue(new Error('offline'));
    await expect(serverSignIn('https://modulo.example.com')).rejects.toThrow('offline');
    get.mockReset().mockResolvedValueOnce(up).mockResolvedValueOnce({ status: 200, data: signIn })
      .mockResolvedValueOnce({ status: 200, data: { issuer: signIn.oidcIssuer } });
    await expect(serverSignIn('https://modulo.example.com')).resolves.toEqual(signIn);
    get.mockReset().mockRejectedValue(new Error('offline'));
    const kept = await serverSignIn('https://modulo.example.com');
    expect(kept).toEqual(signIn);
    const moved = { ...signIn, oidcIssuer: 'https://login.example.com' };
    get.mockReset().mockResolvedValueOnce(up).mockResolvedValueOnce({ status: 200, data: moved })
      .mockResolvedValueOnce({ status: 200, data: { issuer: moved.oidcIssuer } });
    await expect(serverSignIn('https://modulo.example.com')).resolves.toEqual(signIn);
    await vi.waitFor(() => expect([...documents.values()]).toEqual([moved]));
    configureAndroidServer('https://modulo.example.com', kept);
    expect(window.__MODULO_CONFIG__).toMatchObject({ ...signIn, serverOrigin: 'https://modulo.example.com' });
  });

  it('routes only packaged Modulo API requests to the chosen origin', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
    window.fetch = fetcher;
    const { installAndroidApiRouting } = await import('../androidServer');
    installAndroidApiRouting('https://modulo.example.com');
    const request = new Request(`${location.origin}/api/notes?limit=2`,
      { headers: { Authorization: 'Bearer test-token' } });
    await window.fetch(request);
    const forwarded = fetcher.mock.calls[0][0] as Request;
    expect(forwarded.url).toBe('https://modulo.example.com/api/notes?limit=2');
    expect(forwarded.headers.get('Authorization')).toBe('Bearer test-token');
    await window.fetch('/manifest.json');
    await window.fetch('https://elsewhere.example/api/notes');
    expect(fetcher.mock.calls[1][0]).toBe('/manifest.json');
    expect(fetcher.mock.calls[2][0]).toBe('https://elsewhere.example/api/notes');
  });
});
