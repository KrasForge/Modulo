# Releases and supply chain

This page is for maintainers and operators.

## How Modulo is built and released today

There is no automated release pipeline. Container images are built from a
checkout on the host that runs them and deployed by digest or tag there (see
[Deployment](deployment.md)). Nothing is published to a container registry and
no GitHub releases are created automatically.

What CI checks on every pull request:

| Check | Workflow | Output |
|-------|----------|--------|
| Validation | [`ci.yml`](../../.github/workflows/ci.yml) | `Required checks` status |
| Image build | [`docker-build.yml`](../../.github/workflows/docker-build.yml) | Backend and frontend images build; nothing is pushed |
| Multi-architecture build | [`multiarch-build.yml`](../../.github/workflows/multiarch-build.yml) | amd64 and arm64 builds; nothing is pushed |
| Secrets | [`secret-scanning.yml`](../../.github/workflows/secret-scanning.yml) | gitleaks over the change |

## Removed automation

Until December 2026 the repository also had `signed-production.yml` (built,
signed with cosign and pushed images to `ghcr.io`, then promoted them through a
`production` environment) and `release-please.yml` (release PRs, tags and
GitHub releases with JARs and SBOMs). Neither was used by a real deployment, so
both were removed. To bring them back, restore the two files and the previous
version of this page from commit `6f657625`:

```sh
git show 6f657625:.github/workflows/signed-production.yml
git show 6f657625:.github/workflows/release-please.yml
git show 6f657625:docs/operations/releases-and-supply-chain.md
```
