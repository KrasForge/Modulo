/**
 * The browser half of the sign-in gate; run.sh starts it in Playwright's container.
 * Environment: ORIGIN, PASSWORD, SPKI (the key of the test certificate). It writes the subject of the
 * tokens to /out/subject, reads Authelia's one-time code from /out/code.txt and leaves screenshots there.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { chromium } = createRequire('/w/frontend/package.json')('@playwright/test');
const { ORIGIN, PASSWORD, SPKI } = process.env;
const issuer = `${ORIGIN}/sso`;
const browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${SPKI}`] });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const complaints = [];
page.on('console', (message) => { if (message.type() === 'error') complaints.push(message.text().split('\n')[0]); });
const shot = (name) => page.screenshot({ path: `/out/${name}.png` }).catch(() => {});

const cdp = await context.newCDPSession(page);
await cdp.send('WebAuthn.enable');
const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
  protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

/** Follows a sign-in from Modulo's button until the API has answered with the account. */
async function signIn(atTheProvider) {
  const tokens = page.waitForResponse((response) => response.url() === `${issuer}/api/oidc/token` && response.ok(), { timeout: 90_000 });
  const me = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/api/') && response.request().headers().authorization !== undefined && response.ok(), { timeout: 90_000 });
  await page.goto(`${ORIGIN}/app`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${issuer}/**`);
  await atTheProvider();
  const answer = await (await tokens).json();
  const claims = JSON.parse(Buffer.from(answer.access_token.split('.')[1], 'base64url').toString());
  await me;
  await page.waitForURL(`${ORIGIN}/app**`);
  assert.equal(claims.iss, issuer);
  assert.ok([claims.aud].flat().includes('modulo-api'), 'the token is not for the API');
  return { claims, token: answer.access_token };
}

try {
  const first = await signIn(async () => {
    await page.locator('#username-textfield').fill('owner');
    await page.locator('#password-textfield').fill(PASSWORD);
    await page.locator('#sign-in-button').click();
  });
  await shot('1-signed-in');
  console.log('signed in with the password');

  await page.goto(`${issuer}/settings/two-factor-authentication`);
  await page.locator('#webauthn-credential-add').click();
  await page.locator('#one-time-code').waitFor();
  const until = Date.now() + 20_000;
  let code;
  while (!(code = existsSync('/out/code.txt') && /^([A-Z0-9]{8})$/m.exec(readFileSync('/out/code.txt', 'utf8'))?.[1])) {
    if (Date.now() > until) throw new Error('Authelia wrote no one-time code.');
    await page.waitForTimeout(500);
  }
  await page.locator('#one-time-code').fill(code);
  await page.locator('#dialog-verify').click();
  await page.locator('#webauthn-credential-description').fill('Test key');
  await page.locator('#dialog-next').click();
  await page.getByText('Test key').first().waitFor();
  await shot('2-passkey-added');
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  assert.equal(credentials.length, 1);
  assert.equal(credentials[0].isResidentCredential, true);
  console.log('registered a passkey');

  // Without its cookies the provider knows nobody; only the authenticator is left.
  await context.clearCookies();
  const second = await signIn(async () => {
    await page.locator('#passkey-sign-in-button').click();
  });
  await shot('3-signed-in-with-the-passkey');
  console.log('signed in with the passkey');
  assert.notEqual(second.token, first.token);
  assert.equal(second.claims.sub, first.claims.sub);

  const forged = first.token.replace(/\.[^.]+$/, `.${'A'.repeat(342)}`);
  assert.equal((await context.request.get(`${ORIGIN}/api/me`, { headers: { Authorization: `Bearer ${forged}` }, ignoreHTTPSErrors: true })).status(), 401);
  writeFileSync('/out/subject', first.claims.sub);
} catch (error) {
  await shot('failed');
  console.error(complaints.join('\n'));
  console.error(page.url());
  console.error(await page.locator('body').innerText().catch(() => ''));
  throw error;
} finally {
  await browser.close();
}
