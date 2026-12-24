/**
 * Shared Playwright phone harness: a Pixel-class touch viewport, a build with a
 * stubbed identity (vite.sweep.config.ts), a fixed note set and an in-memory plugin-state API, so phone checks
 * run against the real frontend without a backend or identity provider.
 */
import { chromium, devices } from 'playwright';

const TIME = '2026-09-07T00:00:00Z';
export const DEFAULT_PLUGINS = ['notes-editor', 'graph-view', 'daily-notes'];
export const NOTES = ['Quarterly planning', 'Meeting: infra review', 'Reading list', 'Android shell rollout',
  'Keycloak realm migration', 'Weekly review 2026-W37', 'Oracle deployment runbook', 'Design tokens audit',
  'Trip: Lisbon', 'Onboarding checklist', 'Glossary', 'Ideas backlog'].map((title, i) => ({
  id: i + 1, title,
  content: `# ${title}\n\nBody text for ${title}. Links to [[Reading list]] and carries a couple of sentences so a preview has something to show.`,
  markdownContent: `# ${title}\n\nBody text for ${title}. Links to [[Reading list]].`,
  tags: i % 3 === 0 ? [{ id: i + 1, name: 'work' }] : i % 3 === 1 ? [{ id: i + 1, name: 'personal' }, { id: i + 40, name: 'reading' }] : [],
  createdAt: '2026-09-01T10:00:00Z',
  updatedAt: `2026-09-${String(2 + (i % 10)).padStart(2, '0')}T10:00:00Z`,
}));

export async function openPhone({ plugins = DEFAULT_PLUGINS, fontScale = 1, notes = NOTES, links = [], storageThrows = false, viewport = { width: 412, height: 883 } } = {}) {
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH lets a preinstalled browser stand in for Playwright's pinned download.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
const page = await ctx.newPage();
if (storageThrows) {
  // Blocked site data: every browser Storage access throws, as in a hardened browser or a
  // WebView with DOM storage disabled. Plugins must keep working (#497).
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException('Storage is disabled', 'SecurityError'); } });
    }
  });
}
if (fontScale !== 1) {
  // Android's WebView applies the system font scale as text zoom; the shell's
  // rem-based type follows the root font size, which is what this reproduces.
  await page.addInitScript((scale) => {
    const apply = () => { document.documentElement.style.fontSize = `${scale * 100}%`; };
    if (document.documentElement) apply(); else document.addEventListener('DOMContentLoaded', apply);
  }, fontScale);
}

const records = new Map();
const writes = [];
records.set('workspace-settings/installed', {
  key: 'installed', schemaId: 'modulo.workspace.installations', schemaVersion: 1, version: 1,
  value: plugins.map((id) => ({ id, enabled: true })), deleted: false, createdAt: TIME, updatedAt: TIME,
});

await page.route('**/api/**', async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname;
  const method = route.request().method();
  if (method !== 'GET' && !path.includes('/plugin-state/')) writes.push({ namespace: path, key: '', method });
  if (path === '/api/notes' && method === 'POST') {
    const body = route.request().postDataJSON() ?? {};
    const note = { ...NOTES[0], id: 1000 + writes.length, title: body.title ?? 'Untitled Note', content: body.content ?? '',
      markdownContent: body.content ?? '', tags: [], createdAt: TIME, updatedAt: TIME };
    return route.fulfill({ json: note });
  }
  if (path === '/api/notes') return route.fulfill({ json: notes });
  if (path.startsWith('/api/notes/')) return route.fulfill({ json: notes.find((note) => String(note.id) === path.split('/')[3]) ?? notes[0] });
  if (path === '/api/links' || path === '/api/note-links') return route.fulfill({ json: links });
  if (path === '/api/tags') return route.fulfill({ json: [{ id: 1, name: 'work' }, { id: 2, name: 'personal' }, { id: 3, name: 'reading' }] });
  if (path === '/api/blueprints') return route.fulfill({ json: [] });
  if (path === '/api/workflow-runs/summary') return route.fulfill({ json: { counts: [] } });
  if (path === '/api/inbox/cards') return route.fulfill({ json: { cards: [], outcomes: {} } });
  if (path === '/api/inbox/reviews') return route.fulfill({ json: { reviews: [] } });
  if (path === '/api/inbox/count') return route.fulfill({ json: { waiting: 0 } });
  if (path === '/api/praxis/status') return route.fulfill({ json: { configured: false, executors: {} } });
  if (path === '/api/praxis/approvals') return route.fulfill({ json: { configured: false, complete: true, approvals: [] } });
  if (path === '/api/workflow-runs') return route.fulfill({ json: { items: [], hasMore: false } });
  const match = path.match(/^\/api\/workspaces\/personal\/plugin-state\/([^/]+)(?:\/([^/]+))?$/);
  if (!match) return route.fulfill({ json: [] });
  const namespace = decodeURIComponent(match[1]);
  const key = match[2] ? decodeURIComponent(match[2]) : undefined;
  // The state protocol pins every client to the server's storage generation.
  if (!key && url.searchParams.has('generation')) return route.fulfill({ json: { generation: '00000000-0000-4000-8000-000000000001' } });
  if (!key) return route.fulfill({ json: { records: [...records].filter(([id]) => id.startsWith(`${namespace}/`)).map(([, v]) => v), nextCursor: null } });
  const id = `${namespace}/${key}`;
  const current = records.get(id);
  if (route.request().method() === 'GET') return route.fulfill(current ? { json: current } : { status: 404, json: { code: 'STATE_NOT_FOUND' } });
  if (route.request().method() === 'DELETE') {
    const deleted = { ...(current ?? { key, createdAt: TIME }), version: (current?.version ?? 0) + 1, deleted: true, updatedAt: TIME };
    records.set(id, deleted);
    writes.push({ namespace, key, method: 'DELETE' });
    return route.fulfill({ json: deleted });
  }
  const body = route.request().postDataJSON();
  writes.push({ namespace, key, method: route.request().method() });
  const next = { key, schemaId: body.schemaId, schemaVersion: body.schemaVersion, value: body.value,
    version: (current?.version ?? 0) + 1, deleted: false, createdAt: current?.createdAt ?? TIME, updatedAt: TIME };
  records.set(id, next);
  return route.fulfill({ json: next });
});

