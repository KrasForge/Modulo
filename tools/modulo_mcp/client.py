"""Authenticated client for Modulo's owner-scoped plugin-state API."""
from __future__ import annotations

import fcntl
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


# A bulk ingest of up to 1,000 objects runs inference server-side before it answers, so the
# default has to clear that; MODULO_HTTP_TIMEOUT raises it further for very large batches.
TIMEOUT = max(5, int(os.environ.get("MODULO_HTTP_TIMEOUT", "60")))


class ModuloError(RuntimeError):
    """A request failed without exposing the access token."""


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


class ModuloClient:
    def __init__(self, base_url: str | None = None, token: str | None = None):
        self.base_url = (base_url or os.environ.get("MODULO_BASE_URL", "http://localhost:8080")).rstrip("/")
        parsed = urlsplit(self.base_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
            raise ModuloError("MODULO_BASE_URL must be an HTTP(S) origin without credentials or a path")
        # RFC 6761 reserves .localhost for loopback, so a name like modulo.localhost never
        # leaves the machine and plain HTTP to it is as safe as to localhost itself.
        if not self._private_channel(self.base_url):
            raise ModuloError("Use HTTPS when MODULO_BASE_URL is not localhost")
        self.token = token
        self.opener = build_opener(_NoRedirects())

    @staticmethod
    def _private_channel(url: Any) -> bool:
        parsed = urlsplit(url) if isinstance(url, str) else urlsplit("")
        host = parsed.hostname or ""
        return bool(host) and (parsed.scheme == "https" or parsed.scheme == "http" and (
            host in ("localhost", "127.0.0.1", "::1") or host.endswith(".localhost")))

    def _json(self, url: str) -> dict[str, Any]:
        try:
            with self.opener.open(url, timeout=TIMEOUT) as response:
                value = json.load(response)
        except (OSError, ValueError):  # HTTPError and URLError are OSErrors
            raise ModuloError(f"No sign-in settings at {url}") from None
        if not isinstance(value, dict):
            raise ModuloError(f"No sign-in settings at {url}")
        return value

    def sign_in(self) -> dict[str, str]:
        """Where this server's accounts sign in: published by Modulo, completed by the provider's discovery document."""
        issuer, published = os.environ.get("MODULO_OIDC_ISSUER"), {}
        if not issuer:
            published = self._json(self.base_url + "/runtime-config.json")
            issuer = published.get("oidcIssuer")
        if not self._private_channel(issuer):
            raise ModuloError("Modulo named no HTTPS sign-in service; set MODULO_OIDC_ISSUER")
        provider = self._json(issuer + "/.well-known/openid-configuration")
        endpoints = {name: provider.get(name) for name in ("authorization_endpoint", "token_endpoint")}
        if provider.get("issuer") != issuer or not all(map(self._private_channel, endpoints.values())):
            raise ModuloError("The sign-in service does not match the address Modulo named")
        return {**endpoints, "client_id": published.get("oidcClientId") or "modulo-frontend",
                "audience": published.get("oidcAudience") or "modulo-api"}

    def _token(self) -> str:
        token = self.token or os.environ.get("MODULO_API_TOKEN", "")
        token_file = os.environ.get("MODULO_API_TOKEN_FILE")
        if not token and token_file:
            token = Path(token_file).read_text(encoding="utf-8").strip()
        if not token or "\n" in token or "\r" in token:
            raise ModuloError("Set MODULO_API_TOKEN or MODULO_API_TOKEN_FILE to a valid access token")
        return token

    @staticmethod
    def _replace_secret(path: Path, value: str) -> None:
        if not value or "\n" in value or "\r" in value:
            raise ModuloError("The identity provider returned an invalid token")
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                             prefix=f".{path.name}.", delete=False) as file:
                temporary = Path(file.name)
                os.fchmod(file.fileno(), 0o600)
                file.write(value + "\n")
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    def _refresh_token(self, attempted_token: str) -> bool:
        access_file = os.environ.get("MODULO_API_TOKEN_FILE")
        refresh_file = os.environ.get("MODULO_OIDC_REFRESH_TOKEN_FILE")
        if self.token or os.environ.get("MODULO_API_TOKEN") or not access_file or not refresh_file:
            return False
        access_path, refresh_path = Path(access_file), Path(refresh_file)
        if not access_path.is_file() or not refresh_path.is_file():
            return False
        lock_path = access_path.with_name(access_path.name + ".lock")
        with lock_path.open("a+") as lock:
            os.fchmod(lock.fileno(), 0o600)
            fcntl.flock(lock, fcntl.LOCK_EX)
            if access_path.read_text(encoding="utf-8").strip() != attempted_token:
                return True  # Another MCP process already refreshed it.
            refresh = refresh_path.read_text(encoding="utf-8").strip()
            if not refresh:
                return False
            sign_in = self.sign_in()
            body = urlencode({"grant_type": "refresh_token", "client_id": sign_in["client_id"],
                              "refresh_token": refresh}).encode("ascii")
            request = Request(sign_in["token_endpoint"],
                              data=body, headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
            try:
                with self.opener.open(request, timeout=TIMEOUT) as response:
                    renewed = json.load(response)
            except HTTPError as error:
                with error:
                    raise ModuloError(f"Modulo session refresh failed ({error.code}); sign in again") from None
            except (URLError, ValueError, UnicodeError):
                raise ModuloError("Modulo session refresh failed; sign in again") from None
            access = renewed.get("access_token") if isinstance(renewed, dict) else None
            next_refresh = renewed.get("refresh_token") if isinstance(renewed, dict) else None
            if not isinstance(access, str) or not isinstance(next_refresh, str):
                raise ModuloError("Modulo session refresh returned no tokens; sign in again")
            # Write the rotated refresh token first. An interrupted update can then
            # still renew the old access token on the next request.
            self._replace_secret(refresh_path, next_refresh)
            self._replace_secret(access_path, access)
            return True

    @staticmethod
    def _segment(value: str, name: str) -> str:
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}", value):
            raise ModuloError(f"Invalid {name}")
        return quote(value, safe="")

    def register_schema(self, plugin_id: str, schema_id: str, schema: dict[str, Any], schema_version: int = 1) -> None:
        if not isinstance(schema, dict) or not schema_id or len(schema_id) > 256 or schema_id.startswith("modulo.") or not isinstance(schema_version, int) or schema_version < 1:
            raise ModuloError("A valid custom schema ID, version, and object definition are required")
        path = ("/api/workspaces/personal/plugin-state-schemas/"
                f"{self._segment(plugin_id, 'plugin ID')}/{quote(schema_id, safe='')}/{schema_version}")
        self._request(path, "PUT", schema)

    def _request(self, path: str, method: str = "GET", body: Any = None) -> Any:
        data = None if body is None else json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        for attempt in range(2):
            token = self._token()
            headers = {"Accept": "application/json", "Authorization": f"Bearer {token}"}
            if data is not None:
                headers["Content-Type"] = "application/json"
            request = Request(self.base_url + path, data=data, headers=headers, method=method)
            try:
                with self.opener.open(request, timeout=TIMEOUT) as response:
                    payload = response.read()
                    return json.loads(payload) if payload else None
            except HTTPError as error:
                with error:
                    try:
                        detail = json.loads(error.read())
                        code = detail.get("code") if isinstance(detail, dict) else None
                    except (ValueError, UnicodeError):
                        code = None
                if error.code == 401 and attempt == 0 and self._refresh_token(token):
                    continue
                raise ModuloError(f"Modulo API {error.code}: {code or error.reason}") from None
            except URLError as error:
                raise ModuloError(f"Modulo API unavailable: {error.reason}") from None
        raise ModuloError("Modulo API authentication failed after refresh")

    def _state_path(self, plugin_id: str, key: str | None = None) -> str:
        path = f"/api/workspaces/personal/plugin-state/{self._segment(plugin_id, 'plugin ID')}"
        return path if key is None else f"{path}/{self._segment(key, 'record key')}"

    def list_records(self, plugin_id: str, cursor: str | None = None, limit: int = 100) -> dict[str, Any]:
        if type(limit) is not int or not 1 <= limit <= 200:
            raise ModuloError("limit must be between 1 and 200")
        params = {"limit": limit}
        if cursor:
            params["cursor"] = self._segment(cursor, "cursor")
        return self._request(f"{self._state_path(plugin_id)}?{urlencode(params)}")

    def list_workspace_records(self, namespace: str, cursor: str | None = None, limit: int = 100) -> dict[str, Any]:
        """Read a shared app family, e.g. Life/PARA uses namespace para."""
        self._segment(namespace, "workspace namespace")
        return self.list_records("workspace-" + namespace, cursor, limit)

    def get_workspace_record(self, namespace: str, key: str = "data") -> dict[str, Any]:
        """Read the same workspace-prefixed namespace used by Modulo's UI."""
        self._segment(namespace, "workspace namespace")
        return self.get_record("workspace-" + namespace, key)

    def get_record(self, plugin_id: str, key: str) -> dict[str, Any]:
        return self._request(self._state_path(plugin_id, key))

    def create_record(self, plugin_id: str, key: str, schema_id: str, value: Any, schema_version: int = 1) -> dict[str, Any]:
        if not schema_id or len(schema_id) > 256 or type(schema_version) is not int or schema_version < 1:
            raise ModuloError("A valid schema ID and positive schema version are required")
        return self._request(self._state_path(plugin_id, key), "PUT", {
            "expectedVersion": 0, "schemaId": schema_id, "schemaVersion": schema_version, "value": value,
        })

    def append_entry(self, plugin_id: str, key: str, array_path: str, entry: Any, expected_version: int | None = None) -> dict[str, Any]:
        record = self.get_record(plugin_id, key)
        if expected_version is not None and record["version"] != expected_version:
            raise ModuloError(f"Record changed: expected version {expected_version}, current version {record['version']}")
        if array_path != "" and not array_path.startswith("/"):
            raise ModuloError("array_path must be a JSON Pointer, such as /data/records")
        value = record["value"]
        target = value
        for raw in array_path.split("/")[1:] if array_path else []:
            part = raw.replace("~1", "/").replace("~0", "~")
            if isinstance(target, dict) and part in target:
                target = target[part]
            elif isinstance(target, list) and part.isdigit() and int(part) < len(target):
                target = target[int(part)]
            else:
                raise ModuloError(f"Array path does not exist: {array_path}")
        if not isinstance(target, list):
            raise ModuloError(f"Array path is not a list: {array_path}")
        target.append(entry)
        return self._request(self._state_path(plugin_id, key), "PUT", {
            "expectedVersion": record["version"], "schemaId": record["schemaId"],
            "schemaVersion": record["schemaVersion"], "value": value,
        })

    def update_para_task_status(self, task_id: str, status: str, expected_version: int) -> dict[str, Any]:
        """Change one Life/PARA task with the version seen by the caller."""
        if not isinstance(task_id, str) or not task_id.strip() or len(task_id) > 256:
            raise ModuloError("A valid task ID is required")
        if status not in ("Next", "Waiting", "Done"):
            raise ModuloError("status must be Next, Waiting, or Done")
        if type(expected_version) is not int or expected_version < 1:
            raise ModuloError("expected_version must be a positive integer")

        record = self.get_workspace_record("para")
        if record.get("version") != expected_version:
            raise ModuloError(
                f"Record changed: expected version {expected_version}, current version {record.get('version')}"
            )
        if record.get("schemaId") != "modulo.workspace.para" or record.get("schemaVersion") != 1:
            raise ModuloError("Unexpected Life/PARA record schema")
        value = record.get("value")
        tasks = value.get("tasks") if isinstance(value, dict) else None
        if not isinstance(tasks, list):
            raise ModuloError("Life/PARA tasks are missing")
        matches = [task for task in tasks if isinstance(task, dict) and task.get("id") == task_id]
        if len(matches) != 1:
            raise ModuloError("Task ID must match exactly one Life/PARA task")
        task = matches[0]
        previous_status = task.get("status")
        if previous_status not in ("Next", "Waiting", "Done"):
            raise ModuloError("Task has an unsupported current status")
        if previous_status == status:
            return {"taskId": task_id, "title": task.get("title"), "previousStatus": previous_status,
                    "status": status, "recordVersion": expected_version, "changed": False}

        task["status"] = status
        updated = self._request(self._state_path("workspace-para", "data"), "PUT", {
            "expectedVersion": expected_version, "schemaId": record["schemaId"],
            "schemaVersion": record["schemaVersion"], "value": value,
        })
        return {"taskId": task_id, "title": task.get("title"), "previousStatus": previous_status,
                "status": status, "recordVersion": updated["version"], "changed": True}

    def installed_plugins(self) -> dict[str, Any]:
        try:
            record = self.get_record("workspace-settings", "installed")
        except ModuloError as error:
            if "Modulo API 404:" in str(error):
                return {"recorded": False, "plugins": [], "note": "No installation record exists; built-in defaults may still be active."}
            raise
        if record["schemaId"] != "modulo.workspace.installations" or not isinstance(record["value"], list):
            raise ModuloError("Unexpected plugin installation record")
        return {"recorded": True, "plugins": record["value"]}

    def create_note(self, title: str, content: str = "", tags: list[str] | None = None) -> dict[str, Any]:
        if not isinstance(title, str) or not title.strip() or not isinstance(content, str):
            raise ModuloError("A nonempty note title and text content are required")
        if tags is not None and (not isinstance(tags, list) or any(not isinstance(tag, str) or not tag.strip() for tag in tags)):
            raise ModuloError("tags must be a list of nonempty strings")
        result = self._request("/api/notes", "POST", {
            "title": title.strip(), "content": content, "markdownContent": content, "tagNames": tags or [],
        })
        if not isinstance(result, dict) or not isinstance(result.get("id"), int):
            raise ModuloError("Note creation was not confirmed by the backend")
        return result

    # ── Notes (read) and agent proposals (/api/agent-proposals) ─────────────

    def search_notes(self, query: str) -> dict[str, Any]:
        if not query.strip():
            raise ModuloError("query is required")
        notes = self._request(f"/api/notes/search?{urlencode({'query': query})}")
        return {"notes": [{"id": n.get("id"), "title": n.get("title"), "version": n.get("version"),
                           "tags": [t.get("name") for t in n.get("tags") or [] if isinstance(t, dict)]}
                          for n in notes or [] if isinstance(n, dict)]}

    def get_note(self, note_id: int) -> dict[str, Any]:
        if not isinstance(note_id, int) or note_id < 1:
            raise ModuloError("note_id must be a positive integer")
        return self._request(f"/api/notes/{note_id}")

    def propose(self, body: dict[str, Any]) -> dict[str, Any]:
        return self._request("/api/agent-proposals", "POST", body)

    def list_proposals(self, status: str | None = "pending") -> dict[str, Any]:
        query = f"?{urlencode({'status': status})}" if status else ""
        return self._request(f"/api/agent-proposals{query}")

    # ── CTI knowledge base (/api/cti) ────────────────────────────────────────
    CTI_KINDS = ("actor", "identity", "infrastructure", "malware", "indicator", "campaign", "victim",
                 "lead", "task", "watch", "enrichment", "disclosure", "transaction")
    CTI_VIEWS = ("live-c2", "open-leads", "stale-leads", "unattributed-identities", "expiring-indicators",
                 "decayed-indicators", "unhealthy-watches", "unnotified-victims", "open-tasks",
                 "overdue-tasks", "exchange-touchpoints", "unlinked-transactions")

    def cti_search(self, query: str | None = None, kind: str | None = None, view: str | None = None,
                   limit: int = 25) -> dict[str, Any]:
        """Search CTI records by name, dedupe key, attribute values or description (defanged input works)."""
        if kind is not None and kind not in self.CTI_KINDS:
            raise ModuloError(f"kind must be one of {', '.join(self.CTI_KINDS)}")
        if view is not None and view not in self.CTI_VIEWS:
            raise ModuloError(f"view must be one of {', '.join(self.CTI_VIEWS)}")
        if type(limit) is not int or not 1 <= limit <= 200:
            raise ModuloError("limit must be between 1 and 200")
        params = {key: value for key, value in (("q", query), ("kind", kind), ("view", view)) if value}
        params["limit"] = str(limit)
        return self._request(f"/api/cti/objects?{urlencode(params)}")

    def cti_get(self, object_id: str) -> dict[str, Any]:
        """One CTI record with every relationship and its change history."""
        return self._request(f"/api/cti/objects/{self._segment(object_id, 'object ID')}")

    def cti_ingest(self, batch: dict[str, Any]) -> dict[str, Any]:
        """Idempotent batch upsert of CTI objects, relationships and an optional watch run."""
        if not isinstance(batch, dict) or not any(batch.get(key) for key in ("objects", "relationships", "watch")):
            raise ModuloError("A batch needs objects, relationships or a watch run")
        return self._request("/api/cti/ingest", "POST", batch)

    def cti_link(self, source_id: str, target_id: str, relationship_type: str,
                 confidence: int | None = None, description: str | None = None) -> dict[str, Any]:
        """Create (or refresh) one typed relationship between two existing CTI records."""
        body: dict[str, Any] = {"sourceId": source_id, "targetId": target_id, "type": relationship_type}
        if confidence is not None:
            body["confidence"] = confidence
        if description:
            body["description"] = description
        return self._request("/api/cti/relationships", "POST", body)

    def cti_changes(self, since: str | None = None, limit: int = 100) -> dict[str, Any]:
        """The CTI change journal since an ISO-8601 time — the "what changed?" briefing."""
        params = {"limit": str(limit)}
        if since:
            params["since"] = since
        return self._request(f"/api/cti/changes?{urlencode(params)}")

    def cti_summary(self) -> dict[str, Any]:
        """Counts, saved analyst queues (live C2, open/stale leads, unattributed identities…) and recent changes."""
        return self._request("/api/cti/summary")

    def cti_graph(self, focus: str | None = None, depth: int = 2) -> dict[str, Any]:
        """A record's typed neighbourhood (or the recent overview) as nodes and edges."""
        if type(depth) is not int or not 1 <= depth <= 3:
            raise ModuloError("depth must be 1, 2 or 3")
        params = {"depth": str(depth)}
        if focus:
            params["focus"] = focus
        return self._request(f"/api/cti/graph?{urlencode(params)}")

    def cti_export_stix(self, tlp: str = "green", include_victims: bool = False) -> dict[str, Any]:
        """A STIX 2.1 bundle of everything at or below the TLP ceiling."""
        if tlp not in ("clear", "green", "amber", "amber+strict", "red"):
            raise ModuloError("tlp must be clear, green, amber, amber+strict or red")
        params = {"tlp": tlp, "victims": "true" if include_victims else "false"}
        return self._request(f"/api/cti/export/stix?{urlencode(params)}")

    def cti_enrich(self, object_id: str, provider: str, force: bool = False) -> dict[str, Any]:
        """Run a server-side OSINT connector for a CTI record and log it to the enrichment log."""
        if provider not in ("crt.sh", "urlscan", "passive-dns", "blockchain-explorer"):
            raise ModuloError("provider must be crt.sh, urlscan, passive-dns or blockchain-explorer")
        return self._request(f"/api/cti/objects/{self._segment(object_id, 'object ID')}/enrich", "POST",
                             {"provider": provider, "force": bool(force)})

    def cti_add_sighting(self, object_id: str, where: str = "", count: int = 1, first_seen: str | None = None,
                         last_seen: str | None = None, observed: list[str] | None = None) -> dict[str, Any]:
        """Record when and where a CTI record was seen; idempotent for an identical report."""
        if type(count) is not int or count < 1:
            raise ModuloError("count must be a positive integer")
        body: dict[str, Any] = {"where": where, "count": count}
        if first_seen:
            body["firstSeen"] = first_seen
        if last_seen:
            body["lastSeen"] = last_seen
        if observed:
            body["observed"] = observed
        return self._request(f"/api/cti/objects/{self._segment(object_id, 'object ID')}/sightings", "POST", body)

    def cti_add_note(self, object_id: str, body: str, opinion: str | None = None, tlp: str | None = None) -> dict[str, Any]:
        """Attach an analyst note, or an opinion when `opinion` is given, to a CTI record."""
        if opinion is not None and opinion not in ("strongly-disagree", "disagree", "neutral", "agree", "strongly-agree"):
            raise ModuloError("opinion must be strongly-disagree, disagree, neutral, agree or strongly-agree")
        payload: dict[str, Any] = {"kind": "opinion" if opinion else "note", "body": body}
        if opinion:
            payload["opinion"] = opinion
        if tlp:
            payload["tlp"] = tlp
        return self._request(f"/api/cti/objects/{self._segment(object_id, 'object ID')}/notes", "POST", payload)
