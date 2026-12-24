---
type: integration
title: "Integrations"
description: "How Modulo talks to Noesis, Praxis, Metron, Gmail, banks, the blockchain and IPFS, and how each is set up."
tags: ["integrations", "noesis", "praxis", "metron", "banking"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-67f06b329698242dce708522
    resource: repo://backend/src/main/java/com/modulo/integrations/metron/LedgerService.java
  - id: openwiki-source-11656ded7ac3eb94e7b67739
    resource: repo://backend/src/main/java/com/modulo/integrations/noesis/NoesisIntakeBridge.java
  - id: openwiki-source-b8eb7b2adc3a46fec1d965a3
    resource: repo://backend/src/main/java/com/modulo/integrations/praxis/PraxisIdentity.java
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Integrations

All of these are off until you configure them. The browser never gets the token of another system. The names of all settings are in
[Configuration](../reference/configuration.md#integrations).

## Noesis

| Use | Access |
| --- | --- |
| **Information Intake**: the ten ways of working with information | A token for each user |
| Cards in the [inbox](inbox.md) and [evidence](knowledge.md#evidence-for-claims) | One token of Modulo, for the reviewer account |
| Daily brief and research nodes | `noesis.api-key` |

For Information Intake, set `NOESIS_INTAKE_MCP_URL` and a file with the tokens in `NOESIS_INTAKE_CREDENTIALS_FILE`:

```json
{"1":{"token":"the-token-of-user-1"}}
```

The key is the account number in Modulo. The file must be readable only by its owner (`chmod 600`), otherwise the answer is
`NOESIS_CREDENTIALS_INSECURE`. Modulo chooses the token by the signed-in user and never by a value in the request.

Noesis keeps the sources, sessions and decisions. Modulo keeps your notes and the links to them. Before each change, Modulo stores the
request with its key, so a repetition after a lost answer creates nothing twice.

## Praxis

Praxis runs tasks. **Praxis Tasks** starts and follows them.

1. In Praxis, add a client `modulo` with `delegate = true` and the roles `submit`, `read`, `control`, `approve` and `publish`.
2. In Modulo, set `MODULO_PRAXIS_ENABLED=true`, `MODULO_PRAXIS_URL` and the files for the CA, the certificate, the key and the token.
3. For signed decisions, add Modulo's public key to `decision_signers` in Praxis.

- Modulo tells Praxis who acts with `X-Praxis-On-Behalf-Of: user-<account number>`. It takes this from the session, and no request can
  change it.
- You reach only tasks that you submitted. Another person's task and a missing one both give `404`.
- A background reader follows each task. It stores the event and its position together, so a crash loses nothing and repeats nothing.
- With the integration on, a missing or invalid file stops the start. The token file is read again when it changes. A certificate needs a
  restart.
- To publish a result, name the files it must contain. Otherwise Modulo refuses with `contract_required`.

`scripts/praxis-host-it.sh` tests against a real Praxis.

## Metron

Metron's cards arrive in the [inbox](inbox.md). In addition, the **Bank ledger** tab shows the published table `personal_ledger`: the last
twelve months, the fifteen largest recipients and the last fifty bookings. It is read-only, and Modulo stores nothing of it.

A Metron belongs to one person. So `MODULO_LEDGER_OWNER_SUBJECT` names the one account that sees it. Everyone else gets `404`. The token
needs only `metron:read`. `scripts/inbox-upstreams-it.sh` tests against real servers.

## Chora in the browser

The **Simulations** plugin runs [Chora](https://github.com/KrasForge/Chora), a deterministic simulator, inside the page. Nothing is sent to
a server.

- **Model:** draw stocks, flows and parameters, or add them with the form. Chora says what it read and what it had to guess. You can
  correct the model as text. The drawing is saved with the workspace.
- **Recordings:** open a Chora buffer (`chora.viewport-v1`), the writes of a Laplace recording
  (`{"writes": [{"addr", "len", "answer"}]}`, where `answer` is what `watch_last_write` said), or Praxis events as JSON lines. A Praxis
  task can also be followed live by its process id.

Every picture has a table with the same data and works with the keyboard. Without WebGL2 you see the table.

The engine is in `frontend/src/vendor/chora`. `pin.json` holds its commit and the SHA-256 of each file. To update it, build
`web/chora.wasm` in a Chora checkout and run `node scripts/vendorChora.mjs <checkout>` in `frontend`.

WebAssembly needs `'wasm-unsafe-eval'` in `script-src`. That permits compiling WebAssembly, not running JavaScript from text. The app sets
no headers for cross-origin isolation, because they would block sign-in frames and pictures from other sites.

## Gmail newsletters

Each user can connect a mailbox read-only. Set `MODULO_GMAIL_CLIENT_ID` and `MODULO_GMAIL_CLIENT_SECRET`, and enter
`<address>/api/public/gmail/callback` as redirect address at Google. Then open **Newsletter Inbox → Connect Google account** and save a
search such as `label:newsletters newer_than:30d`. Disconnecting deletes the access and keeps what was imported.

## Banks

[Enable Banking](https://enablebanking.com) gives read access to accounts. Modulo never sees the bank login.

1. Make a key and register an application there, with the redirect address of your server.
2. Set `MODULO_ENABLEBANKING_APP_ID`, `MODULO_ENABLEBANKING_PRIVATE_KEY_FILE` and `MODULO_ENABLEBANKING_REDIRECT_URL`.
3. Open **Net worth → Bank connections → Connect bank**.

The server keeps only which account belongs to whom. Bookings are in the state of the finance plugin. The bank's consent usually ends after
180 days. Importing statements works without all this.

## Blockchain and IPFS

Modulo can write the hash of a note to a contract and put a note on IPFS. That proves one version and is no history.

**The default key is a public test key.** Set `BLOCKCHAIN_PRIVATE_KEY` and the contract addresses before you use a real network. IPFS and
the chain are public, and nothing there can be deleted. For a local chain, use `npm run node` and `npm run deploy:local` in
`smart-contracts/`.

## Services by address

Feeds, web pages, calendars, ntfy, PDF tools and lookups run on the server under `/api/remote`. They refuse private addresses.
`MODULO_REMOTE_ALLOW_PRIVATE_NETWORKS=true` allows them, and then every signed-in user can make the server call your network.

## Attachments

Files are in `MODULO_UPLOAD_DIR`. The default is a temporary directory, so set a lasting one and back it up with the database. Older
versions could use Azure storage. Such an attachment now answers `410 Gone`. Download it with the older version and upload it again.
