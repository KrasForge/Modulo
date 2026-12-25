---
type: feature
title: "Plugins"
description: "The four kinds of plugins, how to write and deploy them, and how releases are trusted."
tags: ["plugins", "grpc", "sandbox", "marketplace"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-7a5e6d443d03eb787778166f
    resource: repo://backend/src/main/java/com/modulo/grpc/PluginAuthInterceptor.java
  - id: openwiki-source-24a996ee2b8c4223fa80c656
    resource: repo://backend/src/main/java/com/modulo/plugin/manager/ExternalPluginHealthMonitor.java
  - id: openwiki-source-522c3f21ac293132c11408e1
    resource: repo://backend/src/main/java/com/modulo/plugin/manager/IsolatedPlugin.java
  - id: openwiki-source-56caa3a43cbdf9812400cb9b
    resource: repo://backend/src/main/java/com/modulo/plugin/submission/PluginValidationService.java
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Plugins

| Kind | Runs in | Written by |
| --- | --- | --- |
| Workspace UI plugin (`plugin_api = "v2"`) | Sandboxed originless browser iframe (`FrameHost.tsx` / `broker.ts`) | This repository |
| JAR | A bubblewrap-isolated worker process next to the backend | First party, uploaded by an administrator |
| External | A container of its own, reached over gRPC (`:9090`) | Anyone |

No plugins run in the backend JVM (`MODULO-INV-05` / `MODULO-206`; see [ADR 0004](../architecture/decisions.md#adr-0004)).
All plugins declare a `plugin_api = "v2"` manifest. External and JAR plugins may mount strictly into the 6 canonical hubs
listed in `backend/src/main/resources/plugin/hubs.json` (`time-tasks`, `inbox`, `work`, `knowledge`, `media`, `life`).
`Settings` is a workspace administration drawer reached only from the account menu and omnibar, never a 7th navbar hub,
and zero plugins can inject root-level navbar tabs.

## Workspace UI plugins (`plugin_api = "v2"` iframe containment)

The bundled UI plugins render inside originless `sandbox="allow-scripts"` browser iframes managed by `FrameHost.tsx` and
`broker.ts`. They hold no direct database credentials, cookies, or parent DOM access; every API call, note read/write,
state namespace access, and outbound host request is mediated against the plugin's `PluginManifestV2` capability grants.

A plugin is a module with one function:

```tsx
const myPlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'my-view', label: 'My View', icon: Newspaper, order: 20, mode: 'research', component: MyView });
  },
};
export default myPlugin;
```

1. Put it in `plugins/builtins/`, or in the `plugins/` folder of its [pack](../architecture/frontend.md#domain-pack-folders).
2. Add name, description and icon to `PLUGINS` in `plugins.ts`.
3. Add `load` and the dependencies to `catalog.ts`.
4. Keep data in `ctx.state()`, never in `localStorage`.
5. Run `npm run inventory:android`.

Besides views, a plugin can add note panels, fences, editor actions and Blueprint nodes. Removing a plugin keeps its data. When you
retire an ID, add its successor to `RETIRED_PLUGIN_REPLACEMENTS`.

## JAR plugins

Each JAR runs in a Java process of its own, inside [bubblewrap](https://github.com/containers/bubblewrap): no network, no environment
variables, nothing of the disk except Java, Modulo's classes and the JAR.

| Limit | Default |
| --- | --- |
| Memory | 384 MB |
| Time for one event | 10 seconds |
| Time to start | 30 seconds |
| Events that wait | 256. New ones are dropped after that |

A plugin that crashes or breaks a limit is killed and gets the status `ERROR`. It stays down until an administrator starts it. It cannot
add nodes, call the backend or publish events.

**Without a working sandbox no JAR plugin starts.** Many clusters forbid the user namespaces that it needs. Do not weaken the container
for it. Use an external plugin.

## External plugins

The contract is in `backend/src/main/proto`, and `plugin-contract/` publishes it as a Maven module.

| Service | Written by | For |
| --- | --- | --- |
| `PluginService` | The plugin | Start, stop, health, `Execute` |
| `PluginHostService` | The backend | Notes and events for the plugin |

Each call to the backend carries `plugin-id` and `plugin-token`. Without them the answer is `UNAUTHENTICATED`. Each method needs a
permission, such as `notes.read`.

Rules for the contract: only add. Never reuse a field number or change its type. An incompatible change gets a new name next to the old
one.

## Deploying external plugins

1. Build an image that serves `PluginService`. The example is `services/script-sandbox-plugin/Dockerfile`, built from the root of the
   repository.
2. Deploy it with the chart `apps/modulo/plugin-chart` in [Oikos](https://github.com/KrasForge/Oikos). The chart sets a user without
   rights, a read-only disk, limits and a closed network.
3. Attach it as an administrator:

   ```sh
   curl -X POST https://MODULO/api/plugins/install-external -H "Authorization: Bearer $TOKEN" \
     -H 'Content-Type: application/json' -d '{"endpoint": "modulo-plugin-script-sandbox:9090", "config": {}}'
   ```

The backend checks a plugin every 30 seconds. After three failures it is marked `ERROR`, and it returns by itself. A plugin that is down
never stops the backend.

Events can also go over NATS. Set `modulo.plugins.broker.enabled=true`. An event can get lost, but never comes twice from the bridge
itself.

## Submitting

Others submit an image, never a JAR: `POST /api/plugins/submissions/image` with `imageReference` and `imageDigest`
(`sha256:` and 64 characters). A tag is not enough, because it can change. An approval deploys nothing. An operator does that.

## Trust Center

The Trust Center keeps the evidence for each release: signature, origin, contents and known vulnerabilities. A missing proof is shown as
missing and never as verified.

- An installation is refused unless the release is verified.
- More permissions need a new consent. There are no automatic updates.
- Only an administrator can verify a publisher. That lasts 365 days.
- `cosign` and `grype` must be installed for the checks. Set `modulo.marketplace.trust.identity-regexp`: the default accepts every signer.
