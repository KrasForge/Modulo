// ADR-0013 (MODULO-220): Four-axis plugin taxonomy validator and 6-Hub navigation registry builder.

export type PluginArchetype =
  | 'surface'
  | 'block'
  | 'card'
  | 'bridge'
  | 'ingest'
  | 'publish'
  | 'hook';

export type UiPluginHub =
  | 'time_tasks'
  | 'inbox'
  | 'work_missions'
  | 'knowledge'
  | 'media'
  | 'life';

export type PluginHub = UiPluginHub | 'platform';

export type PluginStorage =
  | 'stateless_projector'
  | 'core_typed'
  | 'plugin_state_v1'
  | 'isolated_schema';

export type PluginMaxExposure =
  | 'public_eligible'
  | 'personal_private'
  | 'tlp_restricted';

/** Note: `core` is never a plugin runtime (ADR-0013 Axis 4). */
export type PluginRuntimeTier = 'first_party' | 'sandboxed_kata';

export type PluginCapability =
  | 'ui.hub_panel'
  | 'ui.viewkit_canvas'
  | 'ui.markdown_fence'
  | 'inbox.emit_signed_decision'
  | 'inbox.enqueue_card'
  | 'core.note.read'
  | 'core.note.open'
  | 'core.note.stage_draft'
  | 'outbox.enqueue_praxis_trigger'
  | 'mtls.engine_rpc'
  | 'export.static_bundle'
  | 'export.tlp_feed'
  | 'oikos_egress_fetch';

export interface PluginSignatureAttestation {
  cosign_bundle_digest: string;
  signing_identity: string;
  oidc_issuer: string;
  kyverno_policy_verified: boolean;
}

export interface PluginSandboxConfig {
  runtime_class?: 'kata-clh';
  image_reference: string;
  image_digest: string;
  signature_attestation: PluginSignatureAttestation;
  host_mounts: readonly string[];
  egress_allowlist: readonly string[];
}

export interface PluginTaxonomyManifest {
  $schema?: string;
  manifest_api: 'modulo.plugin-v1';
  id: string;
  version: string;
  title: string;
  description?: string;
  archetype: PluginArchetype;
  hub: PluginHub;
  off_hours_visible: boolean;
  runtime: PluginRuntimeTier;
  storage: PluginStorage;
  max_exposure: PluginMaxExposure;
  engine_bridges?: readonly string[];
  capabilities: readonly PluginCapability[];
  replaces_blueprint?: boolean;
  owner_isolation_verified: boolean;
  adr_reference?: string;
  route?: string;
  nav_order?: number;
  sandbox?: PluginSandboxConfig;
}

export const SCHEMA_ID = 'https://krasforge.local/schemas/modulo.plugin-v1.json';
export const MANIFEST_API_V1 = 'modulo.plugin-v1';

export const VALID_ARCHETYPES: readonly PluginArchetype[] = [
  'surface',
  'block',
  'card',
  'bridge',
  'ingest',
  'publish',
  'hook',
];

export const UI_HUBS: readonly UiPluginHub[] = [
  'time_tasks',
  'inbox',
  'work_missions',
  'knowledge',
  'media',
  'life',
];

export const VALID_HUBS: readonly PluginHub[] = [...UI_HUBS, 'platform'];

export const VALID_STORAGES: readonly PluginStorage[] = [
  'stateless_projector',
  'core_typed',
  'plugin_state_v1',
  'isolated_schema',
];

export const VALID_EXPOSURES: readonly PluginMaxExposure[] = [
  'public_eligible',
  'personal_private',
  'tlp_restricted',
];

export const VALID_RUNTIMES: readonly PluginRuntimeTier[] = [
  'first_party',
  'sandboxed_kata',
];

