import { describe, expect, it } from 'vitest';
import {
  buildSixHubNavRegistry,
  filterRegistryForLens,
  isCapabilityAllowedForArchetype,
  VALID_ARCHETYPES,
  VALID_HUBS,
  validatePluginTaxonomyManifest,
  type PluginTaxonomyManifest,
} from '../pluginTaxonomy';
import {
  allTaxonomyManifests,
  isTaxonomyPluginVisibleInLens,
  taxonomyEntriesByArchetype,
  taxonomyEntriesForHub,
  taxonomyRegistryForLens,
} from '../taxonomyRegistryLookup';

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

  it('wires all 45 migrated first-party manifests into the 6-Hub navigation & Off-Hours Focus Lens registry', () => {
    const manifests = allTaxonomyManifests();
    expect(manifests.length).toBe(45);

    // ADR-0014 (MODULO-224) observability plugins are wired with fail-closed storage & lens rules
    const traceInspector = manifests.find((m) => m.id === 'platform.trace_inspector');
    expect(traceInspector).toBeDefined();
    expect(traceInspector?.archetype).toBe('surface');
    expect(traceInspector?.hub).toBe('work_missions');
    expect(traceInspector?.storage).toBe('stateless_projector');
    expect(traceInspector?.off_hours_visible).toBe(false);
    expect(traceInspector?.capabilities).not.toContain('mtls.engine_rpc');

    const agentAnomaly = manifests.find((m) => m.id === 'inbox.agent_anomaly');
    expect(agentAnomaly).toBeDefined();
    expect(agentAnomaly?.archetype).toBe('card');
    expect(agentAnomaly?.hub).toBe('inbox');
    expect(agentAnomaly?.storage).toBe('core_typed');
    expect(agentAnomaly?.off_hours_visible).toBe(false);

    const domainIAlpha = manifests.find((m) => m.id === 'inbox.domain_i_alpha_review');
    expect(domainIAlpha).toBeDefined();
    expect(domainIAlpha?.archetype).toBe('card');
    expect(domainIAlpha?.hub).toBe('inbox');
    expect(domainIAlpha?.storage).toBe('core_typed');
    expect(domainIAlpha?.max_exposure).toBe('personal_private');
    expect(domainIAlpha?.off_hours_visible).toBe(false);
    expect(domainIAlpha?.capabilities).toContain('inbox.emit_signed_decision');
    expect(domainIAlpha?.engine_bridges).toEqual(['praxis:mev:read', 'basanos:fork_delta:read']);

    const domainIVSignoff = manifests.find((m) => m.id === 'inbox.domain_iv_signoff');
    expect(domainIVSignoff).toBeDefined();
    expect(domainIVSignoff?.archetype).toBe('card');
    expect(domainIVSignoff?.hub).toBe('inbox');
    expect(domainIVSignoff?.storage).toBe('core_typed');
    expect(domainIVSignoff?.max_exposure).toBe('personal_private');
    expect(domainIVSignoff?.off_hours_visible).toBe(false);
    expect(domainIVSignoff?.capabilities).toContain('inbox.emit_signed_decision');
    expect(domainIVSignoff?.engine_bridges).toEqual(['morphe:signoff:read', 'chora:physics:read']);

    const simEnvelopeBlock = manifests.find((m) => m.id === 'engineering.sim_envelope_block');
    expect(simEnvelopeBlock).toBeDefined();
    expect(simEnvelopeBlock?.archetype).toBe('block');
    expect(simEnvelopeBlock?.hub).toBe('work_missions');
    expect(simEnvelopeBlock?.storage).toBe('stateless_projector');
    expect(simEnvelopeBlock?.max_exposure).toBe('personal_private');
    expect(simEnvelopeBlock?.off_hours_visible).toBe(false);
    expect(simEnvelopeBlock?.capabilities).toContain('ui.markdown_fence');

    const choraMissingParams = manifests.find((m) => m.id === 'inbox.chora_missing_params');
    expect(choraMissingParams).toBeDefined();
    expect(choraMissingParams?.archetype).toBe('card');
    expect(choraMissingParams?.hub).toBe('inbox');
    expect(choraMissingParams?.storage).toBe('core_typed');
    expect(choraMissingParams?.max_exposure).toBe('personal_private');
    expect(choraMissingParams?.off_hours_visible).toBe(false);
    expect(choraMissingParams?.capabilities).toContain('inbox.emit_signed_decision');

    // ADR-0021 (LOGOS-226, 227, 238) Logos stateless workbenches & optimization desk
    const logosProof = manifests.find((m) => m.id === 'engineering.logos_proof_workbench');
    expect(logosProof).toBeDefined();
    expect(logosProof?.archetype).toBe('surface');
    expect(logosProof?.hub).toBe('work_missions');
    expect(logosProof?.storage).toBe('stateless_projector');
    expect(logosProof?.off_hours_visible).toBe(false);
    expect(logosProof?.capabilities).not.toContain('mtls.engine_rpc');

    const glossaDiff = manifests.find((m) => m.id === 'engineering.glossa_lowering_diff');
    expect(glossaDiff).toBeDefined();
    expect(glossaDiff?.archetype).toBe('surface');
    expect(glossaDiff?.hub).toBe('work_missions');
    expect(glossaDiff?.storage).toBe('stateless_projector');
    expect(glossaDiff?.off_hours_visible).toBe(false);

    const solverDesk = manifests.find((m) => m.id === 'data_science.optimization_solver_desk');
    expect(solverDesk).toBeDefined();
    expect(solverDesk?.archetype).toBe('surface');
    expect(solverDesk?.hub).toBe('work_missions');
    expect(solverDesk?.storage).toBe('stateless_projector');
    expect(solverDesk?.off_hours_visible).toBe(false);

    // ADR-0022 (LAPLACE-313) Laplace stateless trace viewer (#062) & incident postmortem desk (#070)
    const laplaceViewer = manifests.find((m) => m.id === 'engineering.laplace_trace_viewer');
    expect(laplaceViewer).toBeDefined();
    expect(laplaceViewer?.archetype).toBe('surface');
    expect(laplaceViewer?.hub).toBe('work_missions');
    expect(laplaceViewer?.storage).toBe('stateless_projector');
    expect(laplaceViewer?.max_exposure).toBe('tlp_restricted');
    expect(laplaceViewer?.off_hours_visible).toBe(false);
    expect(laplaceViewer?.capabilities).not.toContain('mtls.engine_rpc');

    const postmortemDesk = manifests.find((m) => m.id === 'engineering.incident_postmortem_desk');
    expect(postmortemDesk).toBeDefined();
    expect(postmortemDesk?.archetype).toBe('surface');
    expect(postmortemDesk?.hub).toBe('work_missions');
    expect(postmortemDesk?.storage).toBe('core_typed');
    expect(postmortemDesk?.max_exposure).toBe('tlp_restricted');
    expect(postmortemDesk?.off_hours_visible).toBe(false);

    // Every manifest passes validator with 0 problems
    for (const manifest of manifests) {
      expect(validatePluginTaxonomyManifest(manifest), manifest.id).toEqual([]);
    }

    // All 7 archetypes and all 6 hubs + platform are covered
    expect(new Set(manifests.map((m) => m.archetype))).toEqual(new Set(VALID_ARCHETYPES));
    expect(new Set(manifests.map((m) => m.hub))).toEqual(new Set(VALID_HUBS));

    // Mode ID aliases (`time-tasks`, `work`) resolve identically to canonical hub IDs
    expect(taxonomyEntriesForHub('time-tasks').map((e) => e.id)).toEqual(
      taxonomyEntriesForHub('time_tasks').map((e) => e.id),
    );
    expect(taxonomyEntriesForHub('work').map((e) => e.id)).toEqual(
      taxonomyEntriesForHub('work_missions').map((e) => e.id),
    );

    // All 8 bridge plugins live headless in platform
    const bridges = taxonomyEntriesByArchetype('bridge');
    expect(bridges.map((b) => b.id).sort()).toEqual([
      'platform.bridge_basanos',
      'platform.bridge_chora',
      'platform.bridge_laplace',
      'platform.bridge_logos',
      'platform.bridge_metron',
      'platform.bridge_morphe',
      'platform.bridge_noesis',
      'platform.bridge_praxis',
    ]);

    // Off-Hours Focus Lens hides work/engineering queues & cards while preserving personal hubs
    expect(isTaxonomyPluginVisibleInLens('security.cti_workbench', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('platform.trace_inspector', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.praxis_effect_release', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.basanos_finding_triage', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.agent_anomaly', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.domain_i_alpha_review', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.domain_iv_signoff', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('engineering.sim_envelope_block', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('inbox.chora_missing_params', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('engineering.logos_proof_workbench', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('engineering.glossa_lowering_diff', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('data_science.optimization_solver_desk', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('engineering.laplace_trace_viewer', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('engineering.incident_postmortem_desk', 'off-hours')).toBe(false);
    expect(isTaxonomyPluginVisibleInLens('life.finance_ledger_view', 'off-hours')).toBe(true);
    expect(isTaxonomyPluginVisibleInLens('media.leisure_packs_view', 'off-hours')).toBe(true);
    expect(isTaxonomyPluginVisibleInLens('knowledge.chora_graph_explorer', 'off-hours')).toBe(true);

    const offHours = taxonomyRegistryForLens('off-hours');
    expect(offHours.hubs.work_missions).toEqual([]);
    expect(offHours.hubs.life.length).toBe(3);
    expect(offHours.hubs.media.length).toBe(1);
    expect(offHours.platform.length).toBe(11);
  });
});
