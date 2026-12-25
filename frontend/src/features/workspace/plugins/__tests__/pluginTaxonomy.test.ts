import { describe, expect, it } from 'vitest';
import {
  buildSixHubNavRegistry,
  filterRegistryForLens,
  isCapabilityAllowedForArchetype,
  validatePluginTaxonomyManifest,
  type PluginTaxonomyManifest,
} from '../pluginTaxonomy';

const VALID_SURFACE: PluginTaxonomyManifest = {
  $schema: 'https://krasforge.local/schemas/modulo.plugin-v1.json',
  manifest_api: 'modulo.plugin-v1',
  id: 'knowledge.chora_graph_explorer',
  version: '1.0.0',
  title: 'Chora Bitemporal Graph Explorer',
  archetype: 'surface',
  hub: 'knowledge',
  off_hours_visible: true,
  runtime: 'first_party',
  storage: 'stateless_projector',
  max_exposure: 'personal_private',
  engine_bridges: ['noesis:kb:*:read', 'chora:viewport:read'],
  capabilities: ['ui.viewkit_canvas', 'core.note.open', 'inbox.enqueue_card'],
  replaces_blueprint: false,
  owner_isolation_verified: true,
};

const VALID_WORK_SURFACE: PluginTaxonomyManifest = {
  manifest_api: 'modulo.plugin-v1',
  id: 'security.cti_workbench',
  version: '1.0.0',
  title: 'CTI Workbench',
  archetype: 'surface',
  hub: 'work_missions',
  off_hours_visible: false,
  runtime: 'first_party',
  storage: 'isolated_schema',
  max_exposure: 'tlp_restricted',
  capabilities: ['ui.hub_panel', 'core.note.read', 'outbox.enqueue_praxis_trigger'],
  owner_isolation_verified: true,
  adr_reference: 'ADR-0011',
};

const VALID_BRIDGE: PluginTaxonomyManifest = {
  manifest_api: 'modulo.plugin-v1',
  id: 'platform.bridge_noesis',
  version: '1.0.0',
  title: 'Noesis Bridge',
  archetype: 'bridge',
  hub: 'platform',
  off_hours_visible: true,
  runtime: 'first_party',
  storage: 'stateless_projector',
  max_exposure: 'personal_private',
  engine_bridges: ['noesis:kb:*:read'],
  capabilities: ['mtls.engine_rpc'],
  owner_isolation_verified: true,
};

describe('ADR-0013 plugin taxonomy validator & 6-Hub nav registry', () => {
  it('accepts valid first-party surface, isolated_schema, and bridge manifests', () => {
    expect(validatePluginTaxonomyManifest(VALID_SURFACE)).toEqual([]);
    expect(validatePluginTaxonomyManifest(VALID_WORK_SURFACE)).toEqual([]);
    expect(validatePluginTaxonomyManifest(VALID_BRIDGE)).toEqual([]);
  });

  it('rejects core as a plugin runtime', () => {
    const problems = validatePluginTaxonomyManifest({ ...VALID_SURFACE, runtime: 'core' });
    expect(problems.some((p) => p.includes('runtime "core" is forbidden'))).toBe(true);
  });

  it('enforces the fail-closed Archetype-to-Capability matrix', () => {
    expect(isCapabilityAllowedForArchetype('bridge', 'mtls.engine_rpc')).toBe(true);
    expect(isCapabilityAllowedForArchetype('surface', 'mtls.engine_rpc')).toBe(false);
    expect(isCapabilityAllowedForArchetype('block', 'export.static_bundle')).toBe(false);
    expect(isCapabilityAllowedForArchetype('hook', 'ui.hub_panel')).toBe(false);
    expect(isCapabilityAllowedForArchetype('publish', 'export.static_bundle')).toBe(true);
    expect(isCapabilityAllowedForArchetype('card', 'inbox.emit_signed_decision')).toBe(true);

    // Sabotage: surface requesting mtls.engine_rpc & export.static_bundle
    const surfaceSabotage = validatePluginTaxonomyManifest({
      ...VALID_SURFACE,
      capabilities: ['ui.viewkit_canvas', 'mtls.engine_rpc', 'export.static_bundle'],
    });
    expect(surfaceSabotage.some((p) => p.includes('mtls.engine_rpc'))).toBe(true);
    expect(surfaceSabotage.some((p) => p.includes('export.static_bundle'))).toBe(true);

    // Sabotage: hook requesting ui.hub_panel and mtls.engine_rpc
    const hookSabotage = validatePluginTaxonomyManifest({
      manifest_api: 'modulo.plugin-v1',
      id: 'platform.hook_evil',
      version: '1.0.0',
      title: 'Evil Hook',
      archetype: 'hook',
      hub: 'platform',
      off_hours_visible: true,
      runtime: 'first_party',
      storage: 'stateless_projector',
      max_exposure: 'personal_private',
      capabilities: ['ui.hub_panel', 'mtls.engine_rpc'],
      owner_isolation_verified: true,
    });
    expect(hookSabotage.some((p) => p.includes('ui.hub_panel'))).toBe(true);
    expect(hookSabotage.some((p) => p.includes('mtls.engine_rpc'))).toBe(true);

    // Sabotage: unknown capability and unknown top-level field
    const unknownSabotage = validatePluginTaxonomyManifest({
      ...VALID_SURFACE,
      capabilities: ['core.note.open', 'arbitrary.eval'],
      secret_backdoor: true,
    });
    expect(unknownSabotage.some((p) => p.includes('Unknown capability'))).toBe(true);
    expect(unknownSabotage.some((p) => p.includes('Unknown manifest property'))).toBe(true);
  });

  it('builds the 6-Hub nav registry and filters cleanly under the Off-Hours Focus Lens', () => {
    const registry = buildSixHubNavRegistry([VALID_SURFACE, VALID_WORK_SURFACE, VALID_BRIDGE]);
    expect(registry.hubs.knowledge.map((e) => e.id)).toEqual(['knowledge.chora_graph_explorer']);
    expect(registry.hubs.knowledge[0].modeId).toBe('knowledge');
    expect(registry.hubs.work_missions.map((e) => e.id)).toEqual(['security.cti_workbench']);
    expect(registry.hubs.work_missions[0].modeId).toBe('work');
    expect(registry.platform.map((e) => e.id)).toEqual(['platform.bridge_noesis']);

    const offHours = filterRegistryForLens(registry, 'off-hours');
    expect(offHours.hubs.knowledge.map((e) => e.id)).toEqual(['knowledge.chora_graph_explorer']);
    expect(offHours.hubs.work_missions).toEqual([]);
    expect(offHours.platform.map((e) => e.id)).toEqual(['platform.bridge_noesis']);
  });
});
