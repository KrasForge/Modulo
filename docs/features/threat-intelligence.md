---
type: feature
title: "Threat intelligence"
description: "Records, relationships, inference, the ingest interface and the exchange formats of the threat intelligence pack."
tags: ["threat-intelligence", "stix", "taxii", "ingest"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-0a0ca253e63a52ec49cfc66f
    resource: repo://backend/src/main/java/com/modulo/cti/CtiController.java
  - id: openwiki-source-2475605ee5f5ee91fae2ea0b
    resource: repo://backend/src/main/java/com/modulo/cti/CtiService.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Threat intelligence

The pack **Threat Intelligence Workbench** records actors, identities, infrastructure, malware, indicators, campaigns and victims, and the
work around them: leads, watches, lookups, tasks, transactions and disclosures.

Kinds, fields and allowed relationships are in one file, `shared/cti/cti-taxonomy.v1.json`. After a change run
`python3 scripts/sync-pack-assets.py`.

## Records

- Each kind has a key made from its identifying fields. The same key exists once for an account.
- Harmless spellings such as `evil[.]example` are turned back when stored.
- An edit names the revision it is based on. An old one is refused with `CTI_STALE_REVISION`.
- Every change is in a journal with its source.

## Inference

Some relationships follow from others and are kept up to date:

| Rule | Meaning |
| --- | --- |
| `alias-attribution` | Aliases of one identity share its attribution |
| `rotation-inheritance` | Infrastructure that replaced another inherits its attribution and use |
| `indicator-propagation` | An indicator points to the actor of the thing it is based on |

You cannot delete an inferred relationship. Remove what it follows from.

## Feeding the graph from watches

Scripts and agents send findings to `POST /api/cti/ingest`:

```json
{
  "source": "cron:ct-watch",
  "watch": { "watchType": "certificate-transparency", "target": "*.example.ink", "result": "1 new host" },
  "objects": [
    { "ref": "h", "kind": "infrastructure", "status": "live",
      "attributes": { "infraKind": "blob-host", "value": "cdn7[.]example[.]ink" } }
  ],
  "relationships": [
    { "source": "h", "target": { "kind": "infrastructure", "key": "blob-host:cdn6.example.ink" }, "type": "rotation-of" }
  ]
}
```

- Sending the same batch again changes nothing.
- Lists are joined, and the confidentiality level (TLP) is never lowered.
- If one end of a relationship is unknown, the whole batch fails with `CTI_UNRESOLVED_REFERENCE`.
- At most 1,000 objects and 2,000 relationships in one batch.

From a shell: `python3 tools/modulo_mcp/cti_ingest.py findings.json`, with `MODULO_BASE_URL` and `MODULO_API_TOKEN_FILE`. The MCP server
has `cti_ingest` and `cti_link` for agents.

## Score of an indicator

It starts at its confidence, gains 5 points for each recent sighting up to 20, and halves over time. Addresses lose value fast, and
file hashes slowly. A revoked or expired indicator has 0.

## Automatic lookups

crt.sh, urlscan.io, passive DNS and blockchain explorers can be asked from a record. The server needs access to them. Each lookup is
stored, also a failed one.

## Exchange

| Way | Call |
| --- | --- |
| STIX 2.1 | `GET /api/cti/export/stix`, `POST /api/cti/import/stix` |
| MISP | `GET /api/cti/export/misp` |
| CSV | `POST /api/cti/import/csv` |
| Report for one recipient | `POST /api/cti/disclosures/{id}/capsule` |
| TAXII 2.1 | `/api/taxii2/`, with a token for each partner. Modulo can also subscribe to others |

An export contains nothing above the chosen TLP level, `green` by default. Leads, watches, lookups, tasks and transactions never leave.
Victims are left out unless you ask for them.
