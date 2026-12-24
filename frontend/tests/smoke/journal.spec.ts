import { expect, test } from '@playwright/test';
import { pageErrors, pluginView } from '../fixtures/pluginView';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block' });
const PASSPHRASE = 'correct horse battery', OLD = 'Quarrelled with Kim', NEW = 'Made up with Kim';

test('the journal moves into encryption, closes with the page, and opens again', async ({ page }) => {
  test.slow();
  const errors = pageErrors(page), sent: string[] = [];
  const records = await installWorkspaceFixture(page, ['journal-reflection']);
  records.set('workspace-life-collections/journal-reflection', { key: 'journal-reflection', schemaId: 'modulo.workspace.life-collection', schemaVersion: 1, version: 1, deleted: false,
    value: { version: 1, records: [{ id: 'one', title: OLD, date: '2026-09-01' }], occurrenceCompletions: [] }, createdAt: '2026-09-07T00:00:00Z', updatedAt: '2026-09-07T00:00:00Z' });
  page.on('request', (request) => sent.push(request.postData() ?? ''));
  await page.goto('/app/journal-reflection');
  const journal = pluginView(page);
  await expect(journal.getByText('The journal is closed')).toBeVisible({ timeout: 20_000 });
  await expect(journal.getByText(OLD)).toHaveCount(0);

  // The passphrase is asked for in Modulo's own page, where a password manager can fill it in.
  await journal.getByRole('button', { name: 'Open the journal' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('1 existing entry will be encrypted')).toBeVisible();
  await expect(dialog.getByLabel('New passphrase')).toHaveAttribute('autocomplete', 'new-password');
  await dialog.getByLabel('New passphrase').fill(PASSPHRASE);
  await dialog.getByLabel('The same once more').fill(PASSPHRASE);
  await dialog.getByRole('button', { name: 'Encrypt the journal' }).click();
  const recovery = await dialog.getByLabel('Recovery key', { exact: true }).innerText({ timeout: 60_000 });
  await dialog.getByRole('checkbox').click();
  await dialog.getByRole('button', { name: 'Go on' }).click();
  await expect(dialog).toBeHidden();
  await expect(journal.getByText(OLD).first()).toBeVisible();
  expect(records.get('workspace-life-collections/journal-reflection')!.deleted).toBe(true);

  await journal.getByText(OLD).first().click();
  await journal.getByRole('button', { name: 'Edit' }).click();
  await journal.getByLabel('Title', { exact: true }).fill(NEW);
  await journal.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => records.get('workspace-journal-vault/one')?.version).toBe(2);
  const everything = JSON.stringify([...records.values()]) + sent.join();
  for (const secret of [OLD, NEW, PASSPHRASE, recovery]) expect(everything).not.toContain(secret);

  await page.reload();
  await journal.getByRole('button', { name: 'Open the journal' }).click();
  await dialog.getByLabel('Passphrase').fill('not the passphrase');
  await dialog.getByRole('button', { name: 'Open the journal' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('Passphrase').fill(PASSPHRASE);
  await dialog.getByRole('button', { name: 'Open the journal' }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  await expect(journal.getByText(NEW).first()).toBeVisible();
  await journal.getByRole('button', { name: 'Close the journal' }).click();
  await expect(journal.getByText(NEW)).toHaveCount(0);
  expect(errors).toEqual([]);
});
