import { test, expect } from '@playwright/test';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
const KIT = { name: 'music_production', version: '1', title: 'Music production', description: 'One piece of music.', workspace_kind: 'creative', default_view: 'music-track-lab',
  plugins: ['music-track-lab'], areas: ['music'], missions: [], inbox_queue: 'triage', folders: ['Sketches', 'Mix'], note_schemas: [] };

test('a workspace begins with a kit, installs its plugin and is found again', async ({ page }) => {
  await installWorkspaceFixture(page, ['notes-editor']);
  await page.route('**/api/kits', (route) => route.fulfill({ json: [KIT, { ...KIT, name: 'security_engagement', title: 'Security engagement', workspace_kind: 'engineering' }] }));
  await page.route('**/api/kits/music_production/workspaces', (route) => route.fulfill({ json: { id: 'w-1', name: route.request().postDataJSON().name, kit: KIT } }));
  await page.goto('/app/workspaces');
  await page.getByRole('button', { name: /Music production/ }).click({ timeout: 20_000 });
  await page.getByLabel('Name', { exact: true }).fill('Night piece');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.locator('[data-view="music-track-lab"]')).toBeVisible();

  await page.goto('/app/workspaces');
  await expect(page.getByRole('heading', { name: 'Night piece' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New note in Sketches' })).toBeVisible();
  // Engineering kits are out of sight after work.
  await expect(page.getByRole('button', { name: /Security engagement/ })).toBeVisible();
  await page.getByRole('switch', { name: 'Off-Hours' }).click();
  await expect(page.getByRole('button', { name: /Security engagement/ })).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Search, or type/).fill('/park');
  await page.getByRole('option', { name: /\/park/ }).click();
  await expect(page.getByText('parked', { exact: true })).toBeVisible();
});
