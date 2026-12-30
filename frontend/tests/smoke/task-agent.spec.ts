import { expect, test } from '@playwright/test';
import { pluginView } from '../fixtures/pluginView';
import { installWorkspaceFixture } from '../fixtures/workspaceApi';

test.use({ serviceWorkers: 'block' });

test('a task under Time & Tasks can be given to an agent, from inside the frame of its plugin', async ({ page }) => {
  const records = await installWorkspaceFixture(page, ['para-core', 'para-tasks']);
  records.set('workspace-para/data', { key: 'data', schemaId: 'modulo.workspace.para', schemaVersion: 1, version: 1, deleted: false, createdAt: '2026-09-07T00:00:00Z', updatedAt: '2026-09-07T00:00:00Z',
    value: { version: 1, projects: [], areas: [], resources: [], goals: [], inbox: [], reviews: [],
      tasks: [{ id: 't-1', title: 'Compare three VPNs', status: 'Next', priority: 'P2', energy: 'Medium' }] } });
  const runs: object[] = [];
  await page.route('**/api/praxis/**', async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname.slice('/api/praxis'.length);
    if (path === '/status') return route.fulfill({ json: { configured: true, executors: { harness: [] } } });
    if (path === '/processes/p-1') return route.fulfill({ json: { process_id: 'p-1', state: 'completed', result: { outcome: { stdout: 'Take the second one.' } },
      summary: { finished: true, execution: { status: 'completed', reason: null } } } });
    if (path !== '/processes') return route.fulfill({ status: 404, json: {} });
    if (request.method() === 'GET') return route.fulfill({ json: { processes: runs } });
    runs.push({ processId: 'p-1', objective: 'o', executor: 'harness', publishRequested: false, createdAt: null, task: 'para:t-1', active: false });
    return route.fulfill({ status: 202, json: { process_id: 'p-1' } });
  });
  await page.goto('/app/para-tasks');
  const tasks = pluginView(page);
  await expect(tasks.getByText('Compare three VPNs')).toBeVisible();
  await tasks.getByRole('button', { name: 'Let an agent do Compare three VPNs' }).click();
  await tasks.getByRole('button', { name: 'Start agent' }).click();
  await expect(tasks.getByText('Take the second one.')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
