import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { deviceDocuments } from './deviceDocuments';

/** Where a server's accounts sign in, as it publishes it in /runtime-config.json. */
export interface ServerSignIn { oidcIssuer: string; oidcClientId: string; oidcAudience?: string; oidcLogoutUrl?: string }

const REQUEST = { disableRedirects: true, connectTimeout: 10_000, readTimeout: 10_000 } as const;
const signInKey = (server: string) => `server.sign-in:${server}`;
const secure = (value: unknown): value is string => typeof value === 'string' && /^https:\/\/[^\s/]+/.test(value);

/** A server is a single HTTPS origin. Paths and user info are never accepted. */
export function normalizeAndroidServer(value: string): string {
  const candidate = value.trim();
  let url: URL;
  try { url = new URL(candidate); }
  catch { throw new Error('Enter the full HTTPS address of your Modulo server.'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.pathname !== '/'
      || url.search || url.hash || candidate !== url.origin && candidate !== `${url.origin}/`) {
    throw new Error('Use only a secure server address, such as https://modulo.example.com.');
  }
  return url.origin;
}

/** Reject generic HTTPS sites and mismatched identity providers before saving a server. */
export async function probeAndroidServer(origin: string): Promise<ServerSignIn> {
  const server = normalizeAndroidServer(origin);
  const health = await CapacitorHttp.get({ url: `${server}/api/simple-health`, ...REQUEST });
  if (health.status !== 200 || health.data?.application !== 'modulo' || health.data?.status !== 'UP') {
    throw new Error('This address did not respond as a Modulo server.');
  }
  const config = await CapacitorHttp.get({ url: `${server}/runtime-config.json`, ...REQUEST });
  const { oidcIssuer, oidcClientId, oidcAudience, oidcLogoutUrl } = (config.status === 200 && config.data) || {};
  if (!secure(oidcIssuer) || typeof oidcClientId !== 'string' || !oidcClientId || oidcLogoutUrl && !secure(oidcLogoutUrl)) {
    throw new Error('The server did not say where its accounts sign in. It may need an update.');
  }
  const discovery = await CapacitorHttp.get({ url: `${oidcIssuer}/.well-known/openid-configuration`, ...REQUEST });
  if (discovery.status !== 200 || discovery.data?.issuer !== oidcIssuer) {
    throw new Error('The sign-in service named by the server did not match its address.');
  }
  return { oidcIssuer, oidcClientId, oidcAudience, oidcLogoutUrl };
}

/** Check a server and keep its sign-in settings, so the app also starts without a connection. */
export async function rememberServerSignIn(origin: string): Promise<ServerSignIn> {
  const server = normalizeAndroidServer(origin);
  const signIn = await probeAndroidServer(server);
  await deviceDocuments().set(signInKey(server), signIn);
  return signIn;
}

/** The kept settings, renewed in the background for the next launch; asked for when there are none. */
export async function serverSignIn(origin: string): Promise<ServerSignIn> {
  const kept = await deviceDocuments().get<ServerSignIn>(signInKey(normalizeAndroidServer(origin))).catch(() => undefined);
  const current = rememberServerSignIn(origin);
  if (!kept) return current;
  void current.catch(() => { /* Offline, or the server is busy: the kept settings stay. */ });
  return kept;
}

let routed = false;
/** Only Modulo API paths on the packaged origin are mapped to the selected server. */
export function installAndroidApiRouting(origin: string): void {
  if (Capacitor.getPlatform() !== 'android' || routed) return;
  const server = normalizeAndroidServer(origin);
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin || (url.pathname !== '/api' && !url.pathname.startsWith('/api/'))) {
      return original(input, init);
    }
    const target = `${server}${url.pathname}${url.search}`;
    return original(input instanceof Request ? new Request(target, input) : target, init);
  };
  routed = true;
}

export function configureAndroidServer(origin: string, signIn: ServerSignIn): void {
  const server = normalizeAndroidServer(origin);
  window.__MODULO_CONFIG__ = { ...window.__MODULO_CONFIG__, ...signIn, serverOrigin: server };
  installAndroidApiRouting(server);
}
