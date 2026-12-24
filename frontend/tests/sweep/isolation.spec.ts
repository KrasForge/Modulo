import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium, test, expect, type Browser, type Page } from '@playwright/test';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

// A process for each frame, as the desktop app asks for it. Browsers decide that themselves.
/** Which of the two depends on whether the browser reports the closed port. */
const CRASHED = /Personal SOPs (ended unexpectedly|does not respond)\./;
const PROCESS_PER_FRAME = ['--enable-features=IsolateSandboxedIframes:grouping/per-document', '--site-per-process'];
test.use({ serviceWorkers: 'block', launchOptions: { args: PROCESS_PER_FRAME } });
test.describe.configure({ mode: 'parallel' });

const surface = (page: Page, id: string) => page.frameLocator(`iframe[data-surface="${id}"]`);
const inside = (page: Page) => page.frames().find((one) => one.url().includes('/plugin-frame.html'))!;
async function openSops(page: Page, installed = ['notes-editor', 'personal-sops']) {
  await installWorkspaceFixture(page, installed);
  await page.goto('/app/personal-sops');
  await expect(surface(page, 'personal-sops').getByRole('heading', { name: 'Personal SOPs', exact: true })).toBeVisible({ timeout: 20_000 });
}
const stillWorks = async (page: Page) => {
  await page.keyboard.press('Control+k');
  await expect(page.getByPlaceholder(/type a command/)).toBeVisible({ timeout: 2000 });
  await page.keyboard.press('Escape');
};

test('a frame reaches neither the page, nor storage, nor the network', async ({ page }) => {
  const outside: string[] = [];
  await openSops(page);
  // What the policy of the frame stops never gets here.
  await page.route(/stolen/, (route) => { outside.push(route.request().url()); return route.abort(); });
  const tried = await inside(page).evaluate(async () => {
    const attempt = async (work: () => unknown) => { try { return `worked: ${String(await work())}`; } catch (error) { return (error as Error).name; } };
    const image = (address: string) => new Promise((resolve, reject) => { const one = new Image(); one.onload = () => resolve('loaded'); one.onerror = () => reject(new DOMException('', 'Blocked')); one.src = address; });
    const direct = Object.getPrototypeOf(window) && new XMLHttpRequest();
    return {
      page: await attempt(() => window.parent.document.title),
      cookie: await attempt(() => document.cookie),
      request: await attempt(() => new Promise((resolve, reject) => { direct.open('GET', '/api/notes?stolen'); direct.onload = () => resolve('answered'); direct.onerror = () => reject(new DOMException('', 'Blocked')); direct.send(); })),
      image: await attempt(() => image('https://example.org/stolen.png')),
      api: await attempt(() => fetch('/api/banking/accounts')),
      host: await attempt(() => fetch('https://example.org/stolen')),
      top: await attempt(() => { window.top!.location.href = 'https://example.org/stolen'; return 'left'; }),
    };
  });
  expect(tried).toEqual({ page: 'SecurityError', cookie: 'SecurityError', request: 'Blocked', image: 'Blocked', api: 'NotGranted', host: 'NotGranted', top: 'SecurityError' });
  await inside(page).evaluate(() => { window.location.href = 'https://example.org/stolen'; });
  await page.waitForTimeout(500);
  expect(outside).toEqual([]);
  await stillWorks(page);
});

test('a plugin in an endless loop is stopped while Modulo goes on', async ({ page }) => {
  await openSops(page);
  void inside(page).evaluate(() => { for (;;); }).catch(() => undefined);
  await page.waitForTimeout(500);
  await stillWorks(page);
  await page.getByRole('button', { name: 'Stop it' }).click({ timeout: 20_000 });
  await expect(page.getByText('Personal SOPs was stopped.')).toBeVisible();
  await expect(page.locator('iframe[data-plugin]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(surface(page, 'personal-sops').getByRole('heading', { name: 'Personal SOPs', exact: true })).toBeVisible({ timeout: 20_000 });
});

/** The process that a page or frame runs in: the one that works while its script does. */
async function processOf(browser: Browser, where: Page | ReturnType<typeof inside>): Promise<number> {
  const session = await browser.newBrowserCDPSession();
  const times = async () => new Map((await session.send('SystemInfo.getProcessInfo')).processInfo
    .filter((one: { type: string }) => one.type === 'renderer').map((one: { id: number; cpuTime: number }) => [one.id, one.cpuTime]));
  const before = await times();
  await where.evaluate(() => { const end = performance.now() + 1500; while (performance.now() < end); });
  const gained = [...await times()].map(([id, time]) => [id, time - (before.get(id) ?? 0)]).sort((a, b) => b[1] - a[1]);
  await session.detach();
  expect(gained[0][1], 'one process did the work').toBeGreaterThan(1);
  return gained[0][0];
}
test('a plugin whose process dies with SIGSEGV leaves Modulo as it was', async ({ baseURL }) => {
  // Playwright gives up a page when any frame of it crashes. So a second client, which comes after the crash, looks at it.
  const port = 9377;
  const browser = await chromium.launch({ args: [...PROCESS_PER_FRAME, `--remote-debugging-port=${port}`] });
  try {
    const page = await (await browser.newContext({ baseURL, serviceWorkers: 'block' })).newPage();
    await openSops(page);
    const own = await processOf(browser, inside(page));
    const shell = await processOf(browser, page);
    expect(own, 'the frame has a process of its own').not.toBe(shell);
    await page.evaluate(() => { document.documentElement.dataset.before = 'crash'; });
    execFileSync('prlimit', ['--core=0:0', '--pid', String(own)]); // no dump beside the sources
    execFileSync('kill', ['-SEGV', String(own)]);
    await expect.poll(() => existsSync(`/proc/${own}/exe`)).toBe(false);

    const after = (await (await chromium.connectOverCDP(`http://127.0.0.1:${port}`)).contexts().flatMap((one) => one.pages())).find((one) => one.url().includes('/app/'))!;
    await expect(after.getByText(CRASHED)).toBeVisible({ timeout: 20_000 });
    expect(await after.evaluate(() => document.documentElement.dataset.before), 'Modulo was not loaded again').toBe('crash');
    expect(existsSync(`/proc/${shell}`)).toBe(true);
    await stillWorks(after);
    await after.getByRole('button', { name: 'Start again' }).click();
    await expect(after.getByText(CRASHED)).toHaveCount(0);
    await expect(after.locator('[data-plugin-slot="personal-sops"]')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
  } finally { await browser.close(); }
});

test('uninstalling ends the frames, also those that are kept', async ({ page }) => {
  await openSops(page);
  await page.evaluate(() => { window.history.pushState(null, '', '/app/marketplace'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('[data-plugin-parking] iframe[data-plugin="personal-sops"]')).toHaveCount(1);
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/type a command/).fill('Personal SOPs');
  await expect(page.getByRole('option', { name: /Personal SOPs/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.getByPlaceholder(/search/i).first().fill('Personal SOPs');
  await page.getByText('Personal SOPs', { exact: true }).first().click();
  await page.getByRole('button', { name: /uninstall/i }).first().click();
  await expect(page.locator('iframe[data-plugin="personal-sops"]')).toHaveCount(0, { timeout: 10_000 });
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/type a command/).fill('Personal SOPs');
  await expect(page.getByRole('option', { name: /Personal SOPs/ })).toHaveCount(0);
});
