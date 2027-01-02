#!/usr/bin/env python3
"""Validate the canonical Noesis intake tool-allowlist contract manifest.

Enforces:
- tool-allowlist-reconcile/REQ-001: 68 entries mapped + separate_endpoint distill_session_artifacts
- tool-allowlist-reconcile/REQ-002: allowlist matches NoesisIntakeBridge.TOOLS and exposed entries exist in server.py
- tool-allowlist-reconcile/REQ-003: no silent aliasing allowed in non_allowlist_references
- tool-allowlist-reconcile/REQ-008: MODES/MODE_SLUGS order vs _SIGNAL_PRIORITY order
- tool-allowlist-reconcile/REQ-010: RBAC scopes & canonical four-enclave custody/OTLP mapping
"""
from __future__ import annotations

import argparse
import ast
import json
import re
import sys
from pathlib import Path

EXPECTED_ALLOWLIST_COUNT = 68
CANONICAL_ENCLAVES = ("engagement_airgap", "pdk_nda_airgap", "personal_vault", "internal_eng")
RESTRICTED_ENCLAVES = ("engagement_airgap", "pdk_nda_airgap", "personal_vault")
ALLOWED_RESOLUTIONS = {"canonical_replacement", "adr_0020_amendment", "blocked_pending_spec"}


def parse_bridge_tools(bridge_java: Path) -> set[str]:
    text = bridge_java.read_text(encoding="utf-8")
    m = re.search(r"public static final Set<String> TOOLS\s*=\s*Set\.of\((.*?)\);", text, re.S)
    if not m:
        raise ValueError(f"Could not locate TOOLS Set.of(...) in {bridge_java}")
    tools = re.findall(r'"([^"]+)"', m.group(1))
    if len(tools) != len(set(tools)):
        raise ValueError("Duplicate tool entries detected in NoesisIntakeBridge.TOOLS")
    return set(tools)


def _symbol_exists(py_path: Path, symbol: str) -> bool:
    tree = ast.parse(py_path.read_text(encoding="utf-8"), filename=str(py_path))
    if "." in symbol:
        cls_name, meth_name = symbol.split(".", 1)
        cls = next(
            (n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == cls_name),
            None,
        )
        if cls is None:
            return False
        return any(isinstance(n, ast.FunctionDef) and n.name == meth_name for n in cls.body)
    return any(isinstance(n, ast.FunctionDef) and n.name == symbol for n in tree.body)