export const VALID_CAPABILITIES: readonly PluginCapability[] = [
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

/** Fail-closed Archetype-to-Capability matrix (ADR-0013 §3). */
export const ARCHETYPE_CAPABILITY_MATRIX: Readonly<Record<PluginArchetype, readonly PluginCapability[]>> = {
  surface: [
    'ui.hub_panel',
    'ui.viewkit_canvas',
    'inbox.enqueue_card',
    'core.note.read',
    'core.note.open',
    'core.note.stage_draft',
    'outbox.enqueue_praxis_trigger',
  ],
  block: [
    'ui.markdown_fence',
    'core.note.read',
    'core.note.open',
  ],
  card: [
    'inbox.emit_signed_decision',
    'core.note.read',
    'core.note.open',
    'outbox.enqueue_praxis_trigger',
  ],
  bridge: [
    'mtls.engine_rpc',
    'outbox.enqueue_praxis_trigger',
    'inbox.enqueue_card',
  ],
  ingest: [
    'core.note.read',
    'core.note.open',
    'core.note.stage_draft',
    'inbox.enqueue_card',
    'oikos_egress_fetch',
  ],
  publish: [
    'core.note.read',
    'core.note.open',
    'export.static_bundle',
    'export.tlp_feed',
    'oikos_egress_fetch',
  ],
  hook: [
    'outbox.enqueue_praxis_trigger',
    'inbox.enqueue_card',
  ],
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

export function isCapabilityAllowedForArchetype(
  archetype: PluginArchetype,
  capability: string,
): boolean {
  const allowed = ARCHETYPE_CAPABILITY_MATRIX[archetype];
  return Boolean(allowed && (allowed as readonly string[]).includes(capability));
}

/** Validates an untrusted object against ADR-0013 (`modulo.plugin-v1`). Returns [] when valid. */
export function validatePluginTaxonomyManifest(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return ['Manifest must be a JSON object.'];
  }
  const obj = raw as Record<string, unknown>;
  const problems: string[] = [];

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      problems.push(`Unknown manifest property "${key}".`);
    }
  }

  if (obj.$schema !== undefined && obj.$schema !== SCHEMA_ID) {
    problems.push(`$schema must equal "${SCHEMA_ID}".`);
  }
  if (obj.manifest_api !== MANIFEST_API_V1) {
    problems.push(`manifest_api must equal "${MANIFEST_API_V1}".`);
  }
  if (typeof obj.id !== 'string' || !PLUGIN_ID_RE.test(obj.id)) {
    problems.push(`id "${String(obj.id)}" must match <domain>.<name> lowercase format.`);
  }
  if (typeof obj.version !== 'string' || !SEMVER_RE.test(obj.version)) {
    problems.push(`version "${String(obj.version)}" must be valid SemVer.`);
  }
  if (typeof obj.title !== 'string' || obj.title.trim().length === 0 || obj.title.length > 120) {
    problems.push('title is required and must be 1..120 characters.');
  }
  if (obj.description !== undefined && (typeof obj.description !== 'string' || obj.description.length > 500)) {
    problems.push('description must be a string of at most 500 characters.');
  }
  if (typeof obj.off_hours_visible !== 'boolean') {
    problems.push('off_hours_visible must be a boolean.');
  }
  if (typeof obj.owner_isolation_verified !== 'boolean') {
    problems.push('owner_isolation_verified must be a boolean.');
  }
  if (obj.replaces_blueprint !== undefined && typeof obj.replaces_blueprint !== 'boolean') {
    problems.push('replaces_blueprint must be a boolean.');
  }
  if (obj.route !== undefined && (typeof obj.route !== 'string' || !ROUTE_RE.test(obj.route))) {
    problems.push(`route "${String(obj.route)}" must start with /app/.`);
  }
  if (obj.nav_order !== undefined && (typeof obj.nav_order !== 'number' || !Number.isInteger(obj.nav_order) || obj.nav_order < 0 || obj.nav_order > 10000)) {
    problems.push('nav_order must be an integer between 0 and 10000.');
  }

  // Axis 1: Archetype
  const validArchetype = typeof obj.archetype === 'string' && (VALID_ARCHETYPES as readonly string[]).includes(obj.archetype);
  if (!validArchetype) {
    problems.push(`archetype "${String(obj.archetype)}" is not in [${VALID_ARCHETYPES.join(', ')}].`);
  }

  // Axis 2: Hub
  const validHub = typeof obj.hub === 'string' && (VALID_HUBS as readonly string[]).includes(obj.hub);
  if (!validHub) {
    problems.push(`hub "${String(obj.hub)}" is not in [${VALID_HUBS.join(', ')}].`);
  }

  // Axis 3: Storage & max_exposure
  if (typeof obj.storage !== 'string' || !(VALID_STORAGES as readonly string[]).includes(obj.storage)) {
    problems.push(`storage "${String(obj.storage)}" is not in [${VALID_STORAGES.join(', ')}].`);
  }
  if (typeof obj.max_exposure !== 'string' || !(VALID_EXPOSURES as readonly string[]).includes(obj.max_exposure)) {
    problems.push(`max_exposure "${String(obj.max_exposure)}" is not in [${VALID_EXPOSURES.join(', ')}].`);
  }

  // Axis 4: Runtime (core is explicitly rejected)
  if (obj.runtime === 'core') {
    problems.push('runtime "core" is forbidden: core primitives are not plugins (ADR-0013 Axis 4).');
  } else if (typeof obj.runtime !== 'string' || !(VALID_RUNTIMES as readonly string[]).includes(obj.runtime)) {
    problems.push('runtime must be "first_party" or "sandboxed_kata".');
  }

  // engine_bridges
  if (obj.engine_bridges !== undefined) {
    if (!Array.isArray(obj.engine_bridges)) {
      problems.push('engine_bridges must be an array.');
    } else {
      const seenBridges = new Set<string>();
      for (const scope of obj.engine_bridges) {
        if (typeof scope !== 'string' || !ENGINE_BRIDGE_RE.test(scope)) {
          problems.push(`Invalid engine_bridges scope "${String(scope)}".`);
          continue;
        }
        if (seenBridges.has(scope)) {
          problems.push(`Duplicate engine_bridges scope "${scope}".`);
        }
        seenBridges.add(scope);
        if (obj.hub === 'media' && scope.startsWith('noesis:')) {
          problems.push(`Media hub plugin cannot declare Noesis bridge scope "${scope}" (MODULO-INV-04).`);
        }
      }
    }
  }

  // capabilities + fail-closed Archetype-to-Capability matrix
  const caps: string[] = [];
  if (!Array.isArray(obj.capabilities)) {
    problems.push('capabilities must be an array.');
  } else {
    const seenCaps = new Set<string>();
    for (const cap of obj.capabilities) {
      if (typeof cap !== 'string' || !(VALID_CAPABILITIES as readonly string[]).includes(cap)) {
        problems.push(`Unknown capability "${String(cap)}" (fail-closed vocabulary).`);
        continue;
      }
      if (seenCaps.has(cap)) {
        problems.push(`Duplicate capability "${cap}".`);
      }
      seenCaps.add(cap);
      caps.push(cap);
      if (validArchetype && !isCapabilityAllowedForArchetype(obj.archetype as PluginArchetype, cap)) {
        problems.push(`Archetype "${String(obj.archetype)}" is forbidden from declaring capability "${cap}".`);
      }
    }
  }

  // Archetype structural invariants
  if (validArchetype && validHub) {
    const archetype = obj.archetype as PluginArchetype;
    if ((archetype === 'surface' || archetype === 'block') && obj.hub === 'platform') {
      problems.push(`UI archetype "${archetype}" must mount in one of the 6 UI hubs, not "platform".`);
    }
    if (archetype === 'card' && obj.hub !== 'inbox') {
      problems.push('Archetype "card" must mount strictly in hub "inbox".');
    }
    if (archetype === 'bridge') {
      if (obj.hub !== 'platform') problems.push('Archetype "bridge" must declare hub "platform".');
      if (obj.storage !== 'stateless_projector') problems.push('Archetype "bridge" must use storage "stateless_projector".');
      if (obj.runtime !== 'first_party') problems.push('Archetype "bridge" must use runtime "first_party".');
      if (!caps.includes('mtls.engine_rpc')) problems.push('Archetype "bridge" must declare capability "mtls.engine_rpc".');
    }
    if (archetype === 'hook' && obj.hub !== 'platform') {
      problems.push('Archetype "hook" must declare hub "platform".');
    }
  }

  // isolated_schema ADR & RLS requirements
  if (obj.storage === 'isolated_schema') {
    if (obj.runtime !== 'first_party') {
      problems.push('storage "isolated_schema" is forbidden for non-first_party runtimes.');
    }
    if (obj.owner_isolation_verified !== true) {
      problems.push('storage "isolated_schema" requires owner_isolation_verified = true.');
    }
    if (typeof obj.adr_reference !== 'string' || !ADR_REF_RE.test(obj.adr_reference)) {
      problems.push('storage "isolated_schema" requires a valid adr_reference (e.g., ADR-0011).');
    }
  }

  // sandboxed_kata admission constraints
  if (obj.runtime === 'sandboxed_kata') {
    if (caps.includes('mtls.engine_rpc')) {
      problems.push('sandboxed_kata plugins may never declare capability "mtls.engine_rpc".');
    }
    if (!obj.sandbox || typeof obj.sandbox !== 'object' || Array.isArray(obj.sandbox)) {
      problems.push('sandboxed_kata runtime requires a "sandbox" isolation block.');
    } else {
      validateSandboxBlock(obj.sandbox as Record<string, unknown>, caps, problems);
    }
  }

  return problems;
}

