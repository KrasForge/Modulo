import { test, expect, type Locator } from '@playwright/test';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';
import { pluginView } from '../fixtures/pluginView';

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
const PLUGINS = ['notes-editor', 'flashcards-spaced-repetition', 'personal-sops', 'wealth-cashflow', 'electronics-lab', 'hobby-production', 'para-tasks'];

/** Every target is at least `size` px each way, and neighbours are 8 to 12 px apart. */
async function measure(targets: Locator, size: number) {
  await expect(targets.nth(1)).toBeVisible();
  const boxes = (await Promise.all((await targets.all()).map((one) => one.boundingBox()))).map((box) => box!);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(size);
    expect(box.height).toBeGreaterThanOrEqual(size);
  }
  boxes.sort((a, b) => a.y - b.y);
  return boxes.slice(1).map((box, n) => Math.round(box.y - boxes[n].y - boxes[n].height));
}

test('six hubs with large targets, keys, old addresses and the lens', async ({ page }) => {
  await installWorkspaceFixture(page, PLUGINS);
  await page.goto('/app/notes');
  const rail = page.getByRole('navigation', { name: 'Workspace' });
  await expect(rail.getByRole('button')).toHaveCount(6, { timeout: 20_000 }); // the first page load compiles
  await expect(rail.getByRole('button', { name: 'Knowledge' })).toHaveAttribute('aria-current', 'page');

  for (const gap of await measure(rail.getByRole('button'), 52)) { expect(gap).toBeGreaterThanOrEqual(8); expect(gap).toBeLessThanOrEqual(12); }
  const status = page.getByRole('group', { name: 'Status' });
  await measure(status.locator('button'), 52);
  for (const gap of await measure(page.getByRole('navigation', { name: 'Parts of Knowledge' }).getByRole('button'), 48)) { expect(gap).toBeGreaterThanOrEqual(8); expect(gap).toBeLessThanOrEqual(12); }
  await measure(page.getByRole('tablist', { name: 'Knowledge views' }).getByRole('tab'), 48);

  // Hovering opens nothing but the name.
  await rail.getByRole('button', { name: 'Media' }).hover();
  await expect(page.getByRole('menu')).toHaveCount(0);

  await page.locator('body').click({ position: { x: 640, y: 5 } });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Alt+6');
  await expect(rail.getByRole('button', { name: 'Life' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Alt+4');
  await expect(page).toHaveURL(/\/app\/notes/);

  // An old hub address leads to the part of the new one.
  await page.goto('/app/money');
  await expect(page.locator('[data-view="finance-review"]')).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Life' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/app/blueprints');
  await expect(rail.getByRole('button', { name: 'Work & Missions' })).toHaveAttribute('aria-current', 'page');

  await page.goto('/app/hobby-production');
  await expect(page.getByTestId('physics-custody-ribbon')).toBeVisible();
  await page.getByTestId('cockpits-launcher-btn').click();
  const views = page.getByRole('menu', { name: 'Work & Missions views' });
  await expect(views.getByText('Build & Test')).toBeVisible();
  await page.getByRole('switch', { name: 'Off-Hours' }).click();
  await page.getByTestId('cockpits-launcher-btn').click();
  await expect(views.getByText('Build & Test')).toHaveCount(0);
  await expect(views.getByText('Missions & Runs')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Off-Hours' })).toHaveAttribute('aria-checked', 'true');
});

test('a command puts an expense into the inbox', async ({ page }) => {
  await installWorkspaceFixture(page, [...PLUGINS, 'para-capture']);
  await page.goto('/app/notes');
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/type a command/).fill('ae 12.50 lunch');
  const saved = page.waitForResponse((answer) => answer.request().method() === 'PUT' && answer.url().includes('/workspace-para/'));
  await page.getByRole('option', { name: /add expense/ }).click();
  await saved;
  await page.goto('/app/para-capture');
  await expect(pluginView(page).getByText('Expense: 12.50 lunch')).toBeVisible();
});