def validate_contract(manifest_path: Path, modulo_root: Path, noesis_root: Path | None = None) -> list[str]:
    errors: list[str] = []
    contract = json.loads(manifest_path.read_text(encoding="utf-8"))

    # REQ-001: schema, count, unique allowlist, handler mapping, separate_endpoint
    if contract.get("schema") != "modulo.noesis.tool-allowlist-contract-v1":
        errors.append("REQ-001: unexpected schema version")

    entries = contract.get("allowlist")
    if not isinstance(entries, list):
        errors.append("REQ-001: allowlist must be a list")
        return errors

    names = [e.get("name") for e in entries]
    if len(names) != len(set(names)):
        errors.append("REQ-001: duplicate tool names in manifest allowlist")
    if len(entries) != EXPECTED_ALLOWLIST_COUNT or contract.get("allowlist_count") != EXPECTED_ALLOWLIST_COUNT:
        errors.append(f"REQ-001: expected allowlist_count={EXPECTED_ALLOWLIST_COUNT}, got {len(entries)} / {contract.get('allowlist_count')}")

    manifest_tools = set(names)
    for e in entries:
        if not e.get("name") or not e.get("handler_module") or not e.get("handler_symbol"):
            errors.append(f"REQ-001: incomplete handler mapping for {e!r}")
        if e.get("status") not in {"exposed", "unexposed_store_backed"}:
            errors.append(f"REQ-001: invalid status {e.get('status')!r} for {e.get('name')}")

    separate = contract.get("separate_endpoint", [])
    distill_entries = [s for s in separate if s.get("name") == "distill_session_artifacts"]
    if len(distill_entries) != 1:
        errors.append("REQ-001: separate_endpoint must contain exactly one entry for distill_session_artifacts")
    else:
        de = distill_entries[0]
        if de.get("name") in manifest_tools:
            errors.append("REQ-001/REQ-004: distill_session_artifacts must NOT be in allowlist")
        if de.get("modulo_endpoint") != "POST /api/integrations/noesis/distill":
            errors.append("REQ-004: distill_session_artifacts must route via POST /api/integrations/noesis/distill")
        if de.get("egress_denied_code") != "CUSTODY_EGRESS_DENIED" or de.get("otlp_invariant") != "OBS-INV-02":
            errors.append("REQ-005: distill_session_artifacts must declare CUSTODY_EGRESS_DENIED and OBS-INV-02")

    # REQ-002: exact match with NoesisIntakeBridge.TOOLS and classpath copy
    bridge_path = modulo_root / "backend/src/main/java/com/modulo/integrations/noesis/NoesisIntakeBridge.java"
    if bridge_path.exists():
        bridge_tools = parse_bridge_tools(bridge_path)
        if manifest_tools != bridge_tools:
            only_manifest = sorted(manifest_tools - bridge_tools)
            only_bridge = sorted(bridge_tools - manifest_tools)
            errors.append(f"REQ-002: allowlist mismatch (only_manifest={only_manifest}, only_bridge={only_bridge})")
    else:
        errors.append(f"REQ-002: missing {bridge_path}")

    classpath_copy = modulo_root / "backend/src/main/resources/noesis/noesis-intake-tool-contract.json"
    if classpath_copy.exists() and manifest_path.resolve() != classpath_copy.resolve():
        if manifest_path.read_bytes() != classpath_copy.read_bytes():
            errors.append("REQ-002: shared/contracts manifest differs from backend classpath copy")

    # REQ-003: reject silent aliasing
    if contract.get("silent_aliasing_allowed") is not False:
        errors.append("REQ-003: silent_aliasing_allowed must be false")
    for ref in contract.get("non_allowlist_references", []):
        name = ref.get("name")
        res = ref.get("resolution_type")
        if res not in ALLOWED_RESOLUTIONS:
            errors.append(f"REQ-003: silent alias or invalid resolution_type={res!r} for {name!r}")
        if res == "canonical_replacement" and ref.get("canonical_tool") not in manifest_tools:
            errors.append(f"REQ-003: canonical_replacement {ref.get('canonical_tool')!r} for {name!r} not in allowlist")
        if res == "adr_0020_amendment" and not ref.get("adr_reference"):
            errors.append(f"REQ-003: adr_0020_amendment for {name!r} requires adr_reference")

    # REQ-008: routing priority contract
    rp = contract.get("routing_priority_contract", {})
    reg = rp.get("registry_order", [])
    sig = rp.get("signal_priority", [])
    if "decision_support" not in reg or "problem_solving" not in reg or reg.index("decision_support") >= reg.index("problem_solving"):
        errors.append("REQ-008: registry_order must keep decision_support before problem_solving")
    if "decision_support" not in sig or "problem_solving" not in sig or sig.index("problem_solving") >= sig.index("decision_support"):
        errors.append("REQ-008: signal_priority must keep problem_solving strictly ahead of decision_support")

    # REQ-010: canonical 4-enclave custody & OTLP mapping
    ep = contract.get("enclave_policies", {})
    if set(ep.keys()) != set(CANONICAL_ENCLAVES):
        errors.append(f"REQ-010: enclave_policies keys must equal {list(CANONICAL_ENCLAVES)}")
    for tier in RESTRICTED_ENCLAVES:
        p = ep.get(tier, {})
        if p.get("allow_cloud_llm") is not False or p.get("remote_otlp_export") is not False or p.get("publishable") is not False:
            errors.append(f"REQ-010: restricted enclave {tier} must forbid cloud LLM, remote OTLP, and publishing")

    # Cross-repo verification against Noesis when available
    if noesis_root is not None:
        server_py = noesis_root / "src/noesis/mcp/server.py"
        if not server_py.exists():
            errors.append(f"REQ-002: missing {server_py}")
        else:
            server_defs = set(re.findall(r"\bdef ([a-z_][a-z0-9_]*)\(", server_py.read_text(encoding="utf-8")))
            intake_stages_py = noesis_root / "src/noesis/mcp/intake_stages.py"
            if intake_stages_py.exists():
                server_defs |= set(re.findall(r"\bdef ([a-z_][a-z0-9_]*)\(", intake_stages_py.read_text(encoding="utf-8")))
            for e in entries:
                if e.get("status") == "exposed" and e.get("name") not in server_defs:
                    errors.append(f"REQ-002: exposed tool {e['name']} missing from {server_py}")
            if "distill_session_artifacts" not in server_defs:
                errors.append(f"REQ-002: distill_session_artifacts missing from {server_py}")

        for e in entries:
            mod_path = noesis_root / e["handler_module"]
            if not mod_path.exists():
                errors.append(f"REQ-001: missing handler module {mod_path} for {e['name']}")
            elif not _symbol_exists(mod_path, e["handler_symbol"]):
                errors.append(f"REQ-001: missing handler symbol {e['handler_symbol']} in {mod_path} for {e['name']}")
            pkg_mod = e.get("packaged_module")
            pkg_sym = e.get("packaged_symbol")
            if pkg_mod:
                if not pkg_mod.startswith("src/noesis/"):
                    errors.append(f"REQ-028: packaged_module for {e['name']} must reside under src/noesis/, got {pkg_mod}")
                else:
                    pm_path = noesis_root / pkg_mod
                    if not pm_path.exists():
                        errors.append(f"REQ-028: missing packaged module {pm_path} for {e['name']}")
                    elif pkg_sym and not _symbol_exists(pm_path, pkg_sym):
                        errors.append(f"REQ-028: missing packaged symbol {pkg_sym} in {pm_path} for {e['name']}")

        intake_py = noesis_root / "src/noesis/control/intake.py"
        if intake_py.exists():
            itxt = intake_py.read_text(encoding="utf-8")
            mm = re.search(r"MODES:.*?=\s*\{(.*?)\n\}", itxt, re.S)
            sp = re.search(r"_SIGNAL_PRIORITY:.*?=\s*\((.*?)\n\)", itxt, re.S)
            if mm and sp:
                modes_order = re.findall(r'^    "([a-z_]+)": ModeSpec', mm.group(1), re.M)
                sig_order = [s for s in re.findall(r'^        "([a-z_]+)",', sp.group(1), re.M) if s in modes_order]
                if modes_order.index("decision_support") >= modes_order.index("problem_solving"):
                    errors.append("REQ-008: Noesis MODES must keep decision_support before problem_solving")
                if sig_order.index("problem_solving") >= sig_order.index("decision_support"):
                    errors.append("REQ-008: Noesis _SIGNAL_PRIORITY must keep problem_solving ahead of decision_support")

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate canonical Noesis intake tool contract.")
    parser.add_argument("--modulo-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--noesis-root", type=Path, default=None)
    args = parser.parse_args(argv)
    manifest = args.manifest or (args.modulo_root / "shared/contracts/noesis-intake-tool-contract.json")
    errors = validate_contract(manifest, args.modulo_root, args.noesis_root)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print(f"OK: {manifest} validated ({EXPECTED_ALLOWLIST_COUNT} allowlist tools + separate_endpoint)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
