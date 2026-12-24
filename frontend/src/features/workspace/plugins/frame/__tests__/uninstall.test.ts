import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../catalog';
import { PluginRuntime } from '../../runtime';
import type { Contributions, InstalledRecord } from '../../types';
import { framedCatalog } from '../contributed';

const names = (parts: Contributions) => [
  ...parts.views.map((one) => `view ${one.id}`), ...parts.notePanels.map((one) => `panel ${one.id}`), ...parts.noteFences.map((one) => `fence ${one.language}`),
  ...parts.editorActions.map((one) => `action ${one.id}`), ...parts.blueprintNodes.map((one) => `node ${one.type}`),
].sort();

describe('installing and removing', () => {
  it('brings the parts of each plugin and takes all of them away again, without its code', async () => {
    const catalog = framedCatalog(CATALOG).filter((one) => one.load);
    const left: string[] = [], empty: string[] = [];
    for (const one of catalog) {
      if (one.builtin) continue;
      let records: InstalledRecord[] = [];
      const runtime = new PluginRuntime(catalog.map((entry) => ({ ...entry, builtin: false })), undefined, { load: () => records, save: async (next) => { records = next; } });
      await runtime.init();
      for (const needed of one.dependencies ?? []) await runtime.install(needed);
      const before = names(runtime.contributions());
      await runtime.install(one.id);
      if (names(runtime.contributions()).length === before.length) empty.push(one.id);
      await runtime.uninstall(one.id);
      if (runtime.isInstalled(one.id) || names(runtime.contributions()).join() !== before.join()) left.push(one.id);
    }
    expect(left).toEqual([]);
    expect(empty, 'it only holds a grant of its own').toEqual(['paperless-actions']);
  });
});
