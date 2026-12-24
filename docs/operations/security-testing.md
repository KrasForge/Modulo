---
type: operations
title: "Security testing"
description: "Which security checks exist, what stops a pull request, and what to do with a finding."
tags: ["security", "gitleaks", "zap", "testing"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-727b56653fd0103b1858eee2
    resource: repo://.gitleaks.toml
  - id: openwiki-source-aa6c70b1bd0004fc9afd9d49
    resource: repo://backend/src/test/java/com/modulo/security/isolation/OwnerIsolationTest.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Security testing

| Check | Where | Stops a pull request |
| --- | --- | --- |
| Secrets in commits | `secret-scanning.yml`, Gitleaks | Yes |
| One account against another | `OwnerIsolationTest`: every route with foreign identifiers, and every table | Yes |
| Sign-in in each profile | `security/profiles` tests | Yes |
| OPA rules | `policy-ci.yml`, or `make policy-ci` | Yes, when `policy/` changes |
| Scan of the running app | `owasp-zap.yml` | No. It runs on pushes and every Sunday |
| Attacks by script | `security-penetration-testing/` | No. By hand |

Report a vulnerability as described in [SECURITY.md](../../SECURITY.md).

## Secrets

```sh
gitleaks detect --config .gitleaks.toml
```

CI looks only at the new commits. A scan of everything also finds the public example secrets of the local stack.

If a real secret was found:

1. Replace it at once. Removing it from Git does not undo that others could read it.
2. Take it out of the code.
3. For a false alarm, add an exception for one path or one exact text to `.gitleaks.toml`.

## Scan with ZAP

A finding of the level High fails the job. Exceptions are in `.github/zap/false-positives.tsv`, each for one rule and one address with a
reason. Known findings of the level Medium come from styles that libraries insert and from pictures of any address. Scan only systems that
belong to you.

## New route or table

- A route must find the owner through `AuthenticatedUserService`, and a foreign record must look like a missing one.
- A table with an owner needs a policy. Otherwise `OwnerIsolationTest` fails.
- A new public route belongs in the [list of the security model](../architecture/security-model.md#routes-without-a-token), with what
  protects it.

`/api/security/testing/*` and the chaos functions are off. Never switch them on on a server.
