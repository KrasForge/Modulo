/**
 * Plugins in their frames inside the packaged app (docs/architecture/decisions.md, 0014). Needs an APK whose web
 * build is signed in (frontend/vite.sweep.config.ts), because plugins start only after sign-in.
 */
import { readFileSync } from 'node:fs';
import { command, eventually, packageId } from './adbWebView.mjs';

const manifests = JSON.parse(readFileSync(new URL('../../../frontend/src/features/workspace/plugins/generated/manifests.json', import.meta.url), 'utf8'));
const ids = ['notes-editor', ...manifests.map((one) => one.id).filter((id) => id !== 'notes-editor')];
const TIME = '2026-09-07T00:00:00Z';
/** What the server would say: an account with these plugins and nothing else. */
function answer(address, installed) {
  const url = new URL(address);
  if (url.pathname.endsWith('/summary')) return { counts: [] };
  if (url.pathname === '/api/workflow-runs') return { items: [] };
  const state = /plugin-state\/([^/]+)(\/[^/]+)?$/.exec(url.pathname);
  if (!state) return [];
  if (url.searchParams.has('generation')) return { generation: '00000000-0000-4000-8000-000000000001' };
  const record = { key: 'installed', schemaId: 'modulo.workspace.installations', schemaVersion: 1, version: 1, deleted: false, createdAt: TIME, updatedAt: TIME, value: installed.map((id) => ({ id, enabled: true })) };
  return { records: state[1] === 'workspace-settings' ? [record] : [], nextCursor: null };
}

const launch = () => command('shell', 'am', 'start', '-W', '-n', `${packageId}/.MainActivity`);

/** A DevTools session that can also run code inside the frames of the page. */
async function devTools(installed, patienceMs = 120_000) {
  const pid = await eventually(async () => {
    const value = await command('shell', 'pidof', packageId);
    if (!/^\d+$/.test(value)) throw new Error('not started');
    return value;
  }, 'App process');
  const port = Number(await command('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`));
  const page = await eventually(async () => {
    const found = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((one) => one.type === 'page' && one.url.startsWith('https://localhost'));
    if (!found) throw new Error('no page');
    return found;
  }, 'WebView');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve); socket.addEventListener('error', reject); });
  // A page that is ending or hangs never answers.
  const patience = setTimeout(() => socket.close(), patienceMs);
  socket.addEventListener('close', () => { clearTimeout(patience); for (const one of waiting.values()) one.reject(new Error('the page does not answer')); waiting.clear(); });
  const waiting = new Map(), contexts = new Map(), said = [];
  let next = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })); });
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (method === 'Runtime.executionContextCreated') contexts.set(params.context.id, params.context);
    if (method === 'Runtime.executionContextDestroyed') contexts.delete(params.executionContextId);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') said.push(params.args.map((one) => one.value ?? one.description).join(' ').slice(0, 300));
    if (method === 'Fetch.requestPaused') void send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200,
      responseHeaders: [['Access-Control-Allow-Origin', 'https://localhost'], ['Access-Control-Allow-Headers', '*, Authorization'], ['Access-Control-Allow-Methods', '*'], ['Content-Type', 'application/json']].map(([name, value]) => ({ name, value })),
      body: Buffer.from(JSON.stringify(answer(params.request.url, installed))).toString('base64') }).catch(() => undefined);
    if (id) { const one = waiting.get(id); waiting.delete(id); if (error) one.reject(new Error(error.message)); else one.resolve(result); }
  });
  await send('Runtime.enable');
  if (installed) await send('Fetch.enable', { patterns: [{ urlPattern: 'https://modulo.invalid/*' }] });
  const run = async (body, contextId) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, contextId, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  /** Contexts of frames without an origin. */
  const frames = () => [...contexts.values()].filter((one) => one.auxData?.isDefault && (one.origin === '://' || one.origin === 'null' || one.origin === ''));
  return { run, frames, said, contexts, close: () => { socket.close(); return command('forward', '--remove', `tcp:${port}`); } };
}

/** Starts the app anew with a session that can look into it. */
async function open(installed) {
  await command('shell', 'am', 'force-stop', packageId);
  await launch();
  const tools = await devTools(installed);
  const go = (path) => tools.run(`history.pushState(null, '', '${path}'); dispatchEvent(new PopStateEvent('popstate'));`);
  await eventually(async () => { if (!await tools.run(`return document.body.innerText.length > 20`)) throw new Error('nothing shown'); }, 'First screen');
  await go('/app/settings');
  await eventually(async () => { if (!await tools.run(`return !!document.querySelector('[data-view]')`)) throw new Error((await tools.run('return document.body.innerText')).slice(0, 200)); }, 'Shell');
  /** Milliseconds until a view of a plugin is there. */
  const view = async (path) => {
    const started = await tools.run('return performance.now()');
    await go(path);
    // The page itself notes the time, so that the way to this script does not count.
    return Math.round(await tools.run(`return new Promise((done, fail) => {
      const end = setTimeout(() => fail(new Error('${path} did not open')), 40000);
      const look = () => { if (document.querySelector('[data-plugin-slot]')?.getAttribute('aria-busy') === 'false') { clearTimeout(end); done(performance.now()); } else setTimeout(look, 10); };
      setTimeout(look, 10);
    })`) - started);
  };
  return { ...tools, go, view };
}
/** Megabytes of the app and of the process that renders its pages. */
async function memory() {
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const list = (await command('shell', 'ps', '-A', '-o', 'PID,NAME')).split('\n').filter((line) => line.includes(packageId) || line.includes('sandboxed_process')).map((line) => line.trim().split(/\s+/)[0]);
  let sum = 0;
  for (const pid of list) sum += Number(/TOTAL PSS:\s+(\d+)/.exec(await command('shell', 'dumpsys', 'meminfo', pid).catch(() => ''))?.[1] ?? 0);
  return Math.round(sum / 1024);
}

