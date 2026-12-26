import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkDirectDbFsBypass,
  CLOSED_WORLD_PACK_QUOTAS,
  validateClosedWorldPlugin,
  validateClosedWorldRegistry,
} from '../../../../../scripts/modulo-plugin-lint.mjs';

const registryPath = resolve(process.cwd(), '..', 'shared', 'plugins', 'closed-world-registry-200.json');
const registry = JSON.parse(readFileSync(registryPath, 'utf8'));

describe('ADR-0020 200-plugin closed-world taxonomy registry & Closure Gate against #201', () => {
  it('validates all 200 canonical plugins (#001-#200) across all 16 packs with zero violations', () => {
    expect(validateClosedWorldRegistry(registry)).toEqual([]);
    expect(registry.plugins).toHaveLength(200);

    const counts: Record<string, number> = {};
    for (const p of registry.plugins) {
      counts[p.pack] = (counts[p.pack] ?? 0) + 1;
    }
    expect(counts).toEqual(CLOSED_WORLD_PACK_QUOTAS);

    expect(registry.plugins[0].id).toBe('notes.markdown_editor');
    expect(registry.plugins[45].id).toBe('inbox.mev_alpha_promoter');
    expect(registry.plugins[172].id).toBe('physical.home_iot_energy_bridge');
    expect(registry.plugins[179].id).toBe('physical.weather_environmental_feed');
    expect(registry.plugins[180].id).toBe('lab_bench.parts_bom_fab_manager');
    expect(registry.plugins[185].id).toBe('lab_bench.mechatronics_fab_notebook');
    expect(registry.plugins[186].id).toBe('core_ops.tlp_custody_firewall');
    expect(registry.plugins[199].id).toBe('core_ops.self_audit_telemetry');

    // ADR-0017 (MODULO-230) plugins map cleanly inside the exact 200-plugin closed-world registry
    const choraExplorer = registry.plugins.find((p: { id: string }) => p.id === 'knowledge.chora_graph_explorer');
    const choraSweep = registry.plugins.find((p: { id: string }) => p.id === 'engineering.chora_sweep_dashboard');
    const unifiedInbox = registry.plugins.find((p: { id: string }) => p.id === 'inbox.unified_triage_queue');
    expect(choraExplorer?.plugin_number).toBe(15);
    expect(choraSweep?.legacy_aliases).toContain('engineering.sim_envelope_block');
    expect(unifiedInbox?.legacy_aliases).toContain('inbox.chora_missing_params');

    // ADR-0021 (LOGOS-223, 226, 227, 238) canonical slots preserve exact 200-plugin closure & 0 SQL writes
    const clingoPlanner = registry.plugins.find((p: { id: string }) => p.id === 'execution.clingo_cycle_planner');
    const logosWorkbench = registry.plugins.find((p: { id: string }) => p.id === 'engineering.logos_proof_workbench');
    const glossaDiff = registry.plugins.find((p: { id: string }) => p.id === 'engineering.glossa_lowering_diff');
    const optDesk = registry.plugins.find((p: { id: string }) => p.id === 'data_science.optimization_solver_desk');
    expect(clingoPlanner?.plugin_number).toBe(33);
    expect(unifiedInbox?.plugin_number).toBe(43);
    expect(logosWorkbench?.plugin_number).toBe(59);
    expect(logosWorkbench?.custody.role).toBe('stateless_projector');
    expect(logosWorkbench?.custody.sql_write_permissions).toEqual([]);
    expect(glossaDiff?.plugin_number).toBe(60);
    expect(glossaDiff?.custody.role).toBe('stateless_projector');
    expect(glossaDiff?.custody.sql_write_permissions).toEqual([]);
    expect(optDesk?.plugin_number).toBe(100);

    // ADR-0022 (LAPLACE-313) canonical slots (#045, #062, #070) preserve exact 200-plugin closure & #062 0 SQL writes
    const basanosJudge = registry.plugins.find((p: { id: string }) => p.id === 'inbox.basanos_severity_judge');
    const laplaceViewer = registry.plugins.find((p: { id: string }) => p.id === 'engineering.laplace_trace_viewer');
    const postmortemDesk = registry.plugins.find((p: { id: string }) => p.id === 'engineering.incident_postmortem_desk');
    expect(basanosJudge?.plugin_number).toBe(45);
    expect(basanosJudge?.legacy_aliases).toContain('inbox.basanos_finding_triage');
    expect(laplaceViewer?.plugin_number).toBe(62);
    expect(laplaceViewer?.custody.role).toBe('stateless_projector');
    expect(laplaceViewer?.custody.sql_write_permissions).toEqual([]);
    expect(postmortemDesk?.plugin_number).toBe(70);
  });

  it('blocks plugin #201 with CLOSED_WORLD_PLUGIN_201_BLOCKED unless accompanied by a valid ADR amendment', () => {
    const plugin201 = {
      ...structuredClone(registry.plugins[0]),
      plugin_number: 201,
      id: 'notes.sprawl_201',
      telemetry: {
        otlp_zero_content: true,
        span_prefix: 'aristoteles.modulo.notes.sprawl_201',
      },
    };

    const blocked = validateClosedWorldPlugin(plugin201);
    expect(blocked.some((v) => v.code === 'CLOSED_WORLD_PLUGIN_201_BLOCKED')).toBe(true);

    const mutatedRegistry = {
      ...registry,
      plugins: [...registry.plugins, plugin201],
    };
    const regBlocked = validateClosedWorldRegistry(mutatedRegistry);
    expect(regBlocked.some((v) => v.code === 'CLOSED_WORLD_PLUGIN_201_BLOCKED')).toBe(true);

    const validAmendment = {
      adrId: 'ADR-0021',
      justification: 'Formal proof that capability cannot be built on #190, #084, or #092.',
      cannotUseCustomEntityBuilder190: true,
      cannotUseWasmPolyglotRunner084: true,
      cannotUseDeclarativeProtocolBridge092: true,
    };
    expect(validateClosedWorldPlugin(plugin201, validAmendment)).toEqual([]);
  });

  it('enforces stateless_projector read-only, WASM zero-ambient-authority, and SAB-LIFE-03 DB/FS bypass refusal', () => {
    const statelessWrite = structuredClone(
      registry.plugins.find((p: { id: string }) => p.id === 'knowledge.chora_graph_explorer'),
    );
    statelessWrite.custody.sql_write_permissions = ['postgres:notes:write'];
    expect(
      validateClosedWorldPlugin(statelessWrite).some(
        (v) => v.code === 'STATELESS_PROJECTOR_WRITE_FORBIDDEN',
      ),
    ).toBe(true);

    const wasmSabotage = structuredClone(
      registry.plugins.find((p: { id: string }) => p.id === 'workflows.wasm_polyglot_runner'),
    );
    wasmSabotage.runtime.wasm_fuel_limit = 0;
    wasmSabotage.runtime.wasi_imports = ['wasi_snapshot_preview1.fd_write'];
    wasmSabotage.custody.allow_outbound_network = true;
    const wasmViolations = validateClosedWorldPlugin(wasmSabotage);
    expect(
      wasmViolations.filter((v) => v.code === 'WASM_AMBIENT_AUTHORITY_FORBIDDEN').length,
    ).toBeGreaterThanOrEqual(3);

    const bypassViolations = checkDirectDbFsBypass('notes.daily_journal', [
      '@modulo/core',
      'pg',
      'neo4j-driver',
      'std::fs',
    ]);
    expect(bypassViolations).toHaveLength(3);
    expect(bypassViolations.every((v) => v.code === 'DIRECT_DB_FS_BYPASS_FORBIDDEN')).toBe(true);
  });
});
