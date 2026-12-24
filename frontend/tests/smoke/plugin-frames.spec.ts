import { test, expect } from '@playwright/test';
import { notePanel, pluginView } from '../fixtures/pluginView';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block' });

test('a plugin runs in a frame of its own and its data comes through Modulo', async ({ page }) => {
  await installWorkspaceFixture(page, ['notes-editor', 'personal-sops']);
  await page.goto('/app/personal-sops');
  const frame = page.frameLocator('iframe[data-surface="personal-sops"]');
  await expect(frame.getByRole('heading', { name: 'Personal SOPs', exact: true })).toBeVisible({ timeout: 30_000 });
  await frame.getByRole('button', { name: 'New procedure', exact: true }).first().click();
  await frame.getByLabel('Title', { exact: true }).fill('Release checklist');
  await frame.getByLabel('Steps', { exact: true }).fill('Verify deployment');
  await frame.getByRole('button', { name: 'Save procedure', exact: true }).click();
  await frame.getByRole('button', { name: 'Start run', exact: true }).click();
  await frame.getByRole('checkbox', { name: '1. Verify deployment', exact: true }).check();
  await page.reload();
  await frame.getByRole('button', { name: /Release checklist Active/ }).click();
  await expect(frame.getByRole('checkbox', { name: '1. Verify deployment', exact: true })).toBeChecked();
});

test('a note is printed and exported from inside a frame', async ({ page }) => {
  await installWorkspaceFixture(page, ['notes-editor', 'pdf-export']);
  const note = { id: 1, title: 'Plan', content: 'Text', markdownContent: 'Text', tags: [], createdAt: '2026-09-07T00:00:00', updatedAt: '2026-09-07T00:00:00' };
  await page.route(/\/api\/notes(\/1)?(\?.*)?$/, (route) => route.fulfill({ json: route.request().url().includes('/notes/1') ? note : [note] }));
  await page.route('**/api/notes/*/export/html?*', (route) => route.fulfill({ contentType: 'text/html', body: '<html><head><title>Plan</title><style>body { color: rgb(1, 2, 3); }</style></head><body><h1>Printed plan</h1><script>window.ran = true</script></body></html>' }));
  await page.route('**/api/notes/export/zip?*', (route) => route.fulfill({ contentType: 'application/zip', headers: { 'Content-Disposition': 'attachment; filename="notes-export.zip"' }, body: 'PK' }));
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto('/app/notes?note=1');
  await pluginView(page).getByRole('button', { name: 'Note details' }).click({ timeout: 30_000 });
  const panel = notePanel(page, 'pdf-export');
  await panel.getByRole('button', { name: 'Print / PDF note' }).click({ timeout: 30_000 });
  const printed = panel.locator('[data-print-document]');
  await expect(printed).toHaveCount(1);
  await expect(printed).toBeHidden();
  const frame = page.frames().find((one) => one.parentFrame()?.parentFrame() === page.mainFrame())!;
  await expect.poll(() => frame.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(printed.getByRole('heading', { name: 'Printed plan' })).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(panel.locator('#root')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await frame.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(printed).toHaveCount(0);
  expect(await frame.evaluate(() => 'ran' in window)).toBe(false);

  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download vault ZIP' }).click();
  expect((await download).suggestedFilename()).toBe('notes-export.zip');
});
