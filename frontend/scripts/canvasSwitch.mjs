/**
 * Changes between List and Canvas with 100,000 notes and measures the frames (MODULO-210): at least 55 a second, and the
 * view is not loaded anew. Needs a machine with a graphics card; its name is a part of the result.
 *   node scripts/canvasSwitch.mjs <baseUrl of a build with somebody signed in> [notes]
 */
import os from 'node:os';
import { chromium } from 'playwright';

const [base = 'http://127.0.0.1:5188', count = '100000'] = process.argv.slice(2);
const N = Number(count), TURNS = 20, LEAST = 55;
const time = '2026-09-07T00:00:00Z';
const notes = Array.from({ length: N }, (_, i) => ({ id: i + 1, title: `Note ${i + 1}`, content: '', markdownContent: '', tags: [], createdAt: time, updatedAt: time }));
const links = Array.from({ length: Math.round(N * 1.5) }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, linkType: 'related', sourceNoteId: (i % N) + 1, targetNoteId: ((i * 7919 + (i >> 4)) % N) + 1 }));
const installed = { key: 'installed', schemaId: 'modulo.workspace.installations', schemaVersion: 1, version: 1, value: ['notes-editor', 'graph-view'].map((id) => ({ id, enabled: true })), deleted: false, createdAt: time, updatedAt: time };

const browser = await chromium.launch({ ...(process.env.CHROMIUM ? {} : { channel: 'chromium' }), headless: !process.env.HEADED, executablePath: process.env.CHROMIUM, args: ['--ignore-gpu-blocklist', '--enable-gpu', ...(process.env.GPU_ARGS ?? '--use-angle=gl-egl').split(' ')] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const bodies = { '/api/notes': JSON.stringify(notes), '/api/note-links': JSON.stringify(links), '/api/links': JSON.stringify(links) };
await page.route('**/ws/**', (route) => route.abort());
await page.route('**/api/**', (route) => {
  const { pathname, searchParams } = new URL(route.request().url());
  if (bodies[pathname]) return route.fulfill({ contentType: 'application/json', body: bodies[pathname] });
  if (!pathname.includes('/plugin-state/')) return route.fulfill({ json: [] });
  if (searchParams.has('generation')) return route.fulfill({ json: { generation: '00000000-0000-4000-8000-000000000001' } });
  if (pathname.endsWith('/workspace-settings')) return route.fulfill({ json: { records: [installed], nextCursor: null } });
  if (pathname.endsWith('/workspace-settings/installed')) return route.fulfill({ json: installed });
  return /plugin-state\/[^/]+$/.test(pathname) ? route.fulfill({ json: { records: [], nextCursor: null } }) : route.fulfill({ status: 404, json: { code: 'STATE_NOT_FOUND' } });
});
await page.goto(`${base}/app/notes`);
const view = page.frameLocator('[data-plugin-slot] iframe').first();
await view.getByText(`${N} notes`).waitFor({ timeout: 180_000 });
const opened = Date.now();
await view.getByRole('button', { name: 'Canvas', exact: true }).click();
await view.locator('canvas[role="application"]').waitFor({ timeout: 300_000 });
const arranged = Date.now() - opened;
await page.waitForTimeout(2000);

const frame = page.frames().find((one) => one.url().includes('/plugin-frame.html'));
const result = await frame.evaluate(async (turns) => {
  const button = (name) => [...document.querySelectorAll('button')].find((one) => one.textContent === name);
  const canvas = document.querySelector('canvas[role="application"]');
  const gl = canvas.getContext('webgl2'), about = gl.getExtension('WEBGL_debug_renderer_info');
  const times = [];
  let running = true;
  const tick = (now) => { times.push(now); if (running) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
  for (let i = 0; i < turns; i += 1) {
    button(i % 2 ? 'Canvas' : 'List').click();
    // On the canvas it moves all the time, so that each frame draws all nodes.
    for (let step = 0; step < 15; step += 1) { if (i % 2) canvas.dispatchEvent(new KeyboardEvent('keydown', { key: step % 2 ? 'ArrowLeft' : 'ArrowRight', shiftKey: true, bubbles: true })); await pause(16); }
  }
  running = false;
  const gaps = times.slice(1).map((one, i) => one - times[i]).sort((a, b) => a - b);
  return { fps: 1000 * gaps.length / (times.at(-1) - times[0]), p95: gaps[Math.floor(gaps.length * 0.95)], longest: gaps.at(-1), frames: gaps.length, same: canvas.isConnected,
    card: about ? gl.getParameter(about.UNMASKED_RENDERER_WEBGL) : 'unknown' };
}, TURNS);
const alive = page.frames().includes(frame) && !frame.isDetached();
console.log(JSON.stringify({ notes: N, links: links.length, machine: `${os.cpus()[0].model}, ${result.card}`, browser: browser.version(), arrangedMs: arranged, changes: TURNS,
  fps: +result.fps.toFixed(1), frameP95Ms: +result.p95.toFixed(1), longestFrameMs: +result.longest.toFixed(1), reloaded: !(alive && result.same) }, null, 2));
await browser.close();
if (result.fps < LEAST || !alive || !result.same) process.exit(1);
