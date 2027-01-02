# Enclave `namespace:*` Scopes, Custody Mapping, Redaction & Offline Export Verifier

- **Change:** `enclave-scopes-verifier`
- **Work Package:** `1.3`
- **Release:** `NOESIS-3205`
- **Stacked Base:** `agent/stack-krasforge-modulo-wave-1-intake-ledger-wal` (PR #200)
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3053 (commit `548b45e`)

## Cross-Repo Responsibility Split

Noesis owns the MCP auth verifier, OTLP custody gate, intake ledger scope projection, and offline export verifier (`src/noesis/mcp/auth.py`, `src/noesis/mcp/tracing.py`, `src/noesis/control/intake.py`, `src/noesis/mcp/server.py`, `src/kb/intake_modes.py`). Modulo interacts with it over mTLS MCP via `NoesisIntakeBridge.java`.

| Req | Enforced in `KrasForge/Noesis#3053` | Enforced in `KrasForge/Modulo` |
| --- | --- | --- |
| **REQ-012** | `auth.py` adds `pdk_nda_airgap` and `personal_vault` to `_RESTRICTED_CUSTODY` and implements `namespace:<enclave>:{read,write}` checks; `tracing.py` maps all 4 Modulo enclaves (`engagement_airgap`, `pdk_nda_airgap`, `personal_vault`, `internal_eng`) to `VALID_CUSTODY_CLASSES` so restricted enclaves never export to remote OTLP | `NoesisIntakeBridge.CANONICAL_ENCLAVES` enumerates all 4 enclaves and `RESTRICTED_CUSTODY_TIERS` disables remote span propagation for `engagement_airgap`, `pdk_nda_airgap`, and `personal_vault` |
| **REQ-013** | `inspect_intake_mode` and `list_intake_modes` return `access_degraded=true` with inaccessible references, links, metadata, artifacts, and data redacted to `{"redacted": true}` | `NoesisIntakeBridge` passes through `access_degraded=true` and redacted payloads verbatim |
| **REQ-014** | `complete`, `promote`, `export_intake_mode`, and `export_modulo_intake_handoff` fail closed with 403 `IntakeAuthorizationError` (`unauthorized`) when lacking read scope for any linked reference; `mcp/server.py` maps `PermissionError` to HTTP 403 `AuthorizationToolError` | `NoesisIntakeBridge` maps HTTP 403 responses and `unauthorized` / `403 forbidden` error envelopes to `BridgeException(HttpStatus.FORBIDDEN, "unauthorized")` |
| **REQ-015** | `verify_intake_mode_export(bundle)` verifies revision contiguity `1..N`, immutable header fields, and SHA-256 chain integrity (`prev_sha256` / `entry_sha256`) for `noesis-intake-session-export-v1` offline with zero network/DB access | `NoesisIntakeBridge` exposes `verify_intake_mode_export` and passes through `noesis-intake-session-export-verification-v1` responses verbatim |
| **REQ-016** | Any byte/field tampering in an exported `noesis-intake-session-export-v1` bundle fails digest verification (`sha256` / `bundle_sha256` / exact key set) with a deterministic `digest_mismatch` error; `kb/intake_modes.py:verify_export` rejects extra keys and emits deterministic error detail | `NoesisEnclaveScopesVerifierTest` asserts pass-through of `valid=false` and deterministic `digest_mismatch` error detail |

## Verification

- `KrasForge/Noesis#3053`: `tests/engine/test_enclave_scopes_verifier.py` (6/6 passed, 16/16 targeted mutants killed = 100.0%).
- `KrasForge/Modulo`: `NoesisEnclaveScopesVerifierTest` validates bridge enclave custody sets, `access_degraded` redaction pass-through, HTTP 403 / `unauthorized` error mapping, and `verify_intake_mode_export` pass-through for `REQ-012`..`REQ-016`.
