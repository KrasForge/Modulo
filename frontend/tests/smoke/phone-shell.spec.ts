import { test, expect, type Page } from '@playwright/test';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block', viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
const PLUGINS = ['notes-editor', 'para-tasks', 'workout-planner', 'wealth-cashflow'];
const bar = (page: Page) => page.getByRole('navigation', { name: 'Primary' });

test('five hubs in the bar, Work & Missions above, and Life where it was left', async ({ page }) => {
  await installWorkspaceFixture(page, PLUGINS);
  await page.goto('/app/workout-planner');
  const hubs = bar(page).getByRole('button');
  await expect(hubs).toHaveText(['Time & Tasks', 'Knowledge', 'Inbox', 'Media', 'Life'], { timeout: 20_000 });
  await expect(hubs.nth(4)).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-view="workout-planner"]')).toBeVisible();
  for (const box of await Promise.all((await hubs.all()).map((one) => one.boundingBox()))) {
    expect(box!.width).toBeGreaterThanOrEqual(48);
    expect(box!.height).toBeGreaterThanOrEqual(48);
  }
  const plus = (await page.getByRole('button', { name: 'Capture', exact: true }).boundingBox())!;
  expect(Math.abs(plus.x + plus.width / 2 - 180)).toBeLessThan(2);

  await hubs.nth(3).tap();
  await expect(hubs.nth(3)).toHaveAttribute('aria-current', 'page');
  await page.waitForTimeout(500); // the choice of the tab is written in the background
  await page.goto('/app/media');
  await hubs.nth(4).tap();
  await expect(page.locator('[data-view="workout-planner"]')).toBeVisible();

  await page.getByRole('button', { name: /^Work & Missions: 0 of 9/ }).tap();
  const sheet = page.getByRole('dialog', { name: 'Work & Missions' });
  await sheet.getByRole('switch', { name: 'Off-Hours' }).tap();
  await expect(sheet.getByRole('switch', { name: 'Off-Hours' })).toBeChecked();
  await sheet.getByRole('button', { name: 'Open Work & Missions' }).tap();
  await expect(page.getByRole('button', { name: /^Work & Missions:/ })).toHaveAttribute('aria-current', 'page');
});

test('a photo and a thought captured without a connection arrive once after the page was closed', async ({ page, context }) => {
  const records = await installWorkspaceFixture(page, PLUGINS);
  let online = true;
  const notes = new Map<string, number>(), files = new Set<string>();
  const lost = new Set(['/api/notes', '/api/attachments/upload']); // the first answer to each
  const serve = async (target: Page) => {
    await target.route(/\/api\//, (route) => (online ? route.fallback() : route.abort('internetdisconnected')));
    await target.route(/\/api\/(notes|attachments\/upload|knowledge\/extract)$/, async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname, key = request.headers()['idempotency-key'];
      if (!online) return route.abort('internetdisconnected');
      if (request.method() !== 'POST') return route.fulfill({ json: [...notes].map(([, id]) => ({ id, title: 'Lunch', content: '', tags: [] })) });
      if (path.endsWith('extract')) return route.fulfill({ json: { text: 'Total 12,90 EUR', checksum: 'x' } });
      if (path === '/api/notes' && !notes.has(key)) notes.set(key, 70 + notes.size);
      if (path.endsWith('upload')) files.add(key);
      if (lost.delete(path)) return route.abort('connectionreset');
      return route.fulfill({ json: path === '/api/notes' ? { id: notes.get(key) } : { success: true, attachmentId: 1 } });
    });
  };
  await serve(page);
  await page.goto('/app/media');
  await expect(bar(page).getByRole('button', { name: 'Inbox' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1000);

  online = false;
  const capture = async (kind: string, text: string, photo?: boolean) => {
    await page.getByRole('button', { name: 'Capture', exact: true }).tap();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    await sheet.getByRole('button', { name: kind, exact: true }).tap();
    await sheet.getByLabel('What is it?').fill(text);
    if (photo) await sheet.locator('input[type=file]').setInputFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(1_500_000, 7) });
    await sheet.getByRole('button', { name: 'Capture', exact: true }).tap();
    await expect(sheet).toHaveCount(0);
  };
  await capture('Receipt', 'Lunch', true);
  await capture('Note', 'Call the bank');
  await expect(bar(page).getByRole('button', { name: 'Inbox, 2 waiting' })).toBeVisible();
  await page.waitForTimeout(500);
  await page.close();

  const again = await context.newPage();
  await installWorkspaceFixture(again, PLUGINS);
  await again.unroute('**/api/**');
  // The same server as before.
  await again.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url());
    const [, namespace, key] = /plugin-state\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
    if (!namespace) return route.fulfill({ json: url.pathname.endsWith('/count') ? { waiting: 0 } : [] });
    if (!key) return route.fulfill({ json: url.searchParams.has('generation') ? { generation: '00000000-0000-4000-8000-000000000001' }
      : { records: [...records].filter(([id]) => id.startsWith(`${namespace}/`)).map(([, value]) => value), nextCursor: null } });
    const id = `${namespace}/${key}`, current = records.get(id);
    if (request.method() === 'GET') return route.fulfill(current ? { json: current } : { status: 404, json: { code: 'STATE_NOT_FOUND' } });
    const body = request.postDataJSON();
    if (body.expectedVersion !== (current?.version ?? 0)) return route.fulfill({ status: 409, json: { code: 'STATE_VERSION_CONFLICT', current } });
    const time = '2026-09-07T00:00:00Z';
    records.set(id, { key, schemaId: body.schemaId, schemaVersion: body.schemaVersion, value: body.value, version: body.expectedVersion + 1, deleted: false, createdAt: time, updatedAt: time });
    return route.fulfill({ json: records.get(id) });
  });
  await serve(again);
  await again.goto('/app/triage');
  await expect(again.getByText('Waits for the server')).toBeVisible({ timeout: 20_000 });
  expect([notes.size, files.size]).toEqual([0, 0]);

  online = true;
  const inbox = () => ((records.get('workspace-para/data')?.value as { inbox?: { title: string }[] } | undefined)?.inbox ?? []).map((one) => one.title).sort();
  await expect.poll(async () => { await again.evaluate(() => window.dispatchEvent(new Event('online'))); return inbox(); }, { timeout: 25_000, intervals: [1000] }).toEqual(['Call the bank', 'Lunch']);
  await expect(again.getByText('Waits for the server')).toHaveCount(0);
  await expect(again.getByRole('group', { name: 'Next step for “Lunch”' })).toBeVisible();
  expect([notes.size, files.size, lost.size]).toEqual([1, 1, 0]);
});
