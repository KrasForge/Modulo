/**
 * The human half of the Phase 3 gate: starts the Electron shell with the built frontend, signs in,
 * opens the approvals inbox and approves the one pending Praxis effect. gate.py starts this and checks
 * what Praxis and the receiver of the message saw.
 *
 * Environment: MODULO_BACKEND_URL, MODULO_OIDC_ORIGIN, MODULO_DESKTOP_PORT (read by desktop/main.js),
 * GATE_REASON (the reviewer's reason) and GATE_WORK (where the screenshots go).
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const { _electron: electron } = createRequire(path.join(root, 'frontend/package.json'))('@playwright/test');
const executablePath = createRequire(path.join(root, 'desktop/package.json'))('electron');
const origin = `http://localhost:${process.env.MODULO_DESKTOP_PORT}`;
const profile = mkdtempSync(path.join(tmpdir(), 'phase3-desktop-'));

const app = await electron.launch({
  executablePath,
  args: [path.join(root, 'desktop'), `--user-data-dir=${profile}`],
  env: process.env,
  timeout: 60_000,
});
let page;
const shot = name => page?.screenshot({ path: path.join(process.env.GATE_WORK, `desktop-${name}.png`) }).catch(() => {});
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(60_000);
  page.on('console', message => { if (message.type() === 'error') console.log(`console: ${message.text()}`); });
  // The app's own first page must be there before going elsewhere: the two loads would cancel each other.
  await page.waitForURL(`${origin}/**`, { waitUntil: 'load' });
  // The inbox is behind the sign-in, which leads back to it.
  await page.goto(`${origin}/app/approvals`);
  // Electron can lose a click in the first moments after a load: the page then never sees it. A person clicks again.
  const signIn = page.getByRole('button', { name: 'Sign in' });
  for (let left = 5; ; left--) {
    await signIn.click();
    if (await signIn.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false)) break;
    if (left === 1) throw new Error('nothing happens after a click on "Sign in"');
  }
  // Each decision is a row that opens on a click; the card with the signed decision is inside.
  const row = page.locator('[data-testid^="decision-row-"]');
  await row.first().waitFor();
  if (await row.count() !== 1) throw new Error(`${await row.count()} pending approvals, not one`);
  await row.locator('button[aria-expanded="false"]').click();
  const item = row.getByRole('listitem').filter({ hasText: 'Effect release · praxis' });
  await item.waitFor();
  await item.getByText('Details', { exact: true }).click();
  await item.getByText('Phase 3 gate: release is out').waitFor();
  await item.getByLabel(/^Reason/).fill(process.env.GATE_REASON);
  await shot('before');
  await item.getByRole('button', { name: 'Approve', exact: true }).click();
  // Only this text means that Praxis took the signed decision; if it is late or refuses, more follows.
  await page.getByRole('status').filter({ hasText: /decision signed \(approved\)\.$/ }).waitFor();
  await row.waitFor({ state: 'detached' });
  await shot('approved');
  console.log('approved in the desktop app');
} catch (error) {
  await shot('failed');
  console.log(page ? (await page.locator('body').innerText().catch(() => '')).slice(0, 1500) : 'no window');
  throw error;
} finally {
  await app.evaluate(({ app: main }) => main.exit(0)).catch(() => {});
  // Chromium's helpers may still write there for a moment. What is left behind must not decide the gate, nor hide why it failed.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.warn(`could not remove ${profile}: ${error.code}`);
  }
}
