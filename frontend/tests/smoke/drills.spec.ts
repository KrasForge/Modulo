import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { pageErrors, pluginView } from '../fixtures/pluginView';
import { installWorkspaceToolsFixture } from '../fixtures/workspaceToolsApi';

test.use({ serviceWorkers: 'block' });
const document = (revision: number) => readFileSync(new URL(`../../../backend/src/test/resources/dossier/report-${revision}.json`, import.meta.url), 'utf8');

test('/drill opens a deck, and its card leads to the exact passage, also after the note changed', async ({ page }) => {
  test.slow();
  const errors = pageErrors(page);
  const { notes } = await installWorkspaceToolsFixture(page, ['flashcards-spaced-repetition']);
  const filler = Array.from({ length: 60 }, (_, n) => `Paragraph ${n} of the note.`).join('\n\n');
  notes.push({ id: 3, title: 'Memory', content: `${filler}\n\nWe know that **retrieval** strengthens memory. It takes effort.\n\n${filler}`, tags: [], version: 1 });
  await page.goto('/app/flashcards-spaced-repetition');
  const drill = pluginView(page);
  await drill.getByRole('button', { name: 'Create from a note' }).click();
  await drill.getByRole('combobox', { name: 'Source note' }).click();
  await drill.getByRole('option', { name: 'Memory' }).click();
  await drill.getByLabel('Source passage').evaluate((field: HTMLTextAreaElement) => {
    const quote = '**retrieval** strengthens memory.', at = field.value.indexOf(quote);
    field.setSelectionRange(at, at + quote.length);
  });
  await drill.getByRole('button', { name: 'Use selected passage' }).click();
  await drill.getByRole('textbox', { name: 'Question', exact: true }).fill('What does retrieval do?');
  await drill.getByLabel('Deck', { exact: true }).fill('Learning');
  await drill.getByRole('button', { name: 'Add flashcard' }).first().click();
  await expect(drill.getByText('Flashcard added to the review queue.')).toBeVisible();

  await page.goto('/app/para-tasks');
  await page.getByRole('button', { name: 'Search and commands' }).click();
  await page.getByRole('combobox').fill('/drill learning');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/flashcards-spaced-repetition\?deck=learning/);
  await expect(pluginView(page).getByText('What does retrieval do?').first()).toBeVisible();
  await pluginView(page).getByRole('button', { name: 'Open source: Memory' }).click();
  await expect(page).toHaveURL(/notes\?note=3&passage=\d+-\d+/);
  const marked = pluginView(page).locator('[data-passage]');
  await expect(marked).toHaveText(['retrieval', ' strengthens memory.']);
  await expect(marked.first()).toBeInViewport();

  notes[2] = { ...notes[2], content: notes[2].content.replace('**retrieval** strengthens memory.', 'testing oneself helps.'), version: 2 };
  await page.goto('/app/flashcards-spaced-repetition?deck=Learning');
  await expect(pluginView(page).getByText('Source changed')).toBeVisible();
  await pluginView(page).getByRole('button', { name: 'Open source: Memory' }).click();
  await expect(marked).toHaveText(['testing oneself helps.']);
  expect(errors).toEqual([]);
});

test('a passage of a dossier becomes a card that knows about the next revision', async ({ page }) => {
  await installWorkspaceToolsFixture(page, ['flashcards-spaced-repetition']);
  const kept: number[] = [];
  const entry = (revision: number) => ({ sha256: String(revision).repeat(64), kind: 'noesis-report-export-v1', series: 'report:1', revision, title: 'Takeovers', madeAt: null, integrity: 'digest', createdAt: `2026-01-0${revision}T00:00:00Z` });
  await page.route('**/api/dossiers**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') { const { report } = route.request().postDataJSON() as { report: { revision: number } }; kept.unshift(report.revision); return route.fulfill({ json: entry(report.revision) }); }
    return path.endsWith('/dossiers') ? route.fulfill({ json: { items: kept.map(entry), sources: { noesis: false, metron: false } } })
      : route.fulfill({ contentType: 'application/json', body: document(Number(path.at(-1))) });
  });
  const add = (revision: number) => page.getByLabel('Document to add').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from(document(revision)) });
  await page.goto('/app/dossiers');
  await add(1);
  await page.getByRole('button', { name: 'Learn: Acme acquired Beta in 2024.' }).click();
  await page.getByLabel('Question for this passage').fill('Who bought Beta?');
  await page.getByRole('button', { name: 'Add card' }).click();
  await expect(page.getByText('The card is in the review queue.')).toBeVisible();
  await page.getByRole('button', { name: 'All documents' }).click();
  await add(2);
  await expect(page.getByText('Acme acquired Beta in March 2024.')).toBeVisible();

  await page.goto('/app/flashcards-spaced-repetition');
  await expect(pluginView(page).getByText('Source changed')).toBeVisible();
  await pluginView(page).getByRole('button', { name: 'Open source: Takeovers' }).click();
  await expect(page.locator('[data-passage]')).toContainText('Acme acquired Beta in March 2024.');
});
