# Repository operating contract

These rules apply to every agent and contributor working anywhere in this
repository.

## Before changing a subsystem

- Read [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md), and the
  subsystem's page in [docs/](docs/quickstart.md).
- Decisions in the [decision log](docs/architecture/decisions.md) are binding
  until a new entry supersedes them.

## Acceptance

- `mise run check` is the repository acceptance command.
- While iterating, run the smallest relevant test first. Before declaring a
  change complete, run the affected parts of the acceptance command and name any
  gate you skipped.
- A change is complete only when the behavior has run successfully at the right
  layer. The existence of a file or class alone is not acceptance evidence.

## Safety

- Preserve existing user changes and generated evidence. Don't rewrite Git
  history, discard a dirty worktree, push, deploy, rotate credentials, restore,
  or delete persistent state unless the task explicitly authorizes it.
- Never commit tokens, passwords, private keys, recovery material, production
  data, or local `.env` files. Document secret variable names and who holds each
  secret, never secret values.

## Source and generated files

- Edit source files, migrations, deployment definitions and tests.
- Treat these as generated unless a release procedure explicitly says otherwise:
  `frontend/dist`, Maven output, coverage output, caches, virtual environments,
  test results, and everything under `evidence/`. Regenerate
  generated files with their scripts. Don't edit them by hand.

## Invariants

- Backend schema changes are additive, numbered Flyway migrations.
- Frontend feature code consumes the public `@modulo/core` boundary. See
  [CONTRIBUTING.md](CONTRIBUTING.md#architectural-rules).
- Plugin data persists through the plugin state API, not browser storage.
- The docs pages checked by `scripts/verify-*.py` must keep their required
  headings.

<!-- OPENWIKI:START -->

## OpenWiki

This repository has a generated `docs/` evidence index. It is optional just-in-time context, not required startup reading.

- Do not enumerate, preload, or search wikis at task start. Use retrieval when the user asks for it, when unfamiliar architecture or dependency behavior materially affects the task, or when source inspection leaves an important uncertainty. Stop once the question is grounded.
- When those conditions apply and OpenWiki retrieval tools are available, use `openwiki_search` for just-in-time context and `openwiki_read` for the relevant complete sections. If search returns `workspace_required`, ask which listed workspace to use and retry with its ID.
- Use `openwiki_list_workspaces` or `openwiki_list_wikis` when workspace membership itself needs to be discovered.
- If the retrieval tools are unavailable, read `docs/quickstart.md` and follow its links to the relevant pages.
- Treat source code and tests as authoritative. A brief's unknowns and review items are verification gaps, not automatic requirements.
- Prefer the narrowest quiet validation that proves the changed behavior. Preserve complete failure output.

Use the repository's documented maintenance process to refresh generated pages after source changes. Check its configuration and completed runs before relying on automatic updates. Do not hand-edit generated OpenWiki pages unless explicitly asked; prefer updating source code/docs and letting OpenWiki regenerate.

<!-- OPENWIKI:END -->
