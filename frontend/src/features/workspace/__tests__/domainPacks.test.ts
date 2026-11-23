import { beforeEach, describe, expect, it } from 'vitest';
import { DOMAIN_COLLECTION_CONFIGS, DOMAIN_DEFINITIONS } from '../domainConfigs';
import { containsProhibitedSecuritySecret, emptyLifeCollection, lifeStoreKey } from '../lifeStore';
import { collectLifeOsEntities, createLifeOsBackup, planLifeOsRestore } from '../lifeOs';
import { PACKS } from '../plugins/packs';
import { CATALOG } from '../plugins/catalog';
import { replaceRetiredInstallations } from '../plugins/installationState';
import type { PluginContext, ViewContribution } from '../plugins/types';

describe('specialist domain packs', () => {
  beforeEach(() => localStorage.clear());

  it('defines independent collections for every new domain (three each, four for Career)', () => {
    expect(DOMAIN_DEFINITIONS).toHaveLength(6);
    expect(DOMAIN_COLLECTION_CONFIGS).toHaveLength(19);
    expect(new Set(DOMAIN_COLLECTION_CONFIGS.map((config) => config.id)).size).toBe(19);
    for (const domain of DOMAIN_DEFINITIONS) {
      expect(domain.configIds).toHaveLength(domain.id === 'career' ? 4 : 3);
      expect(domain.configIds.every((id) => DOMAIN_COLLECTION_CONFIGS.some((config) => config.id === id))).toBe(true);
    }
  });

  it('registers each requested pack and ships Travel & Mobility as one plugin', () => {
    for (const id of ['pack-digital-security-identity', 'pack-personal-finance-wealth', 'pack-research-evidence-lab', 'pack-career-studio', 'pack-writing-publishing-studio', 'pack-travel-mobility']) {
      expect(PACKS.find((pack) => pack.id === id), id).toBeTruthy();
    }
    const travel = PACKS.find((pack) => pack.id === 'pack-travel-mobility')?.pluginIds ?? [];
    expect(travel).toContain('travel-mobility');
    for (const retired of ['travel-planner', 'mobility-vehicles', 'mobility-operations', 'mobility-documents', 'mobility-dashboard']) {
      expect(travel, retired).not.toContain(retired);
      expect(CATALOG.some((manifest) => manifest.id === retired), retired).toBe(false);
    }
  });

  it('marks every security collection metadata-only and exposes no secret fields', () => {
    const security = DOMAIN_COLLECTION_CONFIGS.filter((config) => config.id.startsWith('security-'));
    expect(security).toHaveLength(3);
    for (const config of security) {
      expect(config.securityMetadataOnly).toBe(true);
      expect(config.fields.map((field) => field.key)).not.toEqual(expect.arrayContaining(['password', 'passphrase', 'privateKey', 'seedPhrase', 'mnemonic']));
    }
  });

  it('rejects secret-looking data at the security-store boundary', () => {
    expect(containsProhibitedSecuritySecret({ notes: 'password: hunter2' })).toBe(true);
    expect(containsProhibitedSecuritySecret({ notes: '-----BEGIN PRIVATE KEY-----' })).toBe(true);
    expect(containsProhibitedSecuritySecret({ notes: 'External password manager: 1Password' })).toBe(false);
    const unsafe = { ...emptyLifeCollection(), records: [{ id: 'r1', title: 'Wallet', status: 'Active', category: 'Wallet', recurrence: 'Once' as const, favorite: false, tags: [], values: {}, checklist: [], log: [], notes: 'seed phrase: alpha beta gamma delta' }] };
    expect(containsProhibitedSecuritySecret(unsafe)).toBe(true);
    const backup = createLifeOsBackup([], [], [], { [lifeStoreKey('security-inventory')]: unsafe, [lifeStoreKey('wealth-balance-sheet')]: unsafe });
    const plan = planLifeOsRestore(backup, {});
    expect(plan.result.skipped).toContain(lifeStoreKey('security-inventory'));
    expect(plan.planned.map((item) => item.key)).toContain(lifeStoreKey('wealth-balance-sheet'));
  });

  it('makes the new independent stores visible to Life OS projections', () => {
    const data = emptyLifeCollection();
    data.records.push({ id: 'claim-1', title: 'A supported result', status: 'Supported', category: 'Claim', recurrence: 'Once', favorite: false, tags: ['research'], values: {}, checklist: [], log: [] });
    expect(collectLifeOsEntities([], { [lifeStoreKey('evidence-claims')]: data })).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'A supported result', route: 'evidence-claims', source: 'Claims & Evidence Map' }),
    ]));
  });

  it('lazy-loads every collection and dashboard into its own domain hub', async () => {
    // Mobility's collections and dashboard live in the single Travel & Mobility plugin (tested below).
    for (const domain of DOMAIN_DEFINITIONS.filter((candidate) => candidate.id !== 'mobility')) {
      for (const id of [...domain.configIds, `${domain.id}-dashboard`]) {
        const manifest = CATALOG.find((candidate) => candidate.id === id);
        expect(manifest?.load, id).toBeTypeOf('function');
        const views: ViewContribution[] = [];
        const context: PluginContext = {
          state: async () => { throw new Error('State not used by this fixture'); },
          addView: (view) => { views.push(view); }, addNotePanel: () => undefined, addNoteFence: () => undefined,
          addEditorAction: () => undefined, addBlueprintNode: () => undefined,
        };
        const module = await manifest!.load!();
        const plugin = 'default' in module ? module.default : module;
        await plugin.activate(context);
        // Wealth plugins also carry sibling finance tabs (Budget, Tax & business, Savings goals).
        expect(views).toContainEqual(expect.objectContaining({ id, mode: domain.id }));
        expect(views.every((view) => view.mode === domain.id), id).toBe(true);
      }
    }
  });

  it('activates every Travel & Mobility tab from one plugin and keeps their view ids', async () => {
    const manifest = CATALOG.find((candidate) => candidate.id === 'travel-mobility');
    expect(manifest?.load).toBeTypeOf('function');
    const views: ViewContribution[] = [];
    const context: PluginContext = {
      state: async () => { throw new Error('State not used by this fixture'); },
      addView: (view) => { views.push(view); }, addNotePanel: () => undefined, addNoteFence: () => undefined,
      addEditorAction: () => undefined, addBlueprintNode: () => undefined,
    };
    const module = await manifest!.load!();
    await ('default' in module ? module.default : module).activate(context);
    expect(views.map((view) => view.id)).toEqual(['travel-planner', 'mobility-vehicles', 'mobility-operations', 'mobility-documents', 'mobility-dashboard']);
  });

  it('moves installs of the five former plugins onto Travel & Mobility', () => {
    expect(replaceRetiredInstallations([
      { id: 'notes-editor', enabled: true },
      { id: 'travel-planner', enabled: false },
      { id: 'mobility-vehicles', enabled: true },
      { id: 'mobility-dashboard', enabled: true },
    ])).toEqual([{ id: 'notes-editor', enabled: true }, { id: 'travel-mobility', enabled: true }]);
  });
});
