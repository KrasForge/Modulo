import {
  ACTIONS, FLOW_NAMESPACE, RESEARCH_QUESTIONS, badgeFor, trailFrom, buildRecords, dueQueue, enqueue, grantNeedsRenewal,
  markFailure, normalizeQueue, originPattern, parsePairingCode, removeFromQueue, safeCaptureUrl,
} from './flow-capture.mjs';

const api = globalThis.browser || globalThis.chrome;
const PAIRING_KEY = 'moduloPairing';
const QUEUE_KEY = 'moduloCaptureQueue';
const BRANCH_KEY = 'moduloTrailBranch';
const readBranch = async () => (await api.storage.local.get(BRANCH_KEY))?.[BRANCH_KEY] || '';
const ALARM = 'modulo-capture-sync';

const readable = (error) => (error instanceof Error ? error.message : String(error || 'Request failed.'));
const supportedTab = (tab) => Boolean(tab && safeCaptureUrl(tab.url) && !tab.incognito);

async function readPairing() { return (await api.storage.local.get(PAIRING_KEY))?.[PAIRING_KEY] || null; }
async function writePairing(value) { await api.storage.local.set({ [PAIRING_KEY]: value }); }
async function readQueue() { return normalizeQueue((await api.storage.local.get(QUEUE_KEY))?.[QUEUE_KEY]); }
async function writeQueue(queue) { await api.storage.local.set({ [QUEUE_KEY]: normalizeQueue(queue) }); }

