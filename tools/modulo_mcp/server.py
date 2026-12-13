"""MCP tools for authenticated Modulo plugin-state entries.

Tools are partitioned by scope (MODULO-03). ``MODULO_MCP_SCOPES`` lists the granted scopes,
comma-separated; the default is ``read,stage_draft``:

- ``read``: search and read notes, records, PARA tasks and the CTI knowledge base.
- ``stage_draft``: propose changes. Each proposal is stored in the owner's ``agent-proposals``
  namespace with the version of its target, synced to every client, and applied only when the
  owner accepts it in the Approvals inbox and the target has not changed since.
- ``write``: change notes, records, tasks and CTI records directly. Grant it only to tools you
  trust to write without review.
"""
from __future__ import annotations

import os
from typing import Any, Literal

try:
    from .client import ModuloClient
except ImportError:  # Direct stdio invocation from .mcp.json.
    from client import ModuloClient

from fastmcp import FastMCP

mcp = FastMCP("modulo-workspace")

SCOPES = frozenset({"read", "stage_draft", "write"})


def granted_scopes(raw: str | None = None) -> frozenset[str]:
    value = os.environ.get("MODULO_MCP_SCOPES", "read,stage_draft") if raw is None else raw
    scopes = frozenset(scope.strip() for scope in value.split(",") if scope.strip())
    unknown = scopes - SCOPES
    if unknown:
        raise SystemExit(f"MODULO_MCP_SCOPES: unknown scope(s) {', '.join(sorted(unknown))}; use read, stage_draft, write")
    return scopes


GRANTED = granted_scopes()
TOOL_SCOPES: dict[str, str] = {}
REGISTERED: set[str] = set()


def tool(scope: str):
    """Register the function as an MCP tool only when its scope is granted."""
    def register(function):
        TOOL_SCOPES[function.__name__] = scope
        if scope in GRANTED:
            REGISTERED.add(function.__name__)
            mcp.tool()(function)
        return function
    return register


@tool("read")
def list_installed_plugins() -> dict:
    """List account-recorded plugin installations and enabled status. Built-in defaults may be absent until saved."""
    return ModuloClient().installed_plugins()


@tool("read")
def list_plugin_records(plugin_id: str, cursor: str | None = None, limit: int = 100) -> dict:
    """Inspect a storage namespace, not necessarily its UI plugin ID. Life/PARA/Tasks is workspace-para, key data, value.tasks. Use nextCursor for the next page."""
    return ModuloClient().list_records(plugin_id, cursor, limit)


@tool("read")
def get_plugin_record(plugin_id: str, key: str) -> dict:
    """Read one plugin-state record, including its schema and version, before adding an entry."""
    return ModuloClient().get_record(plugin_id, key)


@tool("read")
def list_workspace_records(namespace: str, cursor: str | None = None, limit: int = 100) -> dict:
    """Read shared workspace data. Life/PARA/Tasks uses namespace='para', key='data', value.tasks. UI plugin IDs such as para-tasks do not own these records."""
    return ModuloClient().list_workspace_records(namespace, cursor, limit)


@tool("read")
def get_workspace_record(namespace: str, key: str = "data") -> dict:
    """Read shared workspace data, e.g. namespace='para' for Life/PARA tasks, projects, areas and resources. Includes schema and optimistic version."""
    return ModuloClient().get_workspace_record(namespace, key)


@tool("write")
def register_plugin_schema(plugin_id: str, schema_id: str, schema: dict[str, Any],
                           schema_version: int = 1) -> str:
    """Register an immutable custom schema in a plugin namespace before creating its first record."""
    ModuloClient().register_schema(plugin_id, schema_id, schema, schema_version)
    return "Schema registered"


@tool("write")
def create_plugin_record(plugin_id: str, key: str, schema_id: str, value: Any,
                         schema_version: int = 1) -> dict:
    """Create a native plugin-state record with an existing registered schema. Fails if the key exists."""
    return ModuloClient().create_record(plugin_id, key, schema_id, value, schema_version)


@tool("write")
def append_plugin_entry(plugin_id: str, key: str, array_path: str, entry: Any,
                        expected_version: int | None = None) -> dict:
    """Append to an existing plugin record's JSON array (e.g. /data/records); preserves schema and rejects concurrent changes."""
    return ModuloClient().append_entry(plugin_id, key, array_path, entry, expected_version)


