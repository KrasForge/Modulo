import { InMemoryWebStorage, WebStorageStateStore, type UserManagerSettings } from 'oidc-client-ts';
import { Capacitor } from '@capacitor/core';

const runtime = window.__MODULO_CONFIG__;
const issuer = runtime?.oidcIssuer || import.meta.env.VITE_OIDC_ISSUER || 'http://localhost:8180';
const clientId = runtime?.oidcClientId || import.meta.env.VITE_OIDC_CLIENT_ID || 'modulo-frontend';
// The API accepts only tokens issued for it. Authelia adds the audience on request; a provider
// that does not know the parameter ignores it.
const audience = runtime?.oidcAudience || import.meta.env.VITE_OIDC_AUDIENCE || 'modulo-api';
/**
 * The provider's own sign-out page, for providers without an end_session_endpoint (Authelia).
 * Without it only this app's session ends.
 */
export const oidcLogoutUrl = runtime?.oidcLogoutUrl || import.meta.env.VITE_OIDC_LOGOUT_URL || '';
const android = Capacitor.getPlatform() === 'android';
if (android && !runtime?.serverOrigin) throw new Error('Select a Modulo server before signing in.');
// Android returns from the system browser through the app's private-use scheme
// (RFC 8252 §7.1); PKCE binds the code to this app instance. A per-server HTTPS
// app link would require every self-hosted server to publish this APK's key.
const redirectUri = android ? 'com.modulo:/oauth2redirect' : `${window.location.origin}/auth/callback`;

// Authorization code with PKCE against any OpenID Connect provider. The endpoints come from its
// discovery document (`${authority}/.well-known/openid-configuration`).
export const oidcConfig: UserManagerSettings = {
  authority: issuer,
  client_id: clientId,
  redirect_uri: redirectUri,
  post_logout_redirect_uri: android ? 'com.modulo:/logout' : `${window.location.origin}/`,
  response_type: 'code',
  // A browser tab renews through the provider's session. Android keeps its own session across
  // restarts, which takes a refresh token.
  scope: android ? 'openid profile email groups offline_access' : 'openid profile email groups',
  extraQueryParams: { audience },
  automaticSilentRenew: !android,
  silent_redirect_uri: android ? undefined : `${window.location.origin}/auth/silent-callback`,
  includeIdTokenInSilentRenew: true,
  // Everything we read (sub, email, name, preferred_username, groups) is in the ID token.
  loadUserInfo: false,
  
  // PKCE configuration
  response_mode: 'query',
  
  // Security settings
  filterProtocolClaims: true,
  userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
};

// The provider's groups that carry a Modulo role
export const ROLE_MAPPINGS = {
  'admin': 'ADMIN',
  'editor': 'EDITOR', 
  'viewer': 'VIEWER',
  'plugin-developer': 'PLUGIN_DEVELOPER',
  'plugin-reviewer': 'PLUGIN_REVIEWER'
} as const;

export type UserRole = typeof ROLE_MAPPINGS[keyof typeof ROLE_MAPPINGS];