function validateSandboxBlock(
  sandbox: Record<string, unknown>,
  caps: readonly string[],
  problems: string[],
): void {
  for (const key of Object.keys(sandbox)) {
    if (!ALLOWED_SANDBOX_KEYS.has(key)) {
      problems.push(`Unknown sandbox property "${key}".`);
    }
  }
  if (sandbox.runtime_class !== undefined && sandbox.runtime_class !== 'kata-clh') {
    problems.push('sandbox.runtime_class must be "kata-clh".');
  }
  if (typeof sandbox.image_reference !== 'string' || !PINNED_OCI_RE.test(sandbox.image_reference)) {
    problems.push('sandbox.image_reference must be pinned by @sha256:<64-hex> digest.');
  }
  if (typeof sandbox.image_digest !== 'string' || !SHA256_RE.test(sandbox.image_digest)) {
    problems.push('sandbox.image_digest must match sha256:<64-hex>.');
  } else if (
    typeof sandbox.image_reference === 'string' &&
    sandbox.image_reference.includes('@') &&
    !sandbox.image_reference.endsWith(`@${sandbox.image_digest}`)
  ) {
    problems.push('sandbox.image_reference digest does not match sandbox.image_digest.');
  }

  const att = sandbox.signature_attestation;
  if (!att || typeof att !== 'object' || Array.isArray(att)) {
    problems.push('sandbox.signature_attestation is required for sandboxed_kata plugins.');
  } else {
    const a = att as Record<string, unknown>;
    for (const key of Object.keys(a)) {
      if (!ALLOWED_ATTESTATION_KEYS.has(key)) {
        problems.push(`Unknown signature_attestation property "${key}".`);
      }
    }
    if (typeof a.cosign_bundle_digest !== 'string' || !SHA256_RE.test(a.cosign_bundle_digest)) {
      problems.push('sandbox.signature_attestation.cosign_bundle_digest must match sha256:<64-hex>.');
    }
    if (typeof a.signing_identity !== 'string' || a.signing_identity.trim().length === 0) {
      problems.push('sandbox.signature_attestation.signing_identity is required.');
    }
    if (typeof a.oidc_issuer !== 'string' || !a.oidc_issuer.startsWith('https://')) {
      problems.push('sandbox.signature_attestation.oidc_issuer must be an https:// URL.');
    }
    if (a.kyverno_policy_verified !== true) {
      problems.push('sandbox.signature_attestation.kyverno_policy_verified must be true.');
    }
  }

  if (!Array.isArray(sandbox.host_mounts) || sandbox.host_mounts.length > 0) {
    problems.push('sandbox.host_mounts must be an empty array (zero host mounts permitted).');
  }

  if (!Array.isArray(sandbox.egress_allowlist)) {
    problems.push('sandbox.egress_allowlist must be an array.');
  } else {
    if (sandbox.egress_allowlist.length > 0 && !caps.includes('oikos_egress_fetch')) {
      problems.push('sandbox.egress_allowlist requires capability "oikos_egress_fetch".');
    }
    for (const domain of sandbox.egress_allowlist) {
      if (typeof domain !== 'string' || !FQDN_RE.test(domain) || PRIVATE_HOST_RE.test(domain)) {
        problems.push(`sandbox.egress_allowlist entry "${String(domain)}" is not an allowed public FQDN.`);
      }
    }
  }
}

