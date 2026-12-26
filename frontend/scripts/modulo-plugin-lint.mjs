#!/usr/bin/env node
/**
 * ADR-0013 (MODULO-220) `modulo-plugin-lint` CLI validator & 6-Hub Nav Registry generator.
 *
 * Usage:
 *   node frontend/scripts/modulo-plugin-lint.mjs           # validate all shared/plugins/** manifests
 *   node frontend/scripts/modulo-plugin-lint.mjs --write   # validate and write generated taxonomyRegistry.ts
 *   node frontend/scripts/modulo-plugin-lint.mjs --check   # validate and verify taxonomyRegistry.ts is up-to-date
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..', '..');
const pluginsRoot = resolve(repoRoot, 'shared', 'plugins');
const schemaFile = resolve(pluginsRoot, 'modulo.plugin-v1.json');
const schemaV2File = resolve(pluginsRoot, 'modulo.plugin-manifest-v2.json');
const closedWorldRegistryFile = resolve(pluginsRoot, 'closed-world-registry-200.json');
const generatedFile = resolve(
  repoRoot,
  'frontend',
  'src',
  'features',
  'workspace',
  'plugins',
  'generated',
  'taxonomyRegistry.ts',
);

const SCHEMA_ID = 'https://krasforge.local/schemas/modulo.plugin-v1.json';
const SCHEMA_V2_ID = 'https://aristoteles.local/schemas/modulo.plugin-manifest-v2.json';
const CLOSED_WORLD_REGISTRY_SCHEMA = 'aristoteles.modulo.closed_world_registry-v1';
const CLOSED_WORLD_CAP = 200;
const MANIFEST_API_V1 = 'modulo.plugin-v1';

export const CLOSED_WORLD_PACK_QUOTAS = {
  notes: 14,
  knowledge: 14,
  execution: 14,
  inbox: 12,
  engineering: 16,
  security_intel: 12,
  workflows: 14,
  data_science: 12,
  finance: 14,
  legal_gov: 10,
  vitality: 14,
  comms: 14,
  media: 12,
  physical: 8,
  lab_bench: 6,
  core_ops: 14,
};

const VALID_V2_PLUGIN_TYPES = ['INTERNAL', 'WASM', 'EXTERNAL'];
const VALID_V2_CUSTODY_ROLES = [
  'core_vault_entity',
  'stateless_projector',
  'reviewer_gate',
  'protocol_bridge',
  'workflow_operator',
];
const VALID_V2_TLPS = ['TLP:RED', 'TLP:AMBER', 'TLP:CLEAR'];
const VALID_V2_ENCLAVES = [
  'personal_vault',
  'engagement_airgap',
  'pdk_nda_airgap',
  'internal_eng',
  'public_publish',
];
const VALID_V2_SURFACES = ['view', 'node', 'mcp', 'widget'];
const V2_PLUGIN_ID_RE = /^[a-z][a-z0-9_]*\.[a-z0-9][a-z0-9_]{1,127}$/;
const V2_ADR_ID_RE = /^ADR-\d{4,}$/;
const FORBIDDEN_DIRECT_DB_FS_IMPORTS = new Set([
  'pg',
  'pg-native',
  'postgres',
  'postgresql',
  'psycopg',
  'psycopg2',
  'psycopg3',
  'asyncpg',
  'sqlx',
  'diesel',
  'neo4j',
  'neo4j-driver',
  'py2neo',
  'std::fs',
  'tokio::fs',
  'node:fs',
  'fs',
  'fs/promises',
  'java.nio.file.files',
  'java.io.file',
  'java.sql',
  'org.postgresql',
]);
const FORBIDDEN_WASI_PREFIXES = [
  'wasi_snapshot_preview1',
  'wasi_unstable',
  'wasi:io',
  'wasi:filesystem',
  'wasi:sockets',
  'wasi:http',
  'wasi:cli',
  'fd_write',
  'fd_read',
  'path_open',
  'sock_open',
  'sock_accept',
  'sock_recv',
  'sock_send',
];

const VALID_ARCHETYPES = ['surface', 'block', 'card', 'bridge', 'ingest', 'publish', 'hook'];
const UI_HUBS = ['time_tasks', 'inbox', 'work_missions', 'knowledge', 'media', 'life'];
const VALID_HUBS = [...UI_HUBS, 'platform'];
const VALID_STORAGES = ['stateless_projector', 'core_typed', 'plugin_state_v1', 'isolated_schema'];
const VALID_EXPOSURES = ['public_eligible', 'personal_private', 'tlp_restricted'];
const VALID_RUNTIMES = ['first_party', 'sandboxed_kata'];
const VALID_CAPABILITIES = [
  'ui.hub_panel',
  'ui.viewkit_canvas',
  'ui.markdown_fence',
  'inbox.emit_signed_decision',
  'inbox.enqueue_card',
  'core.note.read',
  'core.note.open',
  'core.note.stage_draft',
  'outbox.enqueue_praxis_trigger',
  'mtls.engine_rpc',
  'export.static_bundle',
  'export.tlp_feed',
  'oikos_egress_fetch',
];

const ARCHETYPE_CAPABILITY_MATRIX = {
  surface: [
    'ui.hub_panel',
    'ui.viewkit_canvas',
    'inbox.enqueue_card',
    'core.note.read',
    'core.note.open',
    'core.note.stage_draft',
    'outbox.enqueue_praxis_trigger',
  ],
  block: ['ui.markdown_fence', 'core.note.read', 'core.note.open'],
  card: ['inbox.emit_signed_decision', 'core.note.read', 'core.note.open', 'outbox.enqueue_praxis_trigger'],
  bridge: ['mtls.engine_rpc', 'outbox.enqueue_praxis_trigger', 'inbox.enqueue_card'],
  ingest: ['core.note.read', 'core.note.open', 'core.note.stage_draft', 'inbox.enqueue_card', 'oikos_egress_fetch'],
  publish: ['core.note.read', 'core.note.open', 'export.static_bundle', 'export.tlp_feed', 'oikos_egress_fetch'],
  hook: ['outbox.enqueue_praxis_trigger', 'inbox.enqueue_card'],
};

const HUB_TO_MODE_ID = {
  time_tasks: 'time-tasks',
  inbox: 'inbox',
  work_missions: 'work',
  knowledge: 'knowledge',
  media: 'media',
  life: 'life',
};

const ALLOWED_TOP_KEYS = new Set([
  '$schema',
  'manifest_api',
  'id',
  'version',
  'title',
  'description',
  'archetype',
  'hub',
  'off_hours_visible',
  'runtime',
  'storage',
  'max_exposure',
  'engine_bridges',
  'capabilities',
  'replaces_blueprint',
  'owner_isolation_verified',
  'adr_reference',
  'route',
  'nav_order',
  'sandbox',
]);
const ALLOWED_SANDBOX_KEYS = new Set([
  'runtime_class',
  'image_reference',
  'image_digest',
  'signature_attestation',
  'host_mounts',
  'egress_allowlist',
]);
const ALLOWED_ATTESTATION_KEYS = new Set([
  'cosign_bundle_digest',
  'signing_identity',
  'oidc_issuer',
  'kyverno_policy_verified',
]);

const PLUGIN_ID_RE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_-]{1,127}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ENGINE_BRIDGE_RE = /^(noesis|chora|praxis|metron|basanos|morphe|logos|laplace):[a-z0-9_*:-]+$/;
const ADR_REF_RE = /^ADR-\d{3,4}$/;
const ROUTE_RE = /^\/app\/[a-z0-9/_-]+$/;
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;
const PINNED_OCI_RE = /^[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+@sha256:[0-9a-f]{64}$/;
const FQDN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PRIVATE_HOST_RE = /^(?:localhost|.*\.(?:local|lan|home|internal|localhost|ts\.net|home\.arpa))$/i;

export function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return ['Manifest must be a JSON object.'];
  }
  const problems = [];
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(key)) problems.push(`Unknown manifest property "${key}".`);
  }
  if (raw.$schema !== undefined && raw.$schema !== SCHEMA_ID) {
    problems.push(`$schema must equal "${SCHEMA_ID}".`);
  }
  if (raw.manifest_api !== MANIFEST_API_V1) {
    problems.push(`manifest_api must equal "${MANIFEST_API_V1}".`);
  }
  if (typeof raw.id !== 'string' || !PLUGIN_ID_RE.test(raw.id)) {
    problems.push(`id "${String(raw.id)}" must match <domain>.<name> lowercase format.`);
  }
  if (typeof raw.version !== 'string' || !SEMVER_RE.test(raw.version)) {
    problems.push(`version "${String(raw.version)}" must be valid SemVer.`);
  }
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.length > 120) {
    problems.push('title is required and must be 1..120 characters.');
  }
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) {
    problems.push('description must be a string of at most 500 characters.');
  }
  if (typeof raw.off_hours_visible !== 'boolean') {
    problems.push('off_hours_visible must be a boolean.');
  }
  if (typeof raw.owner_isolation_verified !== 'boolean') {
    problems.push('owner_isolation_verified must be a boolean.');
  }
  if (raw.replaces_blueprint !== undefined && typeof raw.replaces_blueprint !== 'boolean') {
    problems.push('replaces_blueprint must be a boolean.');
  }
  if (raw.route !== undefined && (typeof raw.route !== 'string' || !ROUTE_RE.test(raw.route))) {
    problems.push(`route "${String(raw.route)}" must start with /app/.`);
  }
  if (raw.nav_order !== undefined && (!Number.isInteger(raw.nav_order) || raw.nav_order < 0 || raw.nav_order > 10000)) {
    problems.push('nav_order must be an integer between 0 and 10000.');
  }

  const validArchetype = typeof raw.archetype === 'string' && VALID_ARCHETYPES.includes(raw.archetype);
  if (!validArchetype) {
    problems.push(`archetype "${String(raw.archetype)}" is not in [${VALID_ARCHETYPES.join(', ')}].`);
  }
  const validHub = typeof raw.hub === 'string' && VALID_HUBS.includes(raw.hub);
  if (!validHub) {
    problems.push(`hub "${String(raw.hub)}" is not in [${VALID_HUBS.join(', ')}].`);
  }
  if (typeof raw.storage !== 'string' || !VALID_STORAGES.includes(raw.storage)) {
    problems.push(`storage "${String(raw.storage)}" is not in [${VALID_STORAGES.join(', ')}].`);
  }
  if (typeof raw.max_exposure !== 'string' || !VALID_EXPOSURES.includes(raw.max_exposure)) {
    problems.push(`max_exposure "${String(raw.max_exposure)}" is not in [${VALID_EXPOSURES.join(', ')}].`);
  }
  if (raw.runtime === 'core') {
    problems.push('runtime "core" is forbidden: core primitives are not plugins (ADR-0013 Axis 4).');
  } else if (typeof raw.runtime !== 'string' || !VALID_RUNTIMES.includes(raw.runtime)) {
    problems.push('runtime must be "first_party" or "sandboxed_kata".');
  }

  if (raw.engine_bridges !== undefined) {
    if (!Array.isArray(raw.engine_bridges)) {
      problems.push('engine_bridges must be an array.');
    } else {
      const seen = new Set();
      for (const scope of raw.engine_bridges) {
        if (typeof scope !== 'string' || !ENGINE_BRIDGE_RE.test(scope)) {
          problems.push(`Invalid engine_bridges scope "${String(scope)}".`);
          continue;
        }
        if (seen.has(scope)) problems.push(`Duplicate engine_bridges scope "${scope}".`);
        seen.add(scope);
        if (raw.hub === 'media' && scope.startsWith('noesis:')) {
          problems.push(`Media hub plugin cannot declare Noesis bridge scope "${scope}" (MODULO-INV-04).`);
        }
      }
    }
  }

  const caps = [];
  if (!Array.isArray(raw.capabilities)) {
    problems.push('capabilities must be an array.');
  } else {
    const seen = new Set();
    for (const cap of raw.capabilities) {
      if (typeof cap !== 'string' || !VALID_CAPABILITIES.includes(cap)) {
        problems.push(`Unknown capability "${String(cap)}" (fail-closed vocabulary).`);
        continue;
      }
      if (seen.has(cap)) problems.push(`Duplicate capability "${cap}".`);
      seen.add(cap);
      caps.push(cap);
      if (validArchetype && !ARCHETYPE_CAPABILITY_MATRIX[raw.archetype].includes(cap)) {
        problems.push(`Archetype "${raw.archetype}" is forbidden from declaring capability "${cap}".`);
      }
    }
  }

  if (validArchetype && validHub) {
    if ((raw.archetype === 'surface' || raw.archetype === 'block') && raw.hub === 'platform') {
      problems.push(`UI archetype "${raw.archetype}" must mount in one of the 6 UI hubs, not "platform".`);
    }
    if (raw.archetype === 'card' && raw.hub !== 'inbox') {
      problems.push('Archetype "card" must mount strictly in hub "inbox".');
    }
    if (raw.archetype === 'bridge') {
      if (raw.hub !== 'platform') problems.push('Archetype "bridge" must declare hub "platform".');
      if (raw.storage !== 'stateless_projector') problems.push('Archetype "bridge" must use storage "stateless_projector".');
      if (raw.runtime !== 'first_party') problems.push('Archetype "bridge" must use runtime "first_party".');
      if (!caps.includes('mtls.engine_rpc')) problems.push('Archetype "bridge" must declare capability "mtls.engine_rpc".');
    }
    if (raw.archetype === 'hook' && raw.hub !== 'platform') {
      problems.push('Archetype "hook" must declare hub "platform".');
    }
  }

  if (raw.storage === 'isolated_schema') {
    if (raw.runtime !== 'first_party') problems.push('storage "isolated_schema" is forbidden for non-first_party runtimes.');
    if (raw.owner_isolation_verified !== true) problems.push('storage "isolated_schema" requires owner_isolation_verified = true.');
    if (typeof raw.adr_reference !== 'string' || !ADR_REF_RE.test(raw.adr_reference)) {
      problems.push('storage "isolated_schema" requires a valid adr_reference (e.g., ADR-0011).');
    }
  }

  if (raw.runtime === 'sandboxed_kata') {
    if (caps.includes('mtls.engine_rpc')) {
      problems.push('sandboxed_kata plugins may never declare capability "mtls.engine_rpc".');
    }
    if (!raw.sandbox || typeof raw.sandbox !== 'object' || Array.isArray(raw.sandbox)) {
      problems.push('sandboxed_kata runtime requires a "sandbox" isolation block.');
    } else {
      for (const key of Object.keys(raw.sandbox)) {
        if (!ALLOWED_SANDBOX_KEYS.has(key)) problems.push(`Unknown sandbox property "${key}".`);
      }
      if (raw.sandbox.runtime_class !== undefined && raw.sandbox.runtime_class !== 'kata-clh') {
        problems.push('sandbox.runtime_class must be "kata-clh".');
      }
      if (typeof raw.sandbox.image_reference !== 'string' || !PINNED_OCI_RE.test(raw.sandbox.image_reference)) {
        problems.push('sandbox.image_reference must be pinned by @sha256:<64-hex> digest.');
      }
      if (typeof raw.sandbox.image_digest !== 'string' || !SHA256_RE.test(raw.sandbox.image_digest)) {
        problems.push('sandbox.image_digest must match sha256:<64-hex>.');
      } else if (
        typeof raw.sandbox.image_reference === 'string' &&
        raw.sandbox.image_reference.includes('@') &&
        !raw.sandbox.image_reference.endsWith(`@${raw.sandbox.image_digest}`)
      ) {
        problems.push('sandbox.image_reference digest does not match sandbox.image_digest.');
      }
      const att = raw.sandbox.signature_attestation;
      if (!att || typeof att !== 'object' || Array.isArray(att)) {
        problems.push('sandbox.signature_attestation is required for sandboxed_kata plugins.');
      } else {
        for (const key of Object.keys(att)) {
          if (!ALLOWED_ATTESTATION_KEYS.has(key)) problems.push(`Unknown signature_attestation property "${key}".`);
        }
        if (typeof att.cosign_bundle_digest !== 'string' || !SHA256_RE.test(att.cosign_bundle_digest)) {
          problems.push('sandbox.signature_attestation.cosign_bundle_digest must match sha256:<64-hex>.');
        }
        if (typeof att.signing_identity !== 'string' || att.signing_identity.trim().length === 0) {
          problems.push('sandbox.signature_attestation.signing_identity is required.');
        }
        if (typeof att.oidc_issuer !== 'string' || !att.oidc_issuer.startsWith('https://')) {
          problems.push('sandbox.signature_attestation.oidc_issuer must be an https:// URL.');
        }
        if (att.kyverno_policy_verified !== true) {
          problems.push('sandbox.signature_attestation.kyverno_policy_verified must be true.');
        }
      }
      if (!Array.isArray(raw.sandbox.host_mounts) || raw.sandbox.host_mounts.length > 0) {
        problems.push('sandbox.host_mounts must be an empty array (zero host mounts permitted).');
      }
      if (!Array.isArray(raw.sandbox.egress_allowlist)) {
        problems.push('sandbox.egress_allowlist must be an array.');
      } else {
        if (raw.sandbox.egress_allowlist.length > 0 && !caps.includes('oikos_egress_fetch')) {
          problems.push('sandbox.egress_allowlist requires capability "oikos_egress_fetch".');
        }
        for (const domain of raw.sandbox.egress_allowlist) {
          if (typeof domain !== 'string' || !FQDN_RE.test(domain) || PRIVATE_HOST_RE.test(domain)) {
            problems.push(`sandbox.egress_allowlist entry "${String(domain)}" is not an allowed public FQDN.`);
          }
        }
      }
    }
  }

  return problems;
}

function isValidAdrAmendment(amendment) {
  return Boolean(
    amendment &&
      typeof amendment === 'object' &&
      typeof amendment.adrId === 'string' &&
      V2_ADR_ID_RE.test(amendment.adrId.trim()) &&
      typeof amendment.justification === 'string' &&
      amendment.justification.trim().length >= 16 &&
      amendment.cannotUseCustomEntityBuilder190 === true &&
      amendment.cannotUseWasmPolyglotRunner084 === true &&
      amendment.cannotUseDeclarativeProtocolBridge092 === true,
  );
}

export function checkDirectDbFsBypass(pluginId, imports) {
  const violations = [];
  if (!Array.isArray(imports)) return violations;
  for (const raw of imports) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const normalized = raw.trim().toLowerCase();
    if (normalized.startsWith('@modulo/core')) continue;
    if (
      FORBIDDEN_DIRECT_DB_FS_IMPORTS.has(normalized) ||
      normalized.startsWith('std::fs::') ||
      normalized.startsWith('tokio::fs::') ||
      normalized.startsWith('java.sql.') ||
      normalized.startsWith('java.nio.file.') ||
      normalized.startsWith('org.postgresql.') ||
      normalized.startsWith('neo4j-driver/') ||
      normalized.startsWith('pg/')
    ) {
      violations.push({
        code: 'DIRECT_DB_FS_BYPASS_FORBIDDEN',
        pluginId,
        message: `Direct DB/FS import "${raw.trim()}" bypasses @modulo/core custody traits (SAB-LIFE-03).`,
      });
    }
  }
  return violations;
}

export function validateClosedWorldPlugin(manifest, adrAmendment = null) {
  const violations = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return [{ code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR', pluginId: '<null>', message: 'Manifest must be an object.' }];
  }
  const id = typeof manifest.id === 'string' ? manifest.id : '<missing-id>';
  const amended = isValidAdrAmendment(adrAmendment);

  if (!Number.isInteger(manifest.plugin_number) || manifest.plugin_number < 1) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: 'plugin_number must be an integer >= 1.',
    });
  } else if (manifest.plugin_number > CLOSED_WORLD_CAP && !amended) {
    violations.push({
      code: 'CLOSED_WORLD_PLUGIN_201_BLOCKED',
      pluginId: id,
      message: `Plugin #${manifest.plugin_number} exceeds closed-world cap (${CLOSED_WORLD_CAP}); explicit ADR amendment required.`,
    });
  }

  if (typeof manifest.id !== 'string' || !V2_PLUGIN_ID_RE.test(manifest.id)) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: `Invalid plugin id "${String(manifest.id)}".`,
    });
  }

  if (typeof manifest.pack !== 'string' || !(manifest.pack in CLOSED_WORLD_PACK_QUOTAS)) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: `Invalid pack "${String(manifest.pack)}".`,
    });
  } else if (typeof manifest.id === 'string' && !manifest.id.startsWith(`${manifest.pack}.`)) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: `Plugin id "${manifest.id}" must share prefix with pack "${manifest.pack}".`,
    });
  }

  const runtime = manifest.runtime;
  const custody = manifest.custody;
  if (!runtime || typeof runtime !== 'object') {
    violations.push({ code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR', pluginId: id, message: 'runtime object is required.' });
  } else {
    if (!VALID_V2_PLUGIN_TYPES.includes(runtime.plugin_type)) {
      violations.push({
        code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
        pluginId: id,
        message: `Invalid runtime.plugin_type "${String(runtime.plugin_type)}".`,
      });
    }
    if (runtime.plugin_type === 'WASM') {
      if (!Number.isInteger(runtime.wasm_fuel_limit) || runtime.wasm_fuel_limit <= 0) {
        violations.push({
          code: 'WASM_AMBIENT_AUTHORITY_FORBIDDEN',
          pluginId: id,
          message: 'WASM plugin must declare bounded runtime.wasm_fuel_limit > 0.',
        });
      }
      if (!custody || custody.allow_outbound_network !== false) {
        violations.push({
          code: 'WASM_AMBIENT_AUTHORITY_FORBIDDEN',
          pluginId: id,
          message: 'WASM plugin must declare custody.allow_outbound_network === false.',
        });
      }
      if (runtime.wasm_target && runtime.wasm_target !== 'wasm32-unknown-unknown') {
        violations.push({
          code: 'WASM_AMBIENT_AUTHORITY_FORBIDDEN',
          pluginId: id,
          message: 'WASM plugin target must be wasm32-unknown-unknown.',
        });
      }
      if (Array.isArray(runtime.wasi_imports)) {
        for (const imp of runtime.wasi_imports) {
          const low = String(imp).trim().toLowerCase();
          if (
            low &&
            (low.includes('wasi') ||
              FORBIDDEN_WASI_PREFIXES.some((p) => low === p || low.startsWith(`${p}.`) || low.startsWith(`${p}/`)))
          ) {
            violations.push({
              code: 'WASM_AMBIENT_AUTHORITY_FORBIDDEN',
              pluginId: id,
              message: `WASM plugin forbids WASI net/fs import "${String(imp)}".`,
            });
          }
        }
      }
    }
  }

  if (!custody || typeof custody !== 'object') {
    violations.push({ code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR', pluginId: id, message: 'custody object is required.' });
  } else {
    if (!VALID_V2_CUSTODY_ROLES.includes(custody.role)) {
      violations.push({
        code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
        pluginId: id,
        message: `Invalid custody.role "${String(custody.role)}".`,
      });
    }
    if (!VALID_V2_TLPS.includes(custody.default_tlp)) {
      violations.push({
        code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
        pluginId: id,
        message: `Invalid custody.default_tlp "${String(custody.default_tlp)}".`,
      });
    }
    for (const enclaveField of ['allowed_enclaves', 'forbidden_enclaves']) {
      if (!Array.isArray(custody[enclaveField])) {
        violations.push({
          code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
          pluginId: id,
          message: `custody.${enclaveField} must be an array.`,
        });
      } else {
        for (const e of custody[enclaveField]) {
          if (!VALID_V2_ENCLAVES.includes(e)) {
            violations.push({
              code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
              pluginId: id,
              message: `Invalid enclave "${String(e)}" in custody.${enclaveField}.`,
            });
          }
        }
      }
    }
    if (custody.role === 'stateless_projector') {
      if (
        custody.sql_write === true ||
        (Array.isArray(custody.sql_write_permissions) && custody.sql_write_permissions.length > 0)
      ) {
        violations.push({
          code: 'STATELESS_PROJECTOR_WRITE_FORBIDDEN',
          pluginId: id,
          message: 'stateless_projector plugin is strictly read-only and may not declare SQL write permissions.',
        });
      }
    }
    if (Array.isArray(custody.direct_imports)) {
      violations.push(...checkDirectDbFsBypass(id, custody.direct_imports));
    }
  }

  if (!manifest.surfaces || !Array.isArray(manifest.surfaces.declared) || manifest.surfaces.declared.length === 0) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: 'surfaces.declared must contain at least one valid surface.',
    });
  } else {
    for (const s of manifest.surfaces.declared) {
      if (!VALID_V2_SURFACES.includes(s)) {
        violations.push({
          code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
          pluginId: id,
          message: `Invalid surface "${String(s)}".`,
        });
      }
    }
  }

  if (!manifest.telemetry || manifest.telemetry.otlp_zero_content !== true) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: id,
      message: 'telemetry.otlp_zero_content must be true.',
    });
  }

  return violations;
}

export function validateClosedWorldRegistry(registry, adrAmendment = null) {
  const violations = [];
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    return [{ code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR', pluginId: '<registry>', message: 'Registry must be an object.' }];
  }
  if (registry.schema !== CLOSED_WORLD_REGISTRY_SCHEMA) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: '<registry>',
      message: `Registry schema must equal "${CLOSED_WORLD_REGISTRY_SCHEMA}".`,
    });
  }
  if (!Array.isArray(registry.plugins)) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: '<registry>',
      message: 'Registry plugins must be an array.',
    });
    return violations;
  }

  const amended = isValidAdrAmendment(adrAmendment);
  if (registry.plugins.length > CLOSED_WORLD_CAP && !amended) {
    violations.push({
      code: 'CLOSED_WORLD_PLUGIN_201_BLOCKED',
      pluginId: `#${CLOSED_WORLD_CAP + 1}`,
      message: `Closed-world cap (${CLOSED_WORLD_CAP}) exceeded (${registry.plugins.length} plugins); explicit ADR amendment required.`,
    });
  } else if (registry.plugins.length < CLOSED_WORLD_CAP) {
    violations.push({
      code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
      pluginId: '<registry>',
      message: `Expected exact ${CLOSED_WORLD_CAP} plugins, found ${registry.plugins.length}.`,
    });
  }

  const seenNumbers = new Set();
  const seenIds = new Set();
  const packCounts = {};
  for (const plugin of registry.plugins) {
    violations.push(...validateClosedWorldPlugin(plugin, adrAmendment));
    const id = typeof plugin?.id === 'string' ? plugin.id : '<missing-id>';
    if (Number.isInteger(plugin?.plugin_number)) {
      if (seenNumbers.has(plugin.plugin_number)) {
        violations.push({
          code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
          pluginId: id,
          message: `Duplicate plugin_number #${plugin.plugin_number}.`,
        });
      }
      seenNumbers.add(plugin.plugin_number);
    }
    if (typeof plugin?.id === 'string') {
      if (seenIds.has(plugin.id)) {
        violations.push({
          code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
          pluginId: id,
          message: `Duplicate plugin id "${plugin.id}".`,
        });
      }
      seenIds.add(plugin.id);
    }
    if (typeof plugin?.pack === 'string') {
      packCounts[plugin.pack] = (packCounts[plugin.pack] ?? 0) + 1;
    }
  }

  for (let n = 1; n <= CLOSED_WORLD_CAP; n += 1) {
    if (!seenNumbers.has(n)) {
      violations.push({
        code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
        pluginId: `#${n}`,
        message: `Missing canonical plugin slot #${String(n).padStart(3, '0')}.`,
      });
    }
  }

  if (!amended) {
    for (const [pack, quota] of Object.entries(CLOSED_WORLD_PACK_QUOTAS)) {
      const actual = packCounts[pack] ?? 0;
      if (actual !== quota) {
        violations.push({
          code: 'CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR',
          pluginId: pack,
          message: `Pack "${pack}" must contain exact ${quota} plugins, found ${actual}.`,
        });
      }
    }
  }

  return violations;
}

function discoverManifestFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...discoverManifestFiles(full));
    } else if (entry === 'plugin.manifest.json') {
      results.push(full);
    }
  }
  return results.sort();
}

function renderRegistryTs(manifests) {
  const sorted = [...manifests].sort((a, b) => a.id.localeCompare(b.id));
  return [
    '// Generated by frontend/scripts/modulo-plugin-lint.mjs. Do not edit by hand.',
    "import { buildSixHubNavRegistry, type PluginTaxonomyManifest, type SixHubNavRegistry } from '../pluginTaxonomy';",
    '',
    `export const PLUGIN_TAXONOMY_MANIFESTS: readonly PluginTaxonomyManifest[] = ${JSON.stringify(sorted, null, 2)};`,
    '',
    'export const SIX_HUB_NAV_REGISTRY: SixHubNavRegistry = buildSixHubNavRegistry(PLUGIN_TAXONOMY_MANIFESTS);',
    '',
  ].join('\n');
}

function main() {
  const args = new Set(process.argv.slice(2));
  const shouldWrite = args.has('--write');
  const shouldCheck = args.has('--check');

  if (!existsSync(schemaFile)) {
    console.error(`Missing canonical schema: ${relative(repoRoot, schemaFile)}`);
    process.exit(1);
  }
  try {
    const schema = JSON.parse(readFileSync(schemaFile, 'utf8'));
    if (schema.$id !== SCHEMA_ID) {
      console.error(`Schema $id mismatch: expected "${SCHEMA_ID}", found "${schema.$id}".`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`Invalid JSON in ${relative(repoRoot, schemaFile)}: ${err.message}`);
    process.exit(1);
  }

  const files = discoverManifestFiles(pluginsRoot);
  const manifests = [];
  const seenIds = new Set();
  const errors = [];

  for (const file of files) {
    const rel = relative(repoRoot, file);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
      errors.push(`${rel}: invalid JSON (${err.message})`);
      continue;
    }
    const problems = validateManifest(parsed);
    const folder = basename(dirname(file));
    if (typeof parsed.id === 'string' && folder !== parsed.id) {
      problems.push(`Directory "${folder}" must match manifest id "${parsed.id}".`);
    }
    if (typeof parsed.id === 'string') {
      if (seenIds.has(parsed.id)) {
        problems.push(`Duplicate plugin id "${parsed.id}".`);
      }
      seenIds.add(parsed.id);
    }
    if (problems.length > 0) {
      for (const problem of problems) errors.push(`${rel}: ${problem}`);
    } else {
      manifests.push(parsed);
    }
  }

  const generatedContent = renderRegistryTs(manifests);
  if (shouldWrite) {
    mkdirSync(dirname(generatedFile), { recursive: true });
    writeFileSync(generatedFile, generatedContent, 'utf8');
  } else if (shouldCheck) {
    if (!existsSync(generatedFile) || readFileSync(generatedFile, 'utf8') !== generatedContent) {
      errors.push(
        `${relative(repoRoot, generatedFile)} is out of date: run "node frontend/scripts/modulo-plugin-lint.mjs --write".`,
      );
    }
  }

  // Validate ADR-0020 v2 schema and 200-plugin closed-world registry when present
  let closedWorldCount = 0;
  if (existsSync(schemaV2File)) {
    try {
      const schemaV2 = JSON.parse(readFileSync(schemaV2File, 'utf8'));
      if (schemaV2.$id !== SCHEMA_V2_ID) {
        errors.push(`${relative(repoRoot, schemaV2File)}: $id must equal "${SCHEMA_V2_ID}".`);
      }
    } catch (err) {
      errors.push(`${relative(repoRoot, schemaV2File)}: invalid JSON (${err.message})`);
    }
  }
  if (existsSync(closedWorldRegistryFile)) {
    try {
      const registry = JSON.parse(readFileSync(closedWorldRegistryFile, 'utf8'));
      const registryViolations = validateClosedWorldRegistry(registry);
      for (const v of registryViolations) {
        errors.push(`${relative(repoRoot, closedWorldRegistryFile)} [${v.code}] ${v.pluginId}: ${v.message}`);
      }
      if (Array.isArray(registry.plugins)) {
        closedWorldCount = registry.plugins.length;
      }
    } catch (err) {
      errors.push(`${relative(repoRoot, closedWorldRegistryFile)}: invalid JSON (${err.message})`);
    }
  }

  if (errors.length > 0) {
    for (const error of errors) console.error(`ERROR: ${error}`);
    console.error(`modulo-plugin-lint failed: ${errors.length} error(s) across ${files.length} manifest(s).`);
    process.exit(1);
  }

  const byHub = Object.fromEntries(VALID_HUBS.map((h) => [h, 0]));
  const byArchetype = Object.fromEntries(VALID_ARCHETYPES.map((a) => [a, 0]));
  let offHoursCount = 0;
  for (const m of manifests) {
    byHub[m.hub] += 1;
    byArchetype[m.archetype] += 1;
    if (m.hub !== 'platform' && m.off_hours_visible) offHoursCount += 1;
  }

  console.log(
    `modulo-plugin-lint passed: ${manifests.length} manifest(s) valid, 0 errors ` +
      `(ui_hubs=${manifests.length - byHub.platform}, platform=${byHub.platform}, off_hours_ui=${offHoursCount}` +
      (closedWorldCount > 0 ? `, closed_world_v2=${closedWorldCount}/200` : '') +
      ').',
  );
  if (manifests.length > 0) {
    const hubSummary = UI_HUBS.map((h) => `${HUB_TO_MODE_ID[h]}=${byHub[h]}`).join(', ');
    console.log(`6-Hub Nav Registry: ${hubSummary}, platform=${byHub.platform}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main();
}