@tool("write")
def update_para_task_status(task_id: str, status: Literal["Next", "Waiting", "Done"],
                            expected_version: int) -> dict:
    """Update exactly one Life/PARA task status. Read the workspace record first and pass its version; concurrent changes are rejected."""
    return ModuloClient().update_para_task_status(task_id, status, expected_version)


@tool("write")
def create_note(title: str, content: str = "", tags: list[str] | None = None) -> dict:
    """Create a native Notes plugin entry with Markdown content and optional tags."""
    return ModuloClient().create_note(title, content, tags)


@tool("read")
def cti_search(query: str | None = None, kind: str | None = None, view: str | None = None, limit: int = 25) -> dict:
    """Search the CTI knowledge base before deriving anything: 'what do we know about X?'. kind is one of actor, identity, infrastructure, malware, indicator, campaign, victim, lead, watch, enrichment, disclosure. view is a saved queue: live-c2, open-leads, stale-leads, unattributed-identities, expiring-indicators, unhealthy-watches, unnotified-victims. Defanged values (evil[.]com) match."""
    return ModuloClient().cti_search(query, kind, view, limit)


@tool("read")
def cti_get(object_id: str) -> dict:
    """Read one CTI record with all relationships (the far end summarized) and its change history."""
    return ModuloClient().cti_get(object_id)


@tool("write")
def cti_ingest(batch: dict[str, Any]) -> dict:
    """Record findings as CTI records. batch = {source, objects:[{ref, kind, name?, status?, tlp?, confidence?, attributes, labels?, firstSeen?, lastSeen?}], relationships:[{source, target, type}], sightings?:[{target, firstSeen?, lastSeen?, count?, where?, observed?}], watch?:{watchType, target, result}}. Endpoints are batch refs, record ids, or {kind, key} natural keys such as {"kind":"actor","key":"tronzitveca"} or {"kind":"identity","key":"handle:apollo1030109"}. Idempotent: re-sending changes nothing; lists are unioned and TLP is never lowered."""
    return ModuloClient().cti_ingest(batch)


@tool("write")
def cti_link(source_id: str, target_id: str, relationship_type: str, confidence: int | None = None,
             description: str | None = None) -> dict:
    """Link two existing CTI records with a typed STIX-style relationship such as attributed-to, alias-of, uses, communicates-with, resolves-to, rotation-of, hosts, drops, indicates, based-on, part-of, targets, concerns, enriches or related-to."""
    return ModuloClient().cti_link(source_id, target_id, relationship_type, confidence, description)


@tool("read")
def cti_changes(since: str | None = None, limit: int = 100) -> dict:
    """What changed in the CTI knowledge base since an ISO-8601 time."""
    return ModuloClient().cti_changes(since, limit)


@tool("read")
def cti_summary() -> dict:
    """CTI overview: counts per kind, live C2, open and stale leads, unattributed identities, unhealthy watches and recent changes."""
    return ModuloClient().cti_summary()


@tool("read")
def cti_graph(focus: str | None = None, depth: int = 2) -> dict:
    """The typed neighbourhood of a CTI record (or the recent overview) as nodes and edges."""
    return ModuloClient().cti_graph(focus, depth)


@tool("write")
def cti_enrich(object_id: str, provider: str, force: bool = False) -> dict:
    """Run a one-click OSINT lookup on a CTI record: provider crt.sh (domains), urlscan (domains, IPs, URLs), passive-dns (domains, IPs) or blockchain-explorer (TRON, Bitcoin, Ethereum wallets). The lookup is logged and discovered hostnames/resolutions are linked. A repeat within 10 minutes returns the logged result unless force is true."""
    return ModuloClient().cti_enrich(object_id, provider, force)


@tool("write")
def cti_add_sighting(object_id: str, where: str = "", count: int = 1, first_seen: str | None = None,
                     last_seen: str | None = None, observed: list[str] | None = None) -> dict:
    """Record that a CTI record (indicator, infrastructure, malware, identity, actor, campaign) was seen, and where. Sightings drive indicator scores, which decay without them."""
    return ModuloClient().cti_add_sighting(object_id, where, count, first_seen, last_seen, observed)


