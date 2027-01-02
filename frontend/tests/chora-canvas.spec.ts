import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function open(page: Page, part: string) {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await page.goto(`/tests/fixtures/chora.html?part=${part}`);
}
async function accessible(page: Page) {
  await page.evaluate(axe); // through the debugger, so the page's own policy stays as it is
  for (const theme of ['light', 'bart']) {
    const found = await page.evaluate(async (name) => {
      document.documentElement.dataset.theme = name;
      await new Promise((done) => setTimeout(done, 300)); // colours fade
      const engine = (window as unknown as { axe: { run(options: object): Promise<{ violations: { id: string; nodes: { html: string; failureSummary?: string }[] }[] }> } }).axe;
      return (await engine.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 200)} ${v.nodes[0].failureSummary ?? ''}`);
    }, theme);
    expect(found, theme).toEqual([]);
  }
}
/** Chooses in a combobox: the options are in a layer above the page. */
async function choose(field: Locator, option: string) {
  await field.click();
  await field.page().getByRole('option', { name: option, exact: true }).click();
}
/** An empty canvas makes a small PNG, a picture a larger one. */
const drawn = (page: Page) => page.locator('canvas').first().screenshot().then((png) => png.length);

test('a graph is read with the keyboard, the pointer and the table', async ({ page }) => {
  await open(page, 'graph');
  const canvas = page.getByRole('application', { name: /^Links/ });
  const status = page.getByRole('status').filter({ hasText: 'nodes' });
  await expect(status).toContainText('400 nodes, 399 links. Nothing selected.');
  await expect.poll(() => drawn(page)).toBeGreaterThan(5000);
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('Selected: Node');
  const first = await status.textContent();
  await page.keyboard.press('ArrowLeft');
  await expect(status).not.toHaveText(first!);
  await expect(page.getByRole('button', { name: 'Neighbors' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(status).toContainText('nodes within 1 step');
  await page.keyboard.press('Escape');
  await expect(status).toContainText('400 nodes');
  await choose(page.getByLabel('Cluster'), '2 (100 nodes)');
  await expect(status).toContainText('100 nodes');
  await choose(page.getByLabel('Cluster'), 'all');

  await page.getByRole('button', { name: 'Table' }).click();
  await page.getByRole('button', { name: 'Node 6', exact: true }).click();
  await expect(status).toContainText('Selected: Node 6, size 7, cluster 2');
  // The chosen node is in the middle; 15 pixels beside it still hits it after zooming in.
  await page.keyboard.press('Escape');
  for (let i = 0; i < 5; i += 1) await page.getByRole('button', { name: 'Zoom in' }).click();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 + 15, box.y + box.height / 2);
  await expect(status).toContainText('Selected: Node 6,');
  await accessible(page);
});

test('a drawing becomes a model that runs, without a pointer', async ({ page }) => {
  await open(page, 'model');
  const form = page.getByRole('form', { name: 'Add an element' });
  await form.getByLabel('Name and value').fill('Water = 20');
  await page.keyboard.press('Enter');
  await choose(form.getByLabel('Element'), 'Flow');
  await choose(form.getByLabel('From'), 'Water = 20');
  await form.getByLabel('Name and value').fill('drain = 0.05');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'stock water' })).toBeVisible();
  const slider = page.getByRole('slider', { name: /^Position in/ });
  await expect(slider).toHaveAttribute('aria-valuetext', /water 20/);
  await slider.focus();
  await page.keyboard.press('End');
  const last = Number(await slider.getAttribute('aria-valuenow'));
  expect(last).toBeGreaterThan(10);
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuenow', String(last - 1));
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('ArrowRight');
  const before = (await slider.getAttribute('aria-valuetext'))!;
  // Twice the drain: another run, at the same place.
  await page.getByLabel('drain_rate, exact value').fill('0.1');
  await expect(slider).not.toHaveAttribute('aria-valuetext', before);
  await expect(slider).toHaveAttribute('aria-valuetext', /water 18/);
  await accessible(page);
});

test('the model can be drawn, corrected and scrubbed with the pointer', async ({ page }) => {
  await open(page, 'model');
  await page.getByRole('button', { name: 'Start with an example' }).click();
  const slider = page.getByRole('slider', { name: /^Position in/ });
  await expect(slider).toBeVisible();
  await expect.poll(() => drawn(page)).toBeGreaterThan(2000);
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 100, { steps: 5 });
  await page.mouse.up();
  const now = Number(await slider.getAttribute('aria-valuenow'));
  const last = Number(await slider.getAttribute('aria-valuemax'));
  expect(Math.abs(now - last / 2)).toBeLessThan(last / 50);

  const drawing = page.getByRole('application', { name: /^Drawing/ });
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  const area = (await drawing.boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.75, area.y + area.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.92, area.y + area.height * 0.9, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('list', { name: 'Elements' }).getByRole('listitem')).toHaveCount(5);
  await page.getByRole('textbox', { name: 'Text of box-1' }).fill('Sewer = 1');
  await expect(page.getByRole('button', { name: 'stock sewer' })).toBeVisible();

  await page.getByText('Model source (chora.model-v2)').click();
  const model = page.getByLabel(/^What was read/);
  await model.fill('{ "schema": ');
  await page.getByRole('button', { name: 'Use this model' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await accessible(page);
});

test('recordings of Laplace and Praxis go on the same timeline', async ({ page }) => {
  await open(page, 'recordings');
  const file = page.getByLabel('Recording file');
  const slider = page.getByRole('slider', { name: /^Position in/ });
  const answer = (epoch: number) => `last write at epoch=${epoch} offset=3 insn=9 pid=1 rip=0x401000`;
  await file.setInputFiles({ name: 'writes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ writes: [{ addr: '0x10', len: 4, answer: answer(7) }, { addr: '0x20', len: 4, answer: answer(2) }] })) });
  await expect(slider).toHaveAttribute('aria-valuetext', /epoch 2, offset 3, instruction 9, 0x20: 4 bytes written by 0x401000/);
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', /epoch 7/);
  const events = ['process.created', 'process.outcome'].map((type, i) => JSON.stringify({ process_id: 'p1', type, payload: i ? { status: 'failed' } : {}, timestamp: `2026-01-01T00:00:0${i}Z` }));
  await file.setInputFiles({ name: 'events.jsonl', mimeType: 'text/plain', buffer: Buffer.from(events.join('\n')) });
  await expect(page.getByRole('region', { name: 'events.jsonl', exact: true })).toBeVisible();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', /process.outcome: failed/);
  await file.setInputFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText('Line 1 is not JSON');
});

test('a field is read cell by cell, and everything stays usable without WebGL', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, 'field');
  await page.getByRole('application', { name: /^Heat/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('status').filter({ hasText: 'cells' })).toContainText('Cell');
  await accessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await open(page, 'graph');
  await expect(page.getByText(/This browser cannot draw the picture/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Node 6', exact: true })).toBeVisible();
  await accessible(page);
});

test('payments, events and places are selected on the canvas and in the list alike', async ({ page }) => {
  await open(page, 'hubs');
  for (const name of ['Payments', 'Events', 'Things']) await page.getByRole('group', { name: `${name}: view` }).getByRole('button', { name: 'Split' }).click();
  await page.getByRole('button', { name: 'Payment p4', exact: true }).click();
  const cash = page.getByRole('slider', { name: 'Position in Cash flow' });
  await expect(cash).toHaveAttribute('aria-valuetext', /2026-03-05.*Payment 4/);
  await cash.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('list', { name: 'Payment' }).locator('[aria-current]')).toHaveText('Payment p5');

  await page.getByRole('button', { name: 'Event 11', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Position in Progress' })).toHaveAttribute('aria-valuetext', /process\.started/);

  const status = page.getByRole('status').filter({ hasText: 'links.' });
  await expect(status).toContainText('4 nodes, 4 links'); // Drill, Saw, Cellar and Shelf 2; the lamp is filtered away
  await page.getByRole('button', { name: 'Thing 1', exact: true }).click();
  await expect(status).toContainText('Selected: Drill');
  await accessible(page);
});

test('a failed simulation from the inbox is repeated bit for bit and rewound', async ({ page }) => {
  await open(page, 'card');
  await expect(page.getByAltText('Bathtub, still picture')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0); // nothing runs before somebody asks
  await page.getByRole('button', { name: 'Repeat and rewind the run' }).click();
  await expect(page.getByText('Stopped at tick 110')).toContainText('The state has the digest of the receipt.');
  await expect.poll(() => drawn(page)).toBeGreaterThan(3000);
  const position = page.getByRole('slider', { name: 'Position in Bathtub' });
  await position.focus();
  await page.keyboard.press('Home');
  await expect(position).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('End');
  await expect(position).toHaveAttribute('aria-valuenow', '110');
  await expect(page.getByRole('button', { name: 'Reject the change' })).toBeDisabled();
  await page.getByLabel('Reason (required)').fill('Open the drain first');
  await expect(page.getByRole('button', { name: 'Reject the change' })).toBeEnabled();
  await accessible(page);
});

test('without WebGL2 a failed simulation keeps its still picture', async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function get(this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === 'webgl2' ? null : (real as (...all: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof real;
  });
  await open(page, 'card');
  await page.getByRole('button', { name: 'Repeat and rewind the run' }).click();
  await expect(page.getByText('Stopped at tick 110')).toContainText('The state has the digest of the receipt.');
  await expect(page.getByAltText('Bathtub, still picture')).toBeVisible();
});