/** The popup asks for access (prompts need a click); here we only check it, waiting briefly for the grant. */
async function ensureOrigin(base) {
  if (!api.permissions?.contains) return;
  const origins = [originPattern(base)];
  for (let waited = 0; waited < 120_000; waited += 1000) {
    if (await api.permissions.contains({ origins })) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Allow access to ${base} to connect.`);
}

async function call(pairing, method, path, body) {
  const response = await fetch(`${pairing.base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Modulo-Plugin-Token': pairing.workload, 'X-Modulo-State-Grant': pairing.grant },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
  if (response.ok) { const text = await response.text(); return text ? JSON.parse(text) : null; }
  let detail = ''; try { detail = (await response.text()).slice(0, 200); } catch { /* status only */ }
  const error = new Error(response.status === 403 || response.status === 401 ? 'Modulo refused the connection. Pair again from Modulo → Browser extension.' : `Modulo returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  error.status = response.status;
  throw error;
}

/** Grants last an hour; renew before expiry (Modulo also accepts a recently expired one after sleep). */
async function freshPairing() {
  const pairing = await readPairing();
  if (!pairing) throw new Error('Not connected. Paste a pairing code from Modulo → Browser extension.');
  if (!grantNeedsRenewal(pairing.grantExpiresAt)) return pairing;
  const issued = await call(pairing, 'POST', '/api/plugin-state/callback/grants/rotate', { lifetimeSeconds: 3600 });
  const next = { ...pairing, grant: issued.token, grantExpiresAt: issued.grant?.expiresAt || '' };
  await writePairing(next);
  return next;
}

const statePath = (pairing, key = '') => `/api/plugin-state/callback/workspaces/${pairing.workspace}/${FLOW_NAMESPACE}${key ? `/${encodeURIComponent(key)}` : ''}`;

async function deliver(record) {
  const pairing = await freshPairing();
  try {
    await call(pairing, 'PUT', statePath(pairing, record.key), { expectedVersion: 0, schemaId: record.schemaId, schemaVersion: 1, value: record.value });
  } catch (error) {
    if (error.status === 409) return; // already delivered
    throw error;
  }
}

async function send(records) {
  let queue = await readQueue();
  const result = { sent: 0, queued: 0 };
  for (const record of records) {
    try { await deliver(record); result.sent += 1; }
    catch (error) { queue = markFailure(enqueue(queue, record), record.key, readable(error)); result.queued += 1; }
  }
  await writeQueue(queue);
  void refreshBadge();
  return result;
}

async function flushQueue() {
  let queue = await readQueue();
  for (const item of dueQueue(queue)) {
    try { await deliver(item.record); queue = removeFromQueue(queue, item.record.key); }
    catch (error) { queue = markFailure(queue, item.record.key, readable(error)); }
  }
  await writeQueue(queue);
  return queue.length;
}

async function refreshBadge() {
  try {
    const pairing = await freshPairing();
    const page = await call(pairing, 'GET', `${statePath(pairing)}?limit=200`);
    const records = page?.records || [];
    const badge = badgeFor(records);
    await api.action.setBadgeText({ text: badge.text });
    await api.action.setBadgeBackgroundColor?.({ color: badge.exploring ? '#16a34a' : '#ea580c' });
    await api.action.setTitle({ title: badge.title });
    return { badge, trail: trailFrom(records) };
  } catch {
    await api.action.setBadgeText({ text: '' });
    return null;
  }
}

/** Selected text of the active tab, read only when you act (activeTab permission). */
async function selectionOf(tab) {
  try {
    const result = await api.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(window.getSelection?.()?.toString() || '').trim() });
    return result?.[0]?.result || '';
  } catch { return ''; }
}

async function tabsFor({ tabIds, selectionOverride }) {
  const current = await api.windows.getCurrent();
  const all = await api.tabs.query({ windowId: current.id });
  const active = all.find((tab) => tab.active);
  const wanted = Array.isArray(tabIds) && tabIds.length ? new Set(tabIds.map(Number)) : new Set([active?.id]);
  const chosen = all.filter((tab) => wanted.has(tab.id) && supportedTab(tab));
  if (!chosen.length) throw new Error('Private, browser-internal and non-web pages are excluded.');
  return Promise.all(chosen.map(async (tab) => ({ title: tab.title, url: tab.url, incognito: tab.incognito,
    selection: tab.id === active?.id ? (selectionOverride || await selectionOf(tab)) : '' })));
}

async function capture(message) {
  const fromVisitId = typeof message.fromVisitId === 'string' ? message.fromVisitId : await readBranch();
  const records = buildRecords({ actionId: message.actionId, questionId: message.questionId, note: message.note, fromVisitId, tabs: await tabsFor(message) });
  return send(records);
}

async function state() {
  const pairing = await readPairing();
  const current = await api.windows.getCurrent();
  const tabs = await api.tabs.query({ windowId: current.id });
  const queue = await readQueue();
  return {
    connected: Boolean(pairing), base: pairing?.base || '',
    tabs: tabs.filter(supportedTab).map((tab) => ({ id: tab.id, title: tab.title, url: safeCaptureUrl(tab.url), active: tab.active })),
    queue: queue.map((item) => ({ key: item.record.key, title: item.record.value?.title, attempts: item.attempts, lastError: item.lastError })),
  };
}

async function handle(message) {
  if (!message || typeof message !== 'object') return { ok: false, error: 'Invalid request.' };
  switch (message.type) {
    case 'state': { const live = await refreshBadge(); return { ok: true, ...(await state()), badge: live?.badge ?? null, trail: live?.trail ?? null, branch: await readBranch() }; }
    case 'branch': await api.storage.local.set({ [BRANCH_KEY]: typeof message.visitId === 'string' ? message.visitId : '' }); return { ok: true };
    case 'pair': {
      const pairing = parsePairingCode(message.code);
      await ensureOrigin(pairing.base);
      await writePairing(pairing);
      await call(await freshPairing(), 'GET', `${statePath(pairing)}?limit=1`);
      void refreshBadge();
      return { ok: true, base: pairing.base };
    }
    case 'unpair': await api.storage.local.remove(PAIRING_KEY); await api.action.setBadgeText({ text: '' }); return { ok: true };
    case 'retry': return { ok: true, queued: await flushQueue() };
    case 'capture': return { ok: true, ...(await capture(message)) };
    default: return { ok: false, error: 'Unsupported request.' };
  }
}

function createMenus() {
  api.contextMenus.removeAll().then(() => {
    api.contextMenus.create({ id: 'modulo', title: 'Modulo', contexts: ['page', 'selection', 'link'] });
    for (const action of ACTIONS) {
      if (action.id === 'research-this') {
        api.contextMenus.create({ id: 'modulo:research', parentId: 'modulo', title: action.label, contexts: ['page', 'selection', 'link'] });
        for (const question of RESEARCH_QUESTIONS) api.contextMenus.create({ id: `modulo:research-this:${question.id}`, parentId: 'modulo:research', title: question.label, contexts: ['page', 'selection', 'link'] });
      } else api.contextMenus.create({ id: `modulo:${action.id}`, parentId: 'modulo', title: action.label, contexts: ['page', 'selection', 'link'] });
    }
  });
}

api.runtime.onMessage.addListener((message, _sender, respond) => {
  handle(message).then(respond).catch((error) => respond({ ok: false, error: readable(error) }));
  return true;
});

api.contextMenus.onClicked.addListener((info, tab) => {
  if (typeof info.menuItemId !== 'string' || !info.menuItemId.startsWith('modulo:') || !supportedTab(tab)) return;
  const [, actionId, questionId] = info.menuItemId.split(':');
  const link = info.linkUrl && safeCaptureUrl(info.linkUrl);
  const tabs = link ? Promise.resolve([{ title: info.selectionText || link, url: link, selection: '' }]) : tabsFor({ tabIds: [tab.id], selectionOverride: info.selectionText || '' });
  void Promise.all([tabs, readBranch()]).then(([items, fromVisitId]) => send(buildRecords({ actionId, questionId, fromVisitId, tabs: items }))).catch(() => undefined);
});

const schedule = () => api.alarms.create(ALARM, { periodInMinutes: 5 });
api.runtime.onInstalled.addListener(() => { createMenus(); void schedule(); });
api.runtime.onStartup.addListener(() => { createMenus(); void schedule(); });
api.alarms.onAlarm.addListener((alarm) => { if (alarm.name === ALARM) { void flushQueue(); void refreshBadge(); } });
createMenus();
