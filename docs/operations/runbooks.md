---
type: operations
title: "Runbooks"
description: "Steps for a check after a release, accounts, another sign-in provider, failed runs and signing keys."
tags: ["runbooks", "operations", "accounts", "recovery"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-a65f263eaa61628bd5db31fe
    resource: repo://backend/src/main/java/com/modulo/inbox/InboxService.java
  - id: openwiki-source-4b572a23d0dc32412771aab0
    resource: repo://backend/src/main/java/com/modulo/security/AuthenticatedUserService.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Runbooks

For a suspected break-in, use [INCIDENT-RESPONSE.md](../../INCIDENT-RESPONSE.md).

## Check after a release

On the server, `verify-deployment.py` in `Oikos/clusters/netcup-compose` does the main part. By hand:

1. `/health` and `/api/health` answer.
2. `/runtime-config.js` names the right sign-in provider.
3. `/api/notes` without a token gives `401`.
4. After sign-in, create a note, read it and delete it.
5. Edit a note in one tab. It changes in another.
6. A second account sees nothing of the first.

## Sign-in problems

| Problem | Look at |
| --- | --- |
| Endless redirects | The provider must allow `<address>/auth/callback` and `<address>/auth/silent-callback` |
| Sign-in works, the API gives `401` | `iss` and `aud` of the token, and whether the backend reaches the key address |
| `403` | The group `admin` is missing |
| Everything is empty | A new account was made because `sub` changed. See the next section |

To lock someone out, disable the account at the provider. Tokens already given out stay valid until they expire.

## Changing the sign-in provider

Modulo finds an account by `users.oidc_sub`. Keep that value.

1. Let all devices send their waiting edits.
2. Make a backup and read the values: `SELECT id, username, oidc_sub FROM users;`
3. Give each account the same `sub` at the new provider **before** the first sign-in. With Authelia:
   `authelia storage user identifiers add <username> --identifier <oidc_sub>`
4. Change `MODULO_OIDC_ISSUER`, `MODULO_SECURITY_OIDC_ISSUER_URI` and `MODULO_SECURITY_OIDC_JWK_SET_URI`, and restart.
5. Sign in. The notes must be there, and the number of rows in `users` must be the same.
6. Then switch the old provider off.

## Alerts about workflows

| Alert | Do |
| --- | --- |
| Many failures | Open **Executions**, filter by `FAILED` and compare the error classes. Repair the cause before you retry |
| Dead letters | See below |
| Schedules are late | Look for long actions and at the database. One instance works for all |
| Long queue | Look for schedules that start too often |

### A run in `DEAD_LETTER`

1. Open the run and read the error class and the last finished step.
2. Find out what the failed step may already have done outside. With `WORKER_LOST`, assume that it ran.
3. Repair the cause.
4. Retry the run, or start the Blueprint again if its data has expired.

## Cards do not arrive or decisions do not leave

1. Is the reviewer's `sub` in `MODULO_INBOX_REVIEWER_SUBJECT`?
2. Does the token have the scopes? Noesis: `knowledge:read`, `knowledge:reviews:write`. Metron: `metron:read`, `metron:approve`,
   `metron:circuit:reset`.
3. `SigningNotConfigured` means that the key pair is missing.
4. A decision that is stored is delivered again until the source answers. Do not decide twice.

## Changing the signing key

Mount the new pair and restart. Old decisions keep their old key and stay valid. Tell every system that checks the signatures, such as
Praxis and audit-core, the new public key first.

## A plugin has the status `ERROR`

- **JAR plugin:** the log names the limit or the crash. Start it again with `POST /api/plugins/{id}/start`.
- **External plugin:** repair the workload. It comes back by itself.
- An error of `bwrap` means that the system forbids the sandbox. Use an external plugin.