const errors = [];
// The last one comes from `serviceWorkers: 'block'` itself, in frames without an origin.
page.on('pageerror', (e) => { if (!String(e).includes("Failed to read the 'serviceWorker' property")) errors.push(String(e).slice(0, 200)); });

/** Frames of plugins that are shown. Their content is on the screen like that of the page. */
async function shownFrames() {
  const shown = [page.mainFrame()];
  for (const frame of page.frames()) {
    if (!frame.url().includes('/plugin-frame.html')) continue;
    const element = await frame.frameElement().catch(() => undefined);
    if (await element?.isVisible().catch(() => false)) shown.push(frame);
  }
  return shown;
}
/** Runs the function in the page and in every frame that is shown. */
async function everywhere(work, argument) {
  const answers = [];
  for (const frame of await shownFrames()) answers.push(await frame.evaluate(work, argument).catch((error) => { if (/detached|destroyed|closed/i.test(String(error))) return undefined; throw error; }));
  return answers.filter((answer) => answer !== undefined);
}

async function settle(pause = 1200) {
  for (let i = 0; i < 40; i += 1) {
    const ready = await page.evaluate(() => !/^Loading/.test(document.body.innerText.trim()) && document.body.innerText.trim().length > 0);
    if (ready) break;
    await page.waitForTimeout(500);
  }
  for (let i = 0; i < 60 && (await everywhere(() => !!document.querySelector('[data-plugin-slot][aria-busy="true"]'))).includes(true); i += 1) await page.waitForTimeout(100);
  await page.waitForTimeout(pause);
}

/** Horizontal overflow outside deliberate scrollers, and touch targets under 48px. */
async function layoutReport() {
  const reports = await everywhere(() => {
    const vw = document.documentElement.clientWidth;
    const overflow = [], small = [];
    for (const el of document.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // A child of a deliberately swipeable strip is not an overflow bug.
      let inStrip = false;
      for (let up = el.parentElement; up && !inStrip; up = up.parentElement) {
        const x = getComputedStyle(up).overflowX;
        inStrip = x === 'auto' || x === 'scroll';
      }
      if (!inStrip && r.right > vw + 2 && overflow.length < 6) overflow.push(`${el.tagName.toLowerCase()}[${String(el.className.baseVal ?? el.className).slice(0, 55)}] in "${(el.parentElement?.getAttribute('aria-label') || el.parentElement?.textContent || '').trim().slice(0, 30)}" "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`);
      const tag = el.tagName.toLowerCase(), role = el.getAttribute('role');
      if (tag !== 'button' && tag !== 'a' && !['button', 'tab', 'checkbox', 'switch'].includes(role)) continue;
      // A link inside a sentence cannot be larger than its line, and what is hidden from sight is no target.
      if ((getComputedStyle(el).display.startsWith('inline') && el.closest('p')) || el.closest('.sr-only, [inert], [aria-hidden="true"]')) continue;
      // Controls that are drawn small have a larger, invisible area around them.
      const around = getComputedStyle(el, '::after'), area = around.content !== 'none' && around.position === 'absolute';
      const w = Math.max(r.width, area ? parseFloat(around.width) || 0 : 0), h = Math.max(r.height, area ? parseFloat(around.height) || 0 : 0);
      if ((Math.round(h) < 48 || Math.round(w) < 48) && small.length < 12)
        small.push(`${Math.round(w)}x${Math.round(h)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 26)}"`);
    }
    return { overflow, small };
  });
  return { overflow: reports.flatMap((one) => one.overflow), small: reports.flatMap((one) => one.small) };
}

return { browser, context: ctx, page, records, writes, errors, settle, layoutReport, shownFrames, everywhere };
}