@tool("write")
def cti_add_note(object_id: str, body: str, opinion: str | None = None, tlp: str | None = None) -> dict:
    """Attach an analyst note to a CTI record, or an opinion (strongly-disagree … strongly-agree) when opinion is given."""
    return ModuloClient().cti_add_note(object_id, body, opinion, tlp)


# ── read: notes ──────────────────────────────────────────────────────────────

@tool("read")
def search_notes(query: str) -> dict:
    """Search the owner's notes by text; returns ids, titles, tags and versions to cite or propose against."""
    return ModuloClient().search_notes(query)


@tool("read")
def get_note(note_id: int) -> dict:
    """Read one note with its content and version. Pass the version as base_version when proposing an edit."""
    return ModuloClient().get_note(note_id)


# ── stage_draft: proposals the owner reviews ─────────────────────────────────

@tool("stage_draft")
def propose_note(title: str, summary: str, content: str = "", tags: list[str] | None = None) -> dict:
    """Propose a new note. Nothing is created until the owner accepts the proposal in the Approvals inbox."""
    return ModuloClient().propose({"kind": "note_create", "summary": summary, "agent": _agent(),
                                   "payload": {"title": title, "content": content, "tags": tags or []}})


@tool("stage_draft")
def propose_note_edit(note_id: int, summary: str, base_version: int, title: str | None = None,
                      content: str | None = None, tags: list[str] | None = None) -> dict:
    """Propose an edit to a note read at base_version. If the note changes before the owner accepts, the proposal becomes a conflict instead of overwriting it."""
    payload: dict[str, Any] = {}
    if title is not None:
        payload["title"] = title
    if content is not None:
        payload["content"] = content
    if tags is not None:
        payload["tags"] = tags
    return ModuloClient().propose({"kind": "note_update", "target": {"noteId": note_id}, "baseVersion": base_version,
                                   "summary": summary, "agent": _agent(), "payload": payload})


@tool("stage_draft")
def propose_record(namespace: str, key: str, schema_id: str, value: Any, summary: str, schema_version: int = 1) -> dict:
    """Propose a new plugin-state record. It is created on acceptance only if the key is still free."""
    return ModuloClient().propose({"kind": "record_create", "summary": summary, "agent": _agent(),
                                   "target": {"namespace": namespace, "key": key, "schemaId": schema_id,
                                              "schemaVersion": schema_version},
                                   "payload": {"value": value}})


@tool("stage_draft")
def propose_record_append(namespace: str, key: str, array_path: str, entry: Any, summary: str,
                          base_version: int | None = None) -> dict:
    """Propose appending an entry to an array (JSON Pointer such as /data/records) in an existing record. Without base_version the record's current version is used."""
    body: dict[str, Any] = {"kind": "record_append", "summary": summary, "agent": _agent(),
                            "target": {"namespace": namespace, "key": key},
                            "payload": {"arrayPath": array_path, "entry": entry}}
    if base_version is not None:
        body["baseVersion"] = base_version
    return ModuloClient().propose(body)


@tool("stage_draft")
def propose_record_replace(namespace: str, key: str, value: Any, summary: str, base_version: int) -> dict:
    """Propose replacing a record read at base_version with value (same schema)."""
    return ModuloClient().propose({"kind": "record_put", "summary": summary, "agent": _agent(),
                                   "target": {"namespace": namespace, "key": key}, "baseVersion": base_version,
                                   "payload": {"value": value}})


@tool("stage_draft")
def propose_task_status(task_id: str, status: Literal["Next", "Waiting", "Done"], summary: str,
                        base_version: int | None = None) -> dict:
    """Propose a Life/PARA task status change, applied on acceptance only if the tasks are unchanged."""
    body: dict[str, Any] = {"kind": "task_status", "summary": summary, "agent": _agent(),
                            "target": {"taskId": task_id}, "payload": {"status": status}}
    if base_version is not None:
        body["baseVersion"] = base_version
    return ModuloClient().propose(body)


@tool("stage_draft")
def list_proposals(status: Literal["pending", "applied", "rejected", "conflict"] | None = "pending") -> dict:
    """List your proposals and what the owner decided (conflicts carry the reason)."""
    return ModuloClient().list_proposals(status)


def _agent() -> str:
    return os.environ.get("MODULO_MCP_AGENT", "modulo-mcp")[:120] or "modulo-mcp"


if __name__ == "__main__":
    mcp.run()
