# Security model

How Modulo authenticates users, decides what they may touch, protects secrets,
and shares notes. It is written for contributors changing auth, data access or
sharing code, and for operators who need to know which guarantees hold in a
deployment. Security testing and incident handling are covered in
[security-testing.md](../operations/security-testing.md) and
[incident-response.md](../security/incident-response.md).

## Trust boundaries at a glance

| Zone | Trusted for | Not trusted for |
| --- | --- | --- |
| Sign-in provider | Issuing identities and groups | Anything about Modulo data |
| Backend + PostgreSQL | Authorization, ownership, audit, durable state | Confidentiality of end-to-end encrypted shared notes |
| Browser / Electron / Android client | Holding the user's session and decrypted content while open | Authorization decisions (the server re-checks everything) |
| Browser workspace plugins | What their manifest lists, through a broker; the code runs in frames without an origin ([ADR 0014](decisions.md#adr-0014)) | Reading Modulo's page, tokens or records of other plugins. On Android and in some browsers they share a process |
| EXTERNAL plugin workloads | Nothing by default; each call is gated by registration, runtime grant and owner consent | Sharing the core JVM (forbidden, [ADR 0004](decisions.md#adr-0004)) |
| IPFS and the blockchain | Integrity and provenance | Confidentiality: both are public and permanent |

## Authentication

### Identity provider

Modulo works with any OpenID Connect provider that has a discovery document and
issues JWT access tokens. It needs from it:

| Item | Value |
| --- | --- |
| Client | `modulo-frontend`: public client, authorization code flow only, PKCE method `S256` |
| Redirect URIs | `<origin>/auth/callback`, `<origin>/auth/silent-callback`, `<origin>/mcp-callback` ([MCP sign-in](../../tools/modulo_mcp/login.py)) and `com.modulo:/oauth2redirect` for Android |
| CORS | The app's origins, and `https://localhost` for Android |
| Access token | A JWT (`JWT` or RFC 9068 `at+jwt`) whose `aud` contains `modulo.security.oidc.audience` |
| Claims | `sub`, `email`, `email_verified`, `name`, `preferred_username` and `groups` in both the ID token and the access token |
| Groups | `admin`, `editor`, `viewer`, `plugin-developer`, `plugin-reviewer`; other groups mean nothing to Modulo |

The local stack runs Dex ([`dev/dex/config.yaml`](../../dev/dex/config.yaml)) with
one demo account, because it works over plain HTTP on `localhost`. Deployments run
Authelia, configured in Oikos; see [deployment.md](../operations/deployment.md).

### Browser login (OIDC authorization code + PKCE)

The web client uses `oidc-client-ts`, configured in
[`oidcConfig.ts`](../../frontend/src/features/auth/oidcConfig.ts):

- `response_type: 'code'` with PKCE, scopes `openid profile email groups`,
  redirect to `/auth/callback`. All endpoints come from the provider's discovery
  document. A browser tab gets no refresh token: it renews in a hidden frame
  (`/auth/silent-callback`) while the provider's session lasts.
- The user store is **in memory** (`InMemoryWebStorage`). Access tokens are
  never written to `localStorage`; ESLint bans browser Storage everywhere except
  `src/features/auth/**` (protocol state) and the legacy migration module.
- `loadUserInfo: false`: `sub`, email, name and groups are in the ID token.
- Sign-out uses the provider's `end_session_endpoint`. Without one (Authelia) the
  app revokes its tokens, forgets them and opens `MODULO_OIDC_LOGOUT_URL`.
- Issuer, client ID, audience and sign-out page come from
  `window.__MODULO_CONFIG__`, which the frontend container writes to
  `/runtime-config.js` at start
  ([`40-runtime-config.sh`](../../frontend/docker/40-runtime-config.sh)); the
  same values are in `/runtime-config.json` for Android and the MCP client. The
  script rejects values with characters outside an allowlist, because they are
  embedded in JavaScript. Without runtime config the build uses the `VITE_OIDC_*`
  values ([configuration](../reference/configuration.md#build-time-vite)).
- API calls attach `Authorization: Bearer <access token>`
  ([`authenticatedRequest.ts`](../../frontend/src/services/authenticatedRequest.ts)).

### Android login

Android uses the same public client with PKCE, but opens the provider in the system
browser (Custom Tabs), never in an embedded WebView, and returns through the
private-use scheme `com.modulo:/oauth2redirect`. Access tokens stay in memory;
the refresh token is AES-GCM encrypted with an Android Keystore key by
`ModuloSecureStorePlugin` and excluded from backup. Silent renewal is off on
Android. The app reads the issuer from the chosen server's
`/runtime-config.json`, checks it against the discovery document, and keeps it for
starts without a connection. The rationale is recorded in [ADR 0009a](decisions.md#adr-0009a).

### How the backend authenticates a request

One class configures Spring Security 6:
[`config/SecurityConfig`](../../backend/src/main/java/com/modulo/config/SecurityConfig.java).
It defines a single, stateless filter chain that behaves the same in every
profile. Every client signs in with the provider in the browser or app (above) and
calls the API with `Authorization: Bearer <access token>`, so the backend is a
pure OAuth2 resource server: there is no HTTP session, no login page and no
server-side OAuth login.

- **Token validation.** The JWT signature is checked against the JWK set at
  `modulo.security.oidc.jwk-set-uri` (fetched lazily, so boot does not need
  the provider), and `iss` against `modulo.security.oidc.issuer-uri` (falling back
  to `spring.security.oauth2.resourceserver.jwt.issuer-uri`). With only an issuer
  set, the JWK set is discovered from it on first use. With neither set, every
  bearer token is rejected. `aud` must contain `modulo.security.oidc.audience`
  (`modulo-api`): one provider signs in several applications, and a token issued
  for another one must not open Modulo.
- **Roles.** The provider's groups become `ROLE_<NAME>` authorities (see
  [Roles](#roles)); method security (`@PreAuthorize`) is enabled here with
  `@EnableMethodSecurity`.
- **Route rules.** `authorizeHttpRequests` with path-pattern matchers
  (`PathPatternRequestMatcher`) for the public paths below; everything else
  needs an authenticated token. Security 6 authorizes every servlet dispatch,
  so forward, async and error dispatches of a request that was already
  authorized are let through, as Security 5 did.
- **Responses.** A missing, expired, forged or foreign-issuer token gets 401 with
  `WWW-Authenticate: Bearer`, never a redirect; insufficient roles get 403.
- **CSRF is disabled on purpose.** CSRF defends against a browser attaching
  ambient credentials (cookies) to a forged cross-site request. This chain keeps
  no session and reads credentials only from the `Authorization` header, which a
  browser never adds by itself. A future cookie-based login would need its own
  chain with CSRF enabled.
- **Headers.** Spring Security defaults (no-sniff, frame deny, HSTS on HTTPS,
  no-cache) plus `Referrer-Policy: strict-origin-when-cross-origin`. CORS follows
  [`WebConfig`](../../backend/src/main/java/com/modulo/config/WebConfig.java).

Environment differences are properties, not extra configuration classes. Compose
and OCI deployments set `MODULO_SECURITY_OIDC_JWK_SET_URI` (internal
address) and `MODULO_SECURITY_OIDC_ISSUER_URI` (browser-facing issuer); the `dev`
profile uses Dex on `localhost:8180`.

Paths that answer without a token:

| Path | Why it is public | Where the check happens instead |
| --- | --- | --- |
| `/ws`, `/ws/**` | STOMP handshake | `OwnedSocketInterceptor` authenticates `CONNECT` (see below) |
| `/api/s/**` | Public share links | The stored share token (expiry, revocation, password) |
| `/api/plugin-state/callback/**` | External plugin callbacks | Dual-token check (workload token + owner grant) |
| `/api/public/**` | Webhooks and OAuth callbacks (Blueprint webhooks, Gmail callback) | Endpoint-specific secrets and state |
| `/api/health/**`, `/api/simple-health/**`, `/actuator/**`, `/api/actuator/**` | Probes | None; actuator runs on the management port, keep it off public ingress |
| `/api-docs/**`, `/swagger-ui/**`, `/error` | API documentation and error rendering | None |

Everything else, including `/auth/migration/**`, `/chaos/**` and `/api/**`,
needs a valid bearer token. Patterns match exactly: since Spring 6, a request
with a trailing slash (`/api/notes/`) does not match `/api/notes`.

STOMP frames are not authorized by Spring Security's message security
(`@EnableWebSocketSecurity`), which would also demand a CSRF token on `CONNECT`
that bearer-token clients never send. `OwnedSocketInterceptor`, a plain
`ChannelInterceptor` on the inbound and outbound channels, validates the
`Authorization: Bearer` header of `CONNECT` with the same `JwtDecoder` as the
HTTP chain, and checks every `SUBSCRIBE`, `SEND` and outbound message against
the owner of the destination.

The profile boot tests in
[`security/profiles`](../../backend/src/test/java/com/modulo/security/profiles/)
start the whole application under each profile and check this chain end to end;
see [Testing the security configuration](#testing-the-security-configuration).

### From token to owner

Every data access resolves the caller to a row in `users` through
[`AuthenticatedUserService`](../../backend/src/main/java/com/modulo/security/AuthenticatedUserService.java).
Display names and emails are never identities.

- **Bearer JWT**: the token's `iss` must equal the trusted issuer, which is
  `modulo.security.oidc.issuer-uri` (the property the bearer chain validates
  against) or, when that is empty, `spring.security.oauth2.resourceserver.jwt.issuer-uri`.
  `sub` is looked up in `users.oidc_sub`. With no issuer configured, no
  bearer token resolves to an account.
- **Local `UserDetails`**: looked up by username.

**Just-in-time provisioning.** The first request with a valid token from the
trusted issuer and an unknown `sub` creates the account through
`AuthMigrationService.provisionFromBearerToken`, the same rules the OAuth login
path uses: username from `preferred_username` (or `oidc:<sub>` when taken),
email and names from the token. An existing account is linked by email only when
the token carries `email_verified: true`, and then only through the migration
rules below; an unverified email is never used to adopt an account (the new
account is created without it). Provisioning runs in its own transaction and is
serialized per JVM so concurrent first requests create one row.

**Changing the provider.** Accounts are found by `sub` alone, so the new provider
must issue the `sub` the old one did; otherwise a person is matched by verified
email, or gets a new, empty account. Authelia can be told a `sub` (a version 4
UUID) for a user before the first sign-in; see [Changing the sign-in
provider](../operations/runbooks.md#changing-the-sign-in-provider).

An anonymous request gets 401. A token from any other issuer, or any other
authenticated identity with no matching user, gets 403 `Authenticated account is
not provisioned`.

### Provider migration (dual auth)

Accounts from the older server-side login can hold Google or Azure subjects.
`AuthMigrationService` links a new provider to an existing user on login
(matched by provider subject, then by email; for bearer tokens only a verified
email) and tracks a migration status.
Settings: `modulo.auth.dual-auth-enabled` (default `true`),
`modulo.auth.default-provider` (`OIDC`),
`modulo.auth.migration-grace-period-days` (30). Admin endpoints live under
`/auth/migration` (`status`, `statistics`, `manual-review`, `dual-auth`,
`resolve-conflict`, `force-migrate`, `users-by-provider`, `settings`).

### WebSocket authentication

STOMP over `/ws` (SockJS) is authenticated by
[`OwnedSocketInterceptor`](../../backend/src/main/java/com/modulo/security/OwnedSocketInterceptor.java):

- `CONNECT` requires an `Authorization: Bearer` native header, resolves the
  owner, and records the session's expiry (the JWT's `exp`).
- `SUBSCRIBE` is allowed only for the caller's own queues
  (`/user/queue/state`, `/user/queue/notes`, `/user/queue/notifications`), their
  own notification topic, or note topics for notes they own.
- `SEND` is allowed only to `/app/...` note destinations the caller owns, never to
  comment destinations.
- Outbound messages are filtered again, so an expired or foreign session never
  receives another user's frames.

## Authorization

### Ownership is the primary rule

Modulo is single-tenant per user: every domain row carries an owner, and every
query filters on the authenticated owner.

- JPA repositories filter with the SpEL extension `tenant.ownerId`
  ([`TenantQueryExtension`](../../backend/src/main/java/com/modulo/security/TenantQueryExtension.java)),
  including overridden `findById`, `findAll`, `count` and `existsById` on
  [`NoteRepository`](../../backend/src/main/java/com/modulo/note/NoteRepository.java).
  Background and cached callers resolve the owner at execution time.
- Services that take a client-supplied owner call `requireOwner()`, which answers
  404 on mismatch.
- **Foreign and missing resources look the same.** Plugin state, workflow runs,
  approvals and shares return the same 404 / "unavailable" response for "does
  not exist" and "not yours", so IDs cannot be probed.
- Tags are owner-scoped (unique on `(user_id, name)`); legacy unowned rows stay
  quarantined until an operator assigns them
  ([database.md](../operations/database.md)).

### Row-level security is the second line

PostgreSQL repeats the ownership rule, so a query that forgets its filter returns
nothing instead of another owner's rows. Migration
[`V38`](../../backend/src/main/resources/db/postgresql/V38__Owner_row_level_security.sql)
puts a forced policy on the tables whose rows belong to one account; later
migrations do the same for theirs. On every checkout from the pool,
[`OwnerBoundDataSource`](../../backend/src/main/java/com/modulo/security/OwnerBoundDataSource.java)
writes who is asking into the session setting `app.current_owner`:

| Value | Set for | Sees |
| --- | --- | --- |
| `<issuer>\|<subject>` | Requests with a verified token | Rows of that account |
| `-` | Requests that need a token and have no valid one | Nothing |
| `*` | Workers, migrations, WebSocket, gRPC and public routes | Everything |

- Superusers ignore policies. For such a login the backend creates the role
  `modulo_request` and runs requests under it. A login that bypasses policies and
  cannot create that role stops the start
  ([`RowSecurityGuard`](../../backend/src/main/java/com/modulo/security/RowSecurityGuard.java)).
- **Not covered by policies:** the paths that run as `*`, and tables where two
  accounts legitimately meet, such as approvals, workflow runs and notifications.
  There the service layer is the only check. `WITHOUT_POLICY` in
  [`OwnerIsolationTest`](../../backend/src/test/java/com/modulo/security/isolation/OwnerIsolationTest.java)
  lists each such table with the reason; a new table with an owner column fails the
  build until it has a policy or a line there.
- The same test calls every endpoint as one account with the identifiers of
  another, and checks that the policies change no answer for the rightful owner.

### Roles

The provider's groups arrive as upper-cased `ROLE_<NAME>` authorities (group
`admin` becomes `ROLE_ADMIN`). The backend checks `ADMIN` with
`@PreAuthorize("hasRole('ADMIN')")` on plugin administration
([`PluginController`](../../backend/src/main/java/com/modulo/plugin/PluginController.java)),
auth migration, chaos testing, and marketplace trust operations (publisher
verification and revocation, deployment records). Most other controllers only
require `isAuthenticated()` and rely on ownership.

Method security is enabled in every profile by
[`SecurityConfig`](../../backend/src/main/java/com/modulo/config/SecurityConfig.java),
so a signed-in user without the `admin` group gets 403 on those endpoints.
`MethodSecurityDefaultProfileTest` and `MethodSecurityDockerProfileTest` check
this under the default and `docker` profiles.

The frontend reads the groups from the ID token for UI gating
(`hasRole` / `hasAnyRole` in `useAuth`). That is presentation only; the server is
the authority.

### Capabilities for Blueprints and feature packs

- **Blueprint nodes** declare capabilities (for example `code:execute`,
  `wasm:execute`). [`BlueprintCapabilityService`](../../backend/src/main/java/com/modulo/blueprint/BlueprintCapabilityService.java)
  derives the required set from the IR and stores per-Blueprint grants; the
  interpreter skips a node whose capability is not granted and records the step as
  `SKIPPED`. See [blueprints.md](../features/blueprints.md).
- **Feature packs** call `requestCapabilities()` on `@modulo/core`. On the client
  this records intent for a consent UI; enforcement is on the server.
- **Pack manifests** declare capabilities as requests for consent, never as
  grants ([packs.md](../features/packs.md)).

### External plugin state access

An EXTERNAL workload reaches owner data only through
`/api/plugin-state/callback/workspaces/personal/{namespace}` with two headers:
`X-Modulo-Plugin-Token` (the registered workload) and `X-Modulo-State-Grant`
(an owner-issued grant). The namespace must equal the plugin ID, reserved
namespaces (`core`, `core.*`, `workspace-settings`) cannot be delegated, and
reads and writes need `state.read` / `state.write`. Grant and workload tokens are
256-bit random values shown once; only their SHA-256 is stored. Limits and
endpoints are in [data-and-state.md](data-and-state.md#external-access-grants-and-workloads).

### Human approvals

Approvals are bound to one request in one run attempt, enforce separation of
duty at request and decision time, and re-check eligibility inside the decision
transaction. Being an approver never bypasses note ownership. See
[ADR 0009b](decisions.md#adr-0009b).

### Edge policy with Envoy and OPA (optional)

Rego policies exist for an optional edge-authorization layer. They are not
called by the backend.

| File | Purpose |
| --- | --- |
| [`policy/authorization.rego`](../../policy/authorization.rego) | Resource/action rules (`note`, `tag`, `plugin`; owner, `shared_with`, `admin`/`editor` roles), default deny |
| [`policy/audit_enhanced_authorization.rego`](../../policy/audit_enhanced_authorization.rego) | Same decisions with audit metadata |
| [`Oikos/policies/opa/modulo-edge/policy.rego`](https://github.com/KrasForge/Oikos/blob/main/policies/opa/modulo-edge/policy.rego) | Envoy `ext_authz` policy (package `envoy.authz`): health paths open, path/role rules on the token payload Envoy verified, RFC 7807 deny bodies |

[`Oikos/infrastructure/30-identity-gateway/envoy/docker-compose.envoy-opa.yml`](https://github.com/KrasForge/Oikos/blob/main/infrastructure/30-identity-gateway/envoy/docker-compose.envoy-opa.yml) puts Envoy
(port 8080) in front of the backend with OPA as the `ext_authz` service; the main
Compose file also runs OPA with decision logging. Policy tests run in the
`policy-ci` workflow (`opa fmt`, `opa test policy/`); the edge policy is tested in Oikos,
including against forged tokens.
The authoritative checks remain the backend's ownership rules; the edge policy is
defense in depth.

### Rate limiting

[`RateLimitingFilter`](../../backend/src/main/java/com/modulo/security/RateLimitingFilter.java)
applies per-client-IP limits (honoring `X-Forwarded-For`):
`modulo.security.rate-limit.enabled` (default
`true`), `requests-per-minute` (300), `burst-capacity` (100).

## Secrets and encryption at rest

| Data | Protection | Key source |
| --- | --- | --- |
| Remote service credentials (`remote_service_credentials`) | AES-256-GCM, random IV per value | `modulo.remote.credential-key` (`MODULO_REMOTE_CREDENTIAL_KEY`), 32 bytes base64. Empty disables credential storage (`REMOTE_CREDENTIALS_UNCONFIGURED`). |
| Gmail OAuth tokens | AES-GCM with a key derived from the app encryption key | `modulo.security.encryption-key` (at least 32 characters, otherwise Gmail is disabled) |
| Share-link passwords | bcrypt | n/a |
| Plugin-state grant and workload tokens | Stored as SHA-256 only | n/a |
| Plugin state, notes, workflow checkpoints | **Plaintext** in PostgreSQL | Use encrypted volumes and backups; do not claim encryption at rest otherwise |
| Android refresh token | AES-GCM, Android Keystore key | Device |

The default values of `modulo.security.jwt-secret`, `api-key` and
`encryption-key` in `application.properties` and `docker-compose.yml` are
development placeholders. The OCI deployment refuses to start without real values
(`${VAR:?}`). Plugins must keep secrets in the secret service, never in plugin
state.

## Sharing

### Public share links

Owners create unauthenticated read links for a note
([`ShareController`](../../backend/src/main/java/com/modulo/sharing/ShareController.java)):

| Endpoint | Purpose |
| --- | --- |
| `POST /api/notes/{noteId}/shares` | Create a link; optional `expiresInHours` and `password` |
| `GET /api/notes/{noteId}/shares` | List the note's links |
| `DELETE /api/shares/{tokenId}` | Revoke a link |
| `GET /api/s/{token}` | Public HTML view (password via `?password=`) |
| `GET /api/s/{token}/meta` | Public metadata: revoked, expired, password required |

Tokens are 32-hex-character random UUIDs. Passwords are bcrypt-hashed. Expired
or revoked links render an error page instead of content. Creation is recorded in
the audit log (`SHARE_CREATED`). A share link discloses the note body to anyone
holding the URL; it is not encrypted.

<a id="encrypted-note-sharing"></a>
### Public garden

Notes marked `visibility: public_garden` can be exported as a static site. Pages that
would name a private note or hold a credential are withheld. See
[Public garden](../features/garden.md).

### End-to-end encrypted note sharing

Status: the cryptographic building blocks, IPFS relay and contract bindings
exist and are tested, but the sharing UI (`EncryptedSharePanel`) is not mounted
in the app, and the review checklist below is open. **Do not describe shared or
anchored notes as confidential.** The accurate description is
"integrity/provenance plus experimental encryption".

**Scheme.**

1. The client generates a per-note AES-256-GCM key and encrypts the note
   ([`noteCrypto.ts`](../../frontend/src/features/workspace/crypto/noteCrypto.ts)).
2. The ciphertext envelope is uploaded to IPFS through the backend relay
   (`IpfsService.uploadEncryptedContent`), which never decrypts it.
3. The note key is wrapped for each recipient's X25519 public key
   (`x25519-xsalsa20-poly1305` sealed box). Recipients' keys are derived from a
   wallet signature ([ADR 0001](decisions.md#adr-0001)).
4. The CID and per-recipient wrapped keys are written on chain
   (`setNoteCid`, `grantAccess`) via
   [`sharingContract.ts`](../../frontend/src/features/workspace/crypto/sharingContract.ts).

**Trust assumptions.** IPFS and the chain are public and permanent: only
ciphertext and wrapped keys may go there. The backend and database are untrusted
for the confidentiality of encrypted shared notes. The wallet is trusted to keep
its signing key. The client device is trusted while a note is open.

| Attacker | Can read shared-note plaintext? |
| --- | --- |
| Compromised backend or stolen PostgreSQL dump | Not from the encrypted share (but see the database gap below) |
| Anyone fetching the CID from IPFS | No, ciphertext only |
| Anyone reading the chain | No, wrapped keys need a recipient secret |
| A revoked recipient, for versions after revocation | No, the key is rotated |
| A revoked recipient, for content already fetched | **Yes**, cannot be un-disclosed |
| Someone who compromises a recipient's wallet | **Yes**, for notes shared with that recipient |

**Revocation is cryptographic, not an ACL change.**
`reEncryptAndRewrap` generates a new note key, re-encrypts (new CID), re-wraps for
the remaining recipients, then calls `setNoteCid`, `grantAccess` for each
remaining recipient, and `revokeAccess` for the revoked one. Future versions are
protected; anything the revoked party already downloaded stays readable. The UI
must say so. `keyRotation.test.ts` covers this.

**Known gaps before confidentiality can be claimed.**

- Metadata is visible: on chain, the note ID, owner and collaborator addresses,
  CID, timestamps and (in `NoteRegistry`) the title and content hash. Decide
  whether to stop writing titles on chain for encrypted notes and whether CIDs need
  hiding; treat the collaborator graph as disclosed.
- The owner's server copy of the note is plaintext in PostgreSQL. Either store only
  ciphertext for encrypted notes, or scope the feature explicitly as "encrypted on
  IPFS, plaintext on the owner's server".
- No forward secrecy within a version: a recipient who keeps a key reads every
  version under it until rotation.
- Non-deterministic wallets break key re-derivation ([ADR 0001](decisions.md#adr-0001)).

**Review checklist (all required before advertising confidentiality).**

- [ ] Client-side encryption wired into note create/update and upload.
- [ ] Recipient key derivation and wrapping wired to the wallet in the UI.
- [ ] Contract deployed; the app reads and writes CIDs and wrapped keys.
- [ ] Revocation performs key rotation as above.
- [ ] Metadata decisions made and implemented.
- [ ] Database handling decision made and implemented.
- [ ] Independent review of the cryptography and flows signed off.

## Testing the security configuration

`ProfileSecurityContract` in
[`security/profiles`](../../backend/src/test/java/com/modulo/security/profiles/)
boots the whole application once per profile (`DefaultProfileSecurityTest`,
`DockerProfileSecurityTest`, `DevProfileSecurityTest`, `TestProfileSecurityTest`)
and sends requests through MockMvc and the real filter chain with RS256-signed
tokens. For every profile it checks that:

- an anonymous `GET /api/notes` gets 401, and so do a token from another issuer
  and a token with a broken signature;
- a bearer user is provisioned on first use, reaches their own note, and gets
  404 for another user's note;
- a user without the `admin` group gets 403 on an `ADMIN` endpoint, and an
  admin gets 2xx;
- `/actuator/health` and `/api/health` answer without a token.

The tests run in `mvn test` (and so in `mvn verify`) without Docker. The test
generates an RSA key pair and replaces only the `JwtDecoder` with one that
trusts that key and checks the issuer; everything after signature verification
is production code. The `docker` and `dev` profiles read PostgreSQL with Flyway,
so their tests point the datasource at in-memory H2 with Hibernate DDL; the
PostgreSQL-backed suites (Testcontainers) cover the schema separately. Each
profile is its own test class because surefire forks a JVM per class and every
application context binds the gRPC port.

## Related pages

- [data-and-state.md](data-and-state.md): ownership in the schema, plugin-state API.
- [backend.md](backend.md): packages and API surface.
- [decisions.md](decisions.md): ADRs 0001, 0004, 0008, 0009a, 0009b.
- [configuration.md](../reference/configuration.md): every configuration key.
