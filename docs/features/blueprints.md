---
type: feature
title: "Blueprints"
description: "How an automation is drawn, stored, allowed and executed."
tags: ["blueprints", "automation", "capabilities"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-6f5e02a6c86bf69f4a78bb59
    resource: repo://backend/src/main/java/com/modulo/blueprint/BlueprintRepository.java
  - id: openwiki-source-2422f0359a5d4fbd181538e6
    resource: repo://backend/src/main/java/com/modulo/blueprint/interpreter/BlueprintExecutionContext.java
  - id: openwiki-source-070b3d7dc78028676a158642
    resource: repo://backend/src/main/java/com/modulo/blueprint/interpreter/BlueprintGraphRunner.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Blueprints

A Blueprint is a graph of nodes. A trigger starts it, and actions follow. Open **Blueprints** in the workspace to draw one.

## Drawing

- White diamonds decide the order. Coloured circles carry values.
- A connection goes from an output to an input of a fitting type. The editor refuses others and says why.
- **Test Run** only colours the paths that can be reached. Nothing runs, and conditions are not evaluated.
- **Debug** colours what the last real run did.

## Allowing

1. When you save, the server lists the capabilities that the nodes need. All of them start as not granted.
2. The editor asks you for each one.
3. Before each node the server checks again. A node without its capability is skipped with `CAPABILITY_DENIED`, and the run goes on.

A Blueprint also has a level:

| Level | Effect |
| --- | --- |
| `MANUAL` | Only starts when you start it |
| `SUPERVISED` | Default. Triggers are active |
| `AUTONOMOUS` | Says that running by itself is intended |

No level grants a capability or removes an approval.

## Storage

A Blueprint is JSON: nodes, edges and metadata. It is stored in `plugin_registry` with the runtime `BLUEPRINT`. Names are unique for
each owner. The server refuses more than 1 MiB, 1,000 nodes or 5,000 edges with `INVALID_BLUEPRINT_IR`.

Nodes are stored as type and version. If the pins of a node change, give it a new version, so that old Blueprints keep working.

| Call | Does |
| --- | --- |
| `GET`, `POST /api/blueprints` | List, create |
| `GET`, `PUT`, `DELETE /api/blueprints/{name}` | Read, replace, delete. Runs are kept |
| `GET`, `POST /api/blueprints/{name}/permissions` | Show and grant capabilities |
| `GET /api/blueprints/{name}/executions` | Last runs |
| `POST /api/blueprints/{name}/run` | Start by hand, with `confirmed: true` and a note of your own |

## Running

`BlueprintInterpreterService` registers the triggers of every active Blueprint that has an owner. `BlueprintGraphRunner` walks the
graph, and `BuiltInNodeExecutor` hands each node to the class of its family.

- Triggers on notes and links fire only for notes of the owner.
- A run stops with `LOOP_GUARD` after 100 steps.
- Each step is stored before it runs. See [Workflows and approvals](workflows-and-approvals.md).

The example `examples/blueprints/approval-request.json` asks a person every week. A test and the build of the frontend read it.
