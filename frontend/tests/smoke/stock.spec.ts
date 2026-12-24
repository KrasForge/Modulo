import { expect, test } from '@playwright/test';
import { pluginView } from '../fixtures/pluginView';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block' });

test('/bom-source checks a project against the stock, and books only when asked to', async ({ page }) => {
  const records = await installWorkspaceFixture(page, ['electronics-parts', 'electronics-projects']);
  records.set('workspace-electronics/data', { key: 'data', schemaId: 'modulo.workspace.electronics', schemaVersion: 1, version: 1, deleted: false, createdAt: '2026-09-07T00:00:00Z', updatedAt: '2026-09-07T00:00:00Z',
    value: { projects: [{ id: 'proj', title: 'Preamp', type: 'Module', status: 'PCB', revision: 'A', nextAction: '', definitionOfDone: '' }],
      parts: [{ id: 'part', name: 'Resistor 10k', category: 'Passive', package: '0603', quantity: 9, minimum: 0, location: 'A1' }],
      bom: [{ id: 'line', projectId: 'proj', reference: 'R1 R2', value: '10k', quantity: 2 }] } });
  const booked: string[] = [];
  const line = { wanted: '10k', references: ['R1', 'R2'], partId: 'part', part: 'Resistor 10k', location: 'A1', quantity: 2, inStock: 9, missing: 0, by: 'value' };
  await page.route('**/api/stock/**', async (route) => {
    const request = route.request();
    if (request.url().endsWith('/check')) return route.fulfill({ json: { complete: true, lines: [line] } });
    if (request.method() === 'GET') return route.fulfill({ json: [] });
    booked.push(request.postData() ?? '');
    return route.fulfill({ json: { id: 'bom-1', purpose: 'Preamp', bookedBy: 'modulo', lines: [{ partId: 'part', part: 'Resistor 10k', quantity: 2, left: 7 }], createdAt: '2026-09-07T00:00:00Z', reversedAt: null } });
  });
  await page.goto('/app/para-tasks');
  await page.getByRole('button', { name: 'Search and commands' }).click();
  await page.getByRole('combobox').fill('/bom-source preamp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/electronics-orders\?check=preamp/);
  const orders = pluginView(page);
  await orders.getByRole('button', { name: 'Check the stock' }).click();
  await expect(orders.getByText('same value only')).toBeVisible();
  expect(booked).toEqual([]);
  await orders.getByRole('button', { name: 'Book the parts out' }).click();
  await expect(orders.getByText('Taken out: 2 × Resistor 10k.')).toBeVisible();
  expect(booked).toHaveLength(1);
});
