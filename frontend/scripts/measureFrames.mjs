/**
 * What plugins in frames cost in the desktop app (docs/architecture/decisions.md, 0014): time to start and memory with
 * 1, 10 and 130 installed plugins, and with some of them open. Needs desktop/node_modules and a build of
 * vite.sweep.config.ts in dist-sweep.
 *   xvfb-run -a node scripts/measureFrames.mjs [rounds]
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const root = resolve(import.meta.dirname, '../..');
const rounds = Number(process.argv[2] ?? 3);
const manifests = JSON.parse(readFileSync(join(root, 'frontend/src/features/workspace/plugins/generated/manifests.json'), 'utf8'));
const ids = ['notes-editor', ...manifests.map((one) => one.id).filter((id) => id !== 'notes-editor')];
const TIME = '2026-09-07T00:00:00Z';
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function once(count) {
  const installed = ids.slice(0, count);
  const app = await _electron.launch({
    executablePath: createRequire(join(root, 'desktop/package.json'))('electron'),
    args: [join(root, 'desktop'), `--user-data-dir=${mkdtempSync(join(tmpdir(), 'frames-'))}`, '--no-sandbox'],
    env: { ...process.env, MODULO_DIST_DIR: join(root, 'frontend/dist-sweep'), MODULO_DESKTOP_PORT: String(3000 + Math.floor(Math.random() * 2000)), MODULO_BACKEND_URL: 'http://127.0.0.1:9' },
  });
  try {
    await app.context().route('**/ws/**', (route) => route.abort());
    await app.context().route('**/api/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/summary')) return route.fulfill({ json: { counts: [] } });
      if (url.pathname === '/api/workflow-runs') return route.fulfill({ json: { items: [] } });
      const state = /plugin-state\/([^/]+)(\/[^/]+)?$/.exec(url.pathname);
      if (!state) return route.fulfill({ json: [] });
      if (url.searchParams.has('generation')) return route.fulfill({ json: { generation: '00000000-0000-4000-8000-000000000001' } });
      const record = { key: 'installed', schemaId: 'modulo.workspace.installations', schemaVersion: 1, version: 1, deleted: false, createdAt: TIME, updatedAt: TIME, value: installed.map((id) => ({ id, enabled: true })) };
      return route.fulfill({ json: { records: state[1] === 'workspace-settings' ? [record] : [], nextCursor: null } });
    });
    const page = await app.firstWindow();
    const memory = async () => {
      await page.waitForTimeout(1500);
      return app.evaluate(({ app: electron }) => { const all = electron.getAppMetrics(); return { mb: Math.round(all.reduce((sum, one) => sum + one.memory.workingSetSize, 0) / 1024), renderers: all.filter((one) => one.type === 'Tab').length }; });
    };
    const started = Date.now();
    await page.goto(`${new URL(page.url()).origin}/app/settings`);
    await page.getByRole('navigation', { name: 'Workspace' }).waitFor();
    const shellMs = Date.now() - started;
    const idle = await memory();
    const views = manifests.filter((one) => installed.includes(one.id) && one.mount.length).map((one) => one.mount[0].view).slice(0, 7);
    const opened = [];
    for (const view of views) {
      const from = Date.now();
      await page.evaluate((to) => { window.history.pushState(null, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, `/app/${view}`);
      await page.locator('[data-plugin-slot][aria-busy="false"]').first().waitFor();
      opened.push(Date.now() - from);
    }
    const open = await memory();
    return { shellMs, idleMb: idle.mb, idleRenderers: idle.renderers, firstViewMs: opened[0], laterViewMs: opened.length > 1 ? median(opened.slice(1)) : undefined, frames: await page.locator('iframe[data-plugin]').count(), openMb: open.mb, openRenderers: open.renderers };
  } finally { await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined); }
}

for (const count of [1, 10, 130]) {
  const all = [];
  for (let round = 0; round < rounds; round += 1) all.push(await once(count));
  console.log(JSON.stringify({ plugins: count, ...Object.fromEntries(Object.keys(all[0]).map((key) => [key, median(all.map((one) => one[key]))])) }));
}