// With the screen off no touch arrives and nothing is drawn.
await command('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
await command('shell', 'wm', 'dismiss-keyguard');
const tools = await open(ids.slice(0, 1));
try {
  const openedInMs = await tools.view('/app/notes');
  const [frame] = tools.frames();
  if (!frame) throw new Error(`No frame without an origin: ${JSON.stringify([...tools.contexts.values()].map((one) => one.origin))}`);
  const inside = await tools.run(`
    const reach = (work) => { try { return String(work()); } catch (error) { return error.name; } };
    return {
      origin: String(self.origin),
      parent: reach(() => parent.document.title),
      native: ['CapacitorCookiesAndroidInterface', 'CapacitorHttpAndroidInterface', 'androidBridge'].filter((name) => name in window),
      platform: window.Capacitor?.getPlatform(),
      request: await fetch('/api/banking/accounts').then(() => 'answered', (error) => error.name),
    };`, frame.id);
  const page = await tools.run(`return { bridge: !!window.Capacitor?.Plugins?.ModuloStateCache, keeps: 'moveBefore' in Element.prototype, version: navigator.userAgent.match(/Chrome\\/([\\d.]+)/)?.[1] }`);
  console.log(JSON.stringify({ openedInMs, inside, page }, null, 1));
  await eventually(async () => { const text = await tools.run('return document.body.innerText', frame.id); if (text.length < 10) throw new Error(`the view shows only "${text}"`); }, 'Content of the view');
  if (inside.origin !== 'null' || inside.parent !== 'SecurityError' || inside.request !== 'NotGranted') throw new Error('The frame is not closed off');
  if (inside.native.length) throw new Error(`Native interfaces in the frame: ${inside.native}`);
  if (inside.platform !== 'android') throw new Error('The plugin does not know that it runs on Android');
  if (!page.bridge) throw new Error('Modulo lost its own bridge');
} catch (error) {
  console.error('In the console:', tools.said.slice(-8));
  throw error;
} finally { await tools.close(); }

/** The text and the places of what is on the screen, also of Android's own dialogs. */
async function screen() {
  await command('shell', 'uiautomator', 'dump', '/sdcard/modulo-screen.xml');
  return command('shell', 'cat', '/sdcard/modulo-screen.xml');
}
const appPid = () => command('shell', 'pidof', packageId);

// A plugin in an endless loop: Modulo hangs with it, asks, and starts again. The same way back follows a crash.
{
  const before = await appPid();
  const app = await open(ids.slice(0, 1));
  const pid = await appPid();
  if (!pid || pid === before) throw new Error('The app did not start anew');
  await app.view('/app/notes');
  void app.run('for (;;) {}', app.frames()[0].id).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await app.close(); // Android reports no hang while somebody debugs the page
  const button = await eventually(async () => {
    // Keys, and not touches: test images draw nothing, so a touch hits nothing. The first only moves the focus into
    // the page, and each starts the waiting time of Android anew.
    await command('shell', 'input', 'keyevent', 'KEYCODE_TAB');
    await new Promise((resolve) => setTimeout(resolve, 8000));
    const found = /text="Start again"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(await screen());
    if (!found) throw new Error('no question');
    return found.slice(1).map(Number);
  }, 'Question after an endless loop', 6);
  await command('shell', 'input', 'tap', String((button[0] + button[2]) / 2), String((button[1] + button[3]) / 2));
  const again = await eventually(async () => {
    const one = await devTools(ids.slice(0, 1), 8000);
    try {
      if (!await one.run('return document.body.innerText.length > 20')) throw new Error('nothing shown');
      return one;
    } catch (error) { await one.close(); throw error; }
  }, 'Modulo after the loop', 20);
  const where = await again.run('return location.pathname');
  if (await appPid() !== pid) throw new Error('Android closed the app');
  if (where.includes('notes')) throw new Error('Modulo opened the stuck plugin again');
  await again.close();
  console.log(JSON.stringify({ afterEndlessLoop: 'started again', where }));
}

for (const count of [1, 10, 130]) {
  const installed = ids.slice(0, count);
  const app = await open(installed);
  try {
    const idleMb = await memory();
    const views = manifests.filter((one) => installed.includes(one.id) && one.mount.length).map((one) => one.mount[0].view).slice(0, 7);
    const opened = [];
    for (const view of views) opened.push(await app.view(`/app/${view}`));
    const later = opened.slice(1).sort((a, b) => a - b);
    console.log(JSON.stringify({ plugins: count, idleMb, firstViewMs: opened[0], laterViewMs: later[Math.floor(later.length / 2)], frames: await app.run(`return document.querySelectorAll('iframe[data-plugin]').length`), openMb: await memory() }));
  } finally { await app.close(); }
}