/** Maps ADR-0013 canonical UI hub IDs to Modulo frontend `modes.ts` rail mode IDs. */
export const HUB_TO_MODE_ID: Readonly<Record<UiPluginHub, string>> = {
  time_tasks: 'time-tasks',
  inbox: 'inbox',
  work_missions: 'work',
  knowledge: 'knowledge',
  media: 'media',
  life: 'life',
};

export const MODE_TO_HUB_ID: Readonly<Record<string, UiPluginHub>> = {
  'time-tasks': 'time_tasks',
  inbox: 'inbox',
  work: 'work_missions',
  knowledge: 'knowledge',
  media: 'media',
  life: 'life',
};

export function hubIdToModeId(hub: UiPluginHub): string {
  return HUB_TO_MODE_ID[hub];
}

export interface HubNavEntry {
  id: string;
  title: string;
  archetype: PluginArchetype;
  hub: PluginHub;
  modeId: string;
  offHoursVisible: boolean;
  maxExposure: PluginMaxExposure;
  storage: PluginStorage;
  runtime: PluginRuntimeTier;
  route?: string;
  navOrder: number;
}

export interface SixHubNavRegistry {
  hubs: Readonly<Record<UiPluginHub, readonly HubNavEntry[]>>;
  platform: readonly HubNavEntry[];
  byId: Readonly<Record<string, HubNavEntry>>;
}

