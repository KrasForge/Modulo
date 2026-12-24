import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';
import { CONTRIBUTIONS } from '../../src/features/workspace/plugins/generated/contributions';
import type { PluginManifestV2 } from '../../src/features/workspace/plugins/frame/manifest';

test.use({ serviceWorkers: 'block' });
test.describe.configure({ mode: 'parallel' });

const manifests = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../src/features/workspace/plugins/generated/manifests.json'), 'utf8')) as PluginManifestV2[];
const views = manifests.flatMap((plugin) => plugin.mount.map(({ view }) => ({ plugin: plugin.id, view })));
const parents = new Map(Object.values(CONTRIBUTIONS).flatMap((one) => one.views ?? []).map((one) => [one.id, one.parentViewId]));
const PARTS = 6;

const open = (page: Page, view: string) => page.evaluate((to) => { window.history.pushState(null, '', `/app/${to}`); window.dispatchEvent(new PopStateEvent('popstate', { state: null })); }, view);

for (let part = 0; part < PARTS; part++) test(`every view starts in its frame, part ${part + 1} of ${PARTS}`, async ({ page }) => {
  test.setTimeout(240_000);
  const wrong = new Map<string, Set<string>>();
  let now = '', failedInARow = 0;
  const note = (text: string) => { if (!wrong.get(now)?.has(text.slice(0, 220))) console.log(`${now} | ${text.slice(0, 220)}`); wrong.set(now, (wrong.get(now) ?? new Set()).add(text.slice(0, 220))); };
  page.on('console', (message) => {
    const text = message.text();
    if (/was refused|crashed while rendering|The above error occurred|\[plugins\]/.test(text)) note(text.split('\n')[0]);
  });
  page.on('pageerror', (error) => { if (!/serviceWorker/.test(error.message)) note(`${error.name}: ${error.message}`); });
  await installWorkspaceFixture(page, manifests.map((one) => one.id));
  await page.goto('/app/settings');
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible({ timeout: 60_000 });
  for (const { view } of views.filter((_, index) => index % PARTS === part)) {
    now = view;
    await open(page, view);
    // A view that belongs to another one is shown by that one.
    const slot = page.locator('[data-plugin-slot]').first();
    await expect(slot).toHaveAttribute('data-plugin-slot', new RegExp(`^(?:${view}|${parents.get(view) ?? view})$`));
    await expect(page).toHaveURL(new RegExp(`/app/${view}`));
    try {
      await expect(slot).toHaveAttribute('aria-busy', 'false', { timeout: 6000 });
      await expect(slot.getByRole('alert')).toHaveCount(0);
      await expect.poll(() => page.frameLocator('[data-plugin-slot] iframe').first().locator('#root').innerText({ timeout: 2000 }).then((text) => text.trim().length), { timeout: 4000 }).toBeGreaterThan(0);
      failedInARow = 0;
    } catch (error) {
      if (++failedInARow > 4) throw error; // then it is not about a single plugin
      note(`NOT SHOWN ${(error as Error).message.split('\n')[0]}`); }
  }
  expect(Object.fromEntries([...wrong].map(([view, texts]) => [view, [...texts]]))).toEqual({});
});
