import { expect, test, type Locator, type Page } from '@playwright/test';

/** Reaches a control with the keyboard alone, in at most `most` steps. */
async function tabTo(page: Page, control: Locator, key = 'Tab', most = 8) {
  await expect(control).toBeVisible();
  for (let step = 0; step < most; step += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(control).toBeFocused();
}

test('keyboard opens properties, changes a choice and saves at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.route('**/api/note-properties/**', (route) => route.fulfill({
    json: route.request().url().endsWith('/definitions')
      ? [{ key: 'status', title: 'Status', type: 'select', options: ['Open', 'Closed'], revision: 1 }]
      : [{ noteId: 10, version: 2, values: { status: 'Open' } }],
  }));
  await page.goto('/tests/fixtures/properties.html');

  const panel = page.getByRole('button', { name: /^Properties/ });
  await expect(panel).toBeVisible({ timeout: 20_000 }); // the dev server compiles the page first
  // A note that has values opens its properties by itself.
  await expect(panel).toHaveAttribute('aria-expanded', 'true');
  await tabTo(page, panel);
  await page.keyboard.press('Enter');
  await expect(panel).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(panel).toHaveAttribute('aria-expanded', 'true');

  const choice = page.getByRole('combobox', { name: 'Status', exact: true });
  await tabTo(page, choice);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'Closed' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(choice).toContainText('Closed');
  await expect(choice).toBeFocused();

  const request = page.waitForRequest('**/api/note-properties/document');
  await tabTo(page, page.getByRole('button', { name: 'Save properties and Markdown' }), 'Shift+Tab');
  await page.keyboard.press('Enter');
  expect((await request).postDataJSON().change.set.status).toBe('Closed');
  await expect(page.getByRole('status')).toContainText('saved');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
