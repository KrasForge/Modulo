import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { CATALOG } from '../../plugins/catalog';
import { PluginRuntime } from '../../plugins/runtime';

const directory = resolve(__dirname, '../../../../../../backend/src/main/resources/kits');
/** Only the two lines that are needed; the server reads the whole file and refuses what is wrong. */
const read = (file: string) => {
  const text = readFileSync(resolve(directory, file), 'utf8');
  return { view: /^default_view = "(.+)"$/m.exec(text)![1], plugins: JSON.parse(/^plugins = (\[.+\])$/m.exec(text)![1]) as string[] };
};

it('every kit pins plugins that exist and opens a view that they bring', async () => {
  const files = readdirSync(directory);
  expect(files).toHaveLength(4);
  for (const file of files) {
    const { view, plugins } = read(file);
    for (const plugin of plugins) expect(CATALOG.find((one) => one.id === plugin)?.load, `${file}: ${plugin}`).toBeDefined();
    const runtime = new PluginRuntime(CATALOG);
    await runtime.init();
    for (const plugin of plugins) await runtime.install(plugin);
    expect(runtime.contributions().views.map((one) => one.id), file).toContain(view);
    await runtime.dispose();
  }
}, 30_000);
