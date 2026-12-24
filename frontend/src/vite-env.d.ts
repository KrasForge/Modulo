/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OIDC_ISSUER?: string
  readonly VITE_OIDC_CLIENT_ID?: string
  readonly VITE_OIDC_AUDIENCE?: string
  readonly VITE_OIDC_LOGOUT_URL?: string
  readonly VITE_API_BASE_URL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window { __MODULO_CONFIG__?: { oidcIssuer?: string; oidcClientId?: string; oidcAudience?: string; oidcLogoutUrl?: string; serverOrigin?: string } }

/** A file as the text of a data: address, whatever its size. */
declare module "*.wasm?url&inline" { const address: string; export default address }
