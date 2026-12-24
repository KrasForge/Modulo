---
type: security
title: "Security model"
description: "Sign-in, ownership, row-level security, public routes, secrets, and which promises do not hold yet."
tags: ["security", "authentication", "row-level-security", "sharing"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-8dc4f96fa6eba19dc86372a2
    resource: repo://backend/src/main/java/com/modulo/config/SecurityConfig.java
  - id: openwiki-source-9966b7419f2a6714dae71df1
    resource: repo://backend/src/main/java/com/modulo/security/OwnerBoundDataSource.java
  - id: openwiki-source-e4b8fee6451b44655b544724
    resource: repo://backend/src/main/java/com/modulo/security/RateLimitingFilter.java
  - id: openwiki-source-db4e1be6937e1bfa518cfc28
    resource: repo://backend/src/main/java/com/modulo/security/RowSecurityGuard.java
  - id: openwiki-source-aa6c70b1bd0004fc9afd9d49
    resource: repo://backend/src/test/java/com/modulo/security/isolation/OwnerIsolationTest.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Security model

| Part | Trusted for | Not trusted for |
| --- | --- | --- |
| Sign-in provider | Who someone is, and their groups | Rights to data |
| Backend and PostgreSQL | Rights, ownership, audit | Keeping encrypted shares secret |
| Browser and apps | Holding the session | Any decision about rights |
| Workspace plugins | First-party code | Isolation from each other |
| External plugins | Nothing by default | |
| IPFS and blockchain | Proof that something existed | Secrecy. Both are public |

## Sign-in

Any OpenID Connect provider works that issues access tokens as JWT. The client is public and uses the authorization code flow with
PKCE. The local stack runs Dex, and the servers run Authelia.

- Tokens stay in memory. On Android the refresh token is encrypted with the Keystore.
- The backend is only a resource server. It has no login page and no session, so CSRF protection is off on purpose.
- It checks signature, issuer and audience. Without a configured key source or issuer it refuses every token.
- The first request of a new person creates the account. An existing account is joined by email only if the provider says the address
  is verified.
- An account is found by the token's `sub`. See [Changing the provider](../operations/runbooks.md#changing-the-sign-in-provider).

The provider's groups `admin`, `editor`, `viewer`, `plugin-developer` and `plugin-reviewer` have a meaning. Only `admin` opens
additional routes, such as those for plugins.

## Routes without a token

| Path | What protects it |
| --- | --- |
| `/ws` | The token in the STOMP `CONNECT` message |
| `/api/s/**` | The share link: expiry, password, revocation |
| `/api/plugin-state/callback/**` | Plugin token and owner grant |
| `/api/public/**` | A secret for each webhook, or the state of an OAuth sign-in |
| `/api/taxii2/**` | The token of a TAXII collection |
| Health and actuator | Nothing. Keep the management port away from the internet |

`OwnedSocketInterceptor` checks each subscription and each message for its owner. It checks outgoing messages too, so an expired
session gets nothing more.

## Row-level security

Java filters every query by owner. PostgreSQL checks it again, so a forgotten filter shows nothing instead of another person's rows.
When a connection leaves the pool, it gets the setting `app.current_owner`:

| Value | For | Sees |
| --- | --- | --- |
| issuer and subject | A request with a valid token | The rows of that account |
| `-` | A request without a valid token | Nothing |
| `*` | Background work, migrations, WebSocket, gRPC, public routes | Everything |

- A superuser ignores policies. For such a login, requests run under the role `modulo_request`. If the backend cannot create that role,
  it does not start.
- Tables in which two accounts meet have no policy, such as approvals. There only the service checks. `WITHOUT_POLICY` in
  `OwnerIsolationTest` lists them with reasons. A new table with an owner fails the build until it has a policy or a reason.
- The search copy of notes has no policy either. Requests can only reach it through a function that checks the owner.

## Secrets

| Data | Protection |
| --- | --- |
| Tokens for other services | AES-256-GCM with `MODULO_REMOTE_CREDENTIAL_KEY`. Without the key they cannot be stored |
| Gmail refresh tokens | AES-GCM with a key made from `MODULO_SECURITY_ENCRYPTION_KEY` |
| Passwords of share links | bcrypt |
| Plugin tokens and grants | Only the hash is stored |
| Notes, plugin state, checkpoints | **Not encrypted.** Use an encrypted disk and encrypted backups |

The secrets in `application.properties` and `docker-compose.yml` are public example values. Never use them on a server.

## Sharing

- **Share link:** anyone with the address can read the note. It can expire, have a password and be revoked. It is not encrypted.
- **Public garden:** see [Knowledge](../features/knowledge.md#public-garden).
- **Encrypted sharing:** the parts exist and are tested, but the app does not show them. Do not call shared or anchored notes
  confidential. Before that is true, metadata on the chain, the plain copy in the database and an independent review have to be solved.
  Revoking protects only new versions. What someone already loaded stays readable for them.

## Other limits

- At most 300 requests a minute from one address, with a burst of 100. Opening the app takes about 55 requests at once.
- Requests to addresses that a user entered go through `SafeHttpFetcher`. It refuses private and local addresses.
- The rules in `policy/` are for an optional Envoy and OPA in front of the backend. The backend does not call them.
