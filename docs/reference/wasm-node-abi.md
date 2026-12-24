---
type: reference
title: "WASM modules and scripts"
description: "The contract for compiled modules in Blueprints, and the sandbox for JavaScript."
tags: ["wasm", "sandbox", "abi", "quickjs"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-def8c21b1433a11f417b5d3f
    resource: repo://backend/src/main/java/com/modulo/blueprint/sandbox/ScriptSandbox.java
  - id: openwiki-source-377025181d91bd11dc983a88
    resource: repo://backend/src/main/java/com/modulo/blueprint/sandbox/WasmScriptSandbox.java
  - id: openwiki-source-982b90301edf92d10ddd3837
    resource: repo://backend/src/main/java/com/modulo/blueprint/wasm/WasmModuleValidator.java
  - id: openwiki-source-f97329a8a977e97099c2de84
    resource: repo://backend/src/main/java/com/modulo/blueprint/wasm/WasmNodeExecutor.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# WASM modules and scripts

## A module

A module is raw WebAssembly. It exports exactly three things and imports nothing, not even WASI:

| Export | Meaning |
| --- | --- |
| `memory` | Shared memory, with a declared maximum of at most 512 pages (32 MiB) |
| `alloc(size: i32) -> i32` | Gives space for the input |
| `execute(ptr: i32, len: i32) -> i64` | Runs. The result is `(pointer << 32) \| length` |

The input is JSON in UTF-8: `{"v": 1, "note": {"title": "…", "content": "…"}}`. Fields may be added later. The output is plain text.
Every run gets a new instance, so nothing has to be freed and nothing is remembered.

The server checks in this order, and the error names the rule: `SIZE` (at most 512 KiB), `PARSE`, `IMPORTS`, `EXPORTS`, `MEMORY_MAX`.

| Limit | Value |
| --- | --- |
| Time | 2 seconds |
| Instructions | 200 million |
| Output | 65,536 characters |

A module that breaks a limit fails the step with `WASM_FAILURE`, and the run with it.

### Writing one

Start from `examples/wasm-nodes/assemblyscript` or `examples/wasm-nodes/rust`. Both set the necessary compiler options. Then attach the
file to a **WASM Module** node. The editor shows its SHA-256, so you can compare it with your build.

The built examples are also test files in `backend/src/test/resources/wasm`. The CI job `wasm-node-examples` builds them again and
compares every byte. If you change an example, commit the new files with it.

## JavaScript

`action.code.execute` runs a function such as:

```js
function(note) { return note.title.toUpperCase(); }
```

The script runs in QuickJS, a JavaScript engine that is itself compiled to WebAssembly. It has no network, no files and no access to
Java. Each run gets a new engine with at most 32 MiB of memory and two seconds.

- `modulo.blueprint.sandbox` accepts only `wasm`. Another value stops the start.
- If the external plugin `script-sandbox` is attached and healthy, scripts run there. If it cannot be reached, they run in the
  backend. An error of the script itself is a result and is not repeated.
- The engine is the library `quickjs4j`. To update it, change its version. Never commit an engine file.