/**
 * Deterministically builds the 6-Hub navigation + headless platform registry from validated
 * ADR-0013 manifests.
 */
export function buildSixHubNavRegistry(
  manifests: readonly PluginTaxonomyManifest[],
): SixHubNavRegistry {
  const hubs: Record<UiPluginHub, HubNavEntry[]> = {
    time_tasks: [],
    inbox: [],
    work_missions: [],
    knowledge: [],
    media: [],
    life: [],
  };
  const platform: HubNavEntry[] = [];
  const byId: Record<string, HubNavEntry> = {};

  const sorted = [...manifests].sort((a, b) => {
    const orderDiff = (a.nav_order ?? 100) - (b.nav_order ?? 100);
    return orderDiff !== 0 ? orderDiff : a.id.localeCompare(b.id);
  });

  for (const manifest of sorted) {
    const entry: HubNavEntry = {
      id: manifest.id,
      title: manifest.title,
      archetype: manifest.archetype,
      hub: manifest.hub,
      modeId: manifest.hub === 'platform' ? 'platform' : HUB_TO_MODE_ID[manifest.hub],
      offHoursVisible: manifest.off_hours_visible,
      maxExposure: manifest.max_exposure,
      storage: manifest.storage,
      runtime: manifest.runtime,
      ...(manifest.route ? { route: manifest.route } : {}),
      navOrder: manifest.nav_order ?? 100,
    };
    byId[entry.id] = entry;
    if (manifest.hub === 'platform') {
      platform.push(entry);
    } else {
      hubs[manifest.hub].push(entry);
    }
  }

  return { hubs, platform, byId };
}

/** Applies the Standard or Off-Hours Focus Lens to the 6-Hub navigation registry. */
export function filterRegistryForLens(
  registry: SixHubNavRegistry,
  lens: 'standard' | 'off-hours',
): SixHubNavRegistry {
  if (lens === 'standard') return registry;
  const filteredHubs = {} as Record<UiPluginHub, readonly HubNavEntry[]>;
  const byId: Record<string, HubNavEntry> = {};
  for (const hub of UI_HUBS) {
    const visible = registry.hubs[hub].filter((entry) => entry.offHoursVisible);
    filteredHubs[hub] = visible;
    for (const entry of visible) byId[entry.id] = entry;
  }
  for (const entry of registry.platform) {
    byId[entry.id] = entry;
  }
  return {
    hubs: filteredHubs,
    platform: registry.platform,
    byId,
  };
}
