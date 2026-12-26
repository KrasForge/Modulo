import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CLOSED_WORLD_16_PACKS,
  CLOSED_WORLD_200_BY_ID,
  CLOSED_WORLD_200_DEFINITIONS,
  CLOSED_WORLD_200_IDS,
  SOVEREIGN_OPS_LIFE_CANONICAL_PLUGIN_IDS,
} from '../../closedWorld200Plugins';
import { ClosedWorldPluginView } from '../../ClosedWorldPluginView';
import { PLUGINS } from '../../plugins';
import { CATALOG } from '../catalog';
import { PACKS } from '../packs';
import { closedWorld200Plugin } from '../builtins/closedWorld200Plugins';
import { manifestProblems, type PluginManifestV2 } from '../frame/manifest';
import manifestsJson from '../generated/manifests.json';
import type { PluginContext, ViewContribution } from '../types';

vi.mock('../../LifeCollectionView', () => ({
  LifeCollectionView: ({ config }: { config: { id: string; title: string } }) => (
    <div data-testid={`mock-collection-${config.id}`}>{config.title}</div>
  ),
}));

describe('ADR-0020 all 200 canonical plugins wired as first-class v2 Modulo plugins', () => {
  it('stays byte-for-byte in sync with shared/plugins/closed-world-registry-200.json', () => {
    const sharedText = readFileSync(
      resolve(process.cwd(), '..', 'shared', 'plugins', 'closed-world-registry-200.json'),
      'utf8',
    );
    const feCopyText = readFileSync(
      resolve(process.cwd(), 'src', 'features', 'workspace', 'plugins', 'generated', 'closed-world-registry-200.json'),
      'utf8',
    );
    expect(feCopyText).toBe(sharedText);
  });

  it('registers all 200 canonical plugins in PLUGINS, CATALOG, and generated v2 manifests.json with 0 problems', () => {
    expect(CLOSED_WORLD_200_DEFINITIONS).toHaveLength(200);
    expect(CLOSED_WORLD_200_IDS).toHaveLength(200);
    expect(CLOSED_WORLD_200_BY_ID.size).toBe(200);

    const pluginIds = new Set(PLUGINS.map((p) => p.id));
    const catalogById = new Map(CATALOG.map((m) => [m.id, m]));
    const manifestById = new Map((manifestsJson as unknown as PluginManifestV2[]).map((m) => [m.id, m]));

    for (const def of CLOSED_WORLD_200_DEFINITIONS) {
      expect(pluginIds.has(def.id), `missing from PLUGINS: ${def.id}`).toBe(true);
      const entry = catalogById.get(def.id);
      expect(entry, `missing from CATALOG: ${def.id}`).toBeDefined();
      expect(typeof entry?.load).toBe('function');

      const manifest = manifestById.get(def.id);
      expect(manifest, `missing from manifests.json: ${def.id}`).toBeDefined();
      expect(manifest?.plugin_api).toBe('v2');
      expect(manifestProblems(manifest!, { allowBuiltinSettings: true })).toEqual([]);
      expect(manifest?.capabilities.db_scope).toContain('workspace:life-collections');
      if (def.id === 'media.music_synthesis_rack') {
        expect(manifest?.mount.every((m) => m.hub === 'work')).toBe(true);
      } else if (def.pack === 'media') {
        expect(manifest?.mount.every((m) => m.hub === 'media')).toBe(true);
      }
    }
  });

  it('activates every single one of the 200 plugins with a view contribution and declared blueprint nodes', async () => {
    let totalWorkflowNodes = 0;
    for (const def of CLOSED_WORLD_200_DEFINITIONS) {
      const mod = closedWorld200Plugin(def.id);
      const views: ViewContribution[] = [];
      const nodes: string[] = [];
      const ctx: PluginContext = {
        state: async () => {
          throw new Error('unused');
        },
        addView: (v) => views.push(v),
        addNotePanel: () => {},
        addNoteFence: () => {},
        addEditorAction: () => {},
        addBlueprintNode: (n) => nodes.push(n.type),
      };
      await mod.activate(ctx);
      expect(views).toHaveLength(1);
      expect(views[0].id).toBe(def.id);
      expect(nodes).toEqual(def.surfaces.workflow_nodes);
      totalWorkflowNodes += nodes.length;
    }
    expect(totalWorkflowNodes).toBeGreaterThan(50);
  });

  it('exposes all 16 ADR-0020 packs plus Sovereign Ops & Life OS pack in PACKS', () => {
    expect(CLOSED_WORLD_16_PACKS).toHaveLength(16);
    const totalAcrossPacks = CLOSED_WORLD_16_PACKS.reduce((sum, p) => sum + p.pluginIds.length, 0);
    expect(totalAcrossPacks).toBe(200);

    const packIds = new Set(PACKS.map((p) => p.id));
    for (const bundle of CLOSED_WORLD_16_PACKS) {
      expect(packIds.has(bundle.id)).toBe(true);
    }
    const sovereign = PACKS.find((p) => p.id === 'pack-cw-sovereign-ops-life');
    expect(sovereign?.pluginIds).toEqual([...SOVEREIGN_OPS_LIFE_CANONICAL_PLUGIN_IDS]);
  });

  it('renders custody, TLP, runtime posture, and durable collection view in ClosedWorldPluginView', () => {
    const signer = CLOSED_WORLD_200_BY_ID.get('inbox.ed25519_signer_gate')!;
    render(<ClosedWorldPluginView definition={signer} />);
    expect(screen.getByTestId('cw-plugin-inbox.ed25519_signer_gate')).toBeTruthy();
    expect(screen.getByText('inbox.ed25519_signer_gate')).toBeTruthy();
    expect(screen.getByText('Ed25519 Signer Required')).toBeTruthy();
    expect(screen.getByText('No Cloud LLM')).toBeTruthy();
    expect(screen.getByTestId('mock-collection-inbox.ed25519_signer_gate')).toBeTruthy();
  });
});
