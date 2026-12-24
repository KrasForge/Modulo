import { expect, test, type Page } from '@playwright/test';
import { pageErrors, pluginView } from '../fixtures/pluginView';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block' });

const time = '2026-09-07T00:00:00Z';
async function withNotes(page: Page, plugins = ['notes-editor', 'graph-view']) {
  await installWorkspaceFixture(page, plugins);
  const notes = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, title: `${i % 2 ? 'Odd' : 'Even'} ${i + 1}`, content: 'x', markdownContent: 'x', tags: [], createdAt: time, updatedAt: time }));
  const links = Array.from({ length: 39 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, linkType: 'related', sourceNoteId: i + 2, targetNoteId: ((i + 1) >> 1) + 1 }));
  await page.route(/\/api\/notes(\?.*)?$/, (route) => route.fulfill({ json: notes }));
  await page.route(/\/api\/(note-)?links(\?.*)?$/, (route) => route.fulfill({ json: links }));
}

test('notes are the same on the list and on the canvas, in the frame of the plugin', async ({ page }) => {
  const errors = pageErrors(page);
  const engine: string[] = [];
  page.on('request', (request) => { if (/chora|engineWorker/.test(request.url())) engine.push(request.url()); });
  await withNotes(page);
  await page.goto('/app/notes');
  const view = pluginView(page);
  await view.getByRole('treeitem', { name: 'Even 3', exact: true }).click();
  await expect(view.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(engine).toEqual([]);

  await view.getByRole('button', { name: 'Split', exact: true }).click();
  const canvas = view.getByRole('application', { name: /^Links between notes/ });
  await expect(canvas).toBeVisible();
  const status = view.getByRole('status').filter({ hasText: 'links.' });
  await expect(status).toContainText('40 nodes, 39 links. Selected: Even 3');
  expect(engine.length).toBeGreaterThan(0);
  await expect.poll(async () => (await canvas.screenshot()).length).toBeGreaterThan(3000);

  // Chosen on the canvas with the keyboard, chosen in the list.
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect(status).not.toContainText('Even 3,');
  const name = /Selected: ((?:Odd|Even) \d+)/.exec((await status.textContent())!)![1];
  await expect(view.getByRole('treeitem', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
  // One filter for both.
  await view.getByLabel('Search notes').fill('Odd');
  await expect(status).toContainText('20 nodes');

  const frame = await page.locator('[data-plugin-slot] iframe').first().elementHandle();
  await view.getByRole('button', { name: 'Canvas', exact: true }).click();
  await view.getByRole('button', { name: 'List', exact: true }).click();
  await expect(view.getByLabel('Search notes')).toHaveValue('Odd');
  expect(await frame!.evaluate((element) => element.isConnected)).toBe(true);
  expect(errors).toEqual([]);
});

test('the old address of the graph leads to the canvas, and without WebGL2 to the list with the reason', async ({ page }) => {
  await withNotes(page);
  await page.goto('/app/graph');
  await expect(page).toHaveURL(/\/app\/notes\?show=canvas/);
  await expect(pluginView(page).getByRole('application', { name: /^Links between notes/ })).toBeVisible();

  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) { return args[0] === 'webgl2' ? null : real.apply(this, args); } as never;
  });
  await page.reload();
  await expect(pluginView(page).getByRole('status').filter({ hasText: 'no WebGL2' })).toBeVisible();
  await expect(pluginView(page).getByRole('treeitem', { name: 'Even 1', exact: true })).toBeVisible();
});

test('without the graph plugin notes have no canvas', async ({ page }) => {
  await withNotes(page, ['notes-editor']);
  await page.goto('/app/notes');
  await expect(pluginView(page).getByRole('treeitem', { name: 'Even 1', exact: true })).toBeVisible();
  await expect(pluginView(page).getByRole('button', { name: 'Canvas', exact: true })).toHaveCount(0);
});
