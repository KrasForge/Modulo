// Modulo capture: pure helpers for the browser extension. Everything the extension sends is a
// plugin-state record in Modulo's knowledge-flow namespace: a *handoff* between Knowledge stages, or a
// *capture* that Modulo files into Bookmarks or Sources. Page text is never sent, only title, URL and
// the text you selected.

const MAX_QUEUE_ITEMS = 50;
const MAX_TITLE = 500;
const MAX_URL = 2000;
const MAX_TEXT = 4000;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 15 * 60_000;

export const FLOW_NAMESPACE = 'knowledge-flow';
export const HANDOFF_SCHEMA = 'knowledge-handoff';
export const CAPTURE_SCHEMA = 'knowledge-capture';
export const STATUS_KEY = 'flow-status';
/** The running Exploration trail Modulo publishes, so "Add to trail" can branch from a chosen page. */
export const TRAIL_KEY = 'exploration-trail';
const VISIT_ID = /^visit:[0-9a-f]{32}$/;

/** The running trail (most recent page first), or null when no Exploration runs. */
export function trailFrom(records, now = Date.now()) {
  const status = records.find((record) => record.key === STATUS_KEY)?.value;
  const trail = records.find((record) => record.key === TRAIL_KEY)?.value;
  const running = status?.explorationActive && (!status.explorationEndsAt || Date.parse(status.explorationEndsAt) > now - 30 * 60_000);
  if (!running || !trail || !Array.isArray(trail.visits)) return null;
  const visits = trail.visits.filter((visit) => visit && VISIT_ID.test(visit.visitId) && typeof visit.title === 'string').slice(-40).reverse();
  return { title: typeof trail.sessionTitle === 'string' ? trail.sessionTitle : '', visits };
}

/** Research questions that travel with "Research this" (formerly separate Noesis actions). */
export const RESEARCH_QUESTIONS = Object.freeze([
  { id: 'research', label: 'Research this', question: '' },
  { id: 'verify-claim', label: 'Verify the claim', question: 'Verify the selected claim against primary and contrary evidence.' },
  { id: 'find-original', label: 'Find the original', question: 'Trace this to the earliest authoritative original.' },
  { id: 'find-related', label: 'Find related work', question: 'Find relevant related sources and distinguish independent work.' },
  { id: 'find-counterarguments', label: 'Find counterarguments', question: 'Find credible contrary evidence and unresolved objections.' },
  { id: 'explain', label: 'Explain it', question: 'Explain this with citations and visible uncertainty.' },
]);

/** Actions, each following one arrow of the Knowledge flow (or filing into Bookmarks/Sources). */
export const ACTIONS = Object.freeze([
  { id: 'flag-exploration', label: 'Flag for Exploration', kind: 'handoff', from: 'Awareness', to: 'Exploration', help: 'Queue it for your next Exploration session. Nothing opens now.' },
  { id: 'add-to-trail', label: 'Add to trail', kind: 'handoff', from: 'Awareness', to: 'Exploration', trail: true, help: 'Add it to the running Exploration session (or flag it when none runs).' },
  { id: 'research-this', label: 'Research this', kind: 'handoff', from: 'Awareness', to: 'Deep Research', help: 'Send it to Deep Research; it is also filed in Sources.' },
  { id: 'problem', label: 'This is a problem', kind: 'handoff', from: 'Awareness', to: 'Problem-Solving', help: 'Open it as a problem to solve.' },
  { id: 'read-later', label: 'Read later', kind: 'capture', intent: 'read-later', help: 'Add it to Bookmarks & Read Later.' },
  { id: 'save-source', label: 'Save source', kind: 'capture', intent: 'save-source', help: 'Add it to Sources & Citations.' },
]);

export const actionById = (id) => ACTIONS.find((action) => action.id === id);

const bounded = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function safeCaptureUrl(value) {
  try {
    const url = new URL(String(value));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href.slice(0, MAX_URL);
  } catch { return ''; }
}

/** Modulo's address: HTTPS anywhere; plain HTTP only on this machine (localhost, *.localhost) or the ZeroTier .zt network. */
export function safeModuloBase(value) {
  const safe = safeCaptureUrl(value);
  if (!safe) return '';
  const url = new URL(safe);
  const host = url.hostname.toLowerCase();
  const plainOk = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host) || host.endsWith('.localhost') || host.endsWith('.zt');
  if (url.protocol === 'http:' && !plainOk) return '';
  return url.origin;
}

/** Host permission pattern for Modulo's address. No port: Firefox only matches portless patterns, and they cover every port. */
export const originPattern = (base) => { const url = new URL(base); return `${url.protocol}//${url.hostname}/*`; };

/** The pairing code Modulo shows: base64url JSON with the address, a workload token and a grant. */
export function parsePairingCode(code) {
  let raw;
  try {
    const text = String(code).trim().replace(/-/g, '+').replace(/_/g, '/');
    raw = JSON.parse(globalThis.atob(text + '==='.slice((text.length + 3) % 4)));
  } catch { throw new Error('This is not a Modulo pairing code.'); }
  const base = safeModuloBase(raw?.base);
  if (raw?.v !== 1 || !base) throw new Error('The pairing code has an unsupported address or version.');
  for (const key of ['workload', 'grant']) if (typeof raw[key] !== 'string' || raw[key].length < 20 || raw[key].length > 256) throw new Error('The pairing code is incomplete.');
  return { base, workload: raw.workload, grant: raw.grant, grantExpiresAt: typeof raw.grantExpiresAt === 'string' ? raw.grantExpiresAt : '', workspace: 'personal' };
}

/** Renew a little before the grant expires; expired grants can still be renewed for a while. */
export const grantNeedsRenewal = (expiresAt, now = Date.now()) => !expiresAt || Date.parse(expiresAt) - now < 5 * 60_000;

function newId(prefix) {
  const random = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

/** Build the plugin-state records for an action on one or more captured tabs. */
export function buildRecords({ actionId, questionId = 'research', tabs = [], note = '', fromVisitId = '', now = new Date() }) {
  const action = actionById(actionId);
  if (!action) throw new Error('Choose a supported action.');
  const items = tabs.map((tab) => ({ title: bounded(tab?.title, MAX_TITLE), url: safeCaptureUrl(tab?.url), selection: bounded(tab?.selection, MAX_TEXT), incognito: tab?.incognito === true }))
    .filter((item) => item.url);
  if (!items.length) throw new Error('No capturable HTTP(S) page was selected.');
  if (items.some((item) => item.incognito)) throw new Error('Private browsing tabs are never captured.');
  const at = now.toISOString();
  const question = RESEARCH_QUESTIONS.find((item) => item.id === questionId)?.question ?? '';
  const userNote = bounded(note, MAX_TEXT);
  return items.map((item) => {
    const title = item.title || new URL(item.url).hostname;
    if (action.kind === 'capture') {
      const id = newId('capture');
      const value = { id, intent: action.intent, title, url: item.url, createdAt: at };
      if (item.selection) value.selection = item.selection;
      if (userNote) value.note = userNote;
      return { key: id, schemaId: CAPTURE_SCHEMA, value };
    }
    const id = newId('handoff');
    const value = { id, from: action.from, to: action.to, kind: item.selection ? 'story' : 'page', title, url: item.url,
      origin: action.trail ? 'extension:trail' : 'extension', createdAt: at, updatedAt: at, status: 'waiting' };
    if (item.selection) value.selection = item.selection;
    // Trail pages remember which page they branch from (an Exploration visit ID).
    if (action.trail && VISIT_ID.test(fromVisitId)) value.ref = fromVisitId;
    const combined = [action.to === 'Deep Research' ? question : '', userNote].filter(Boolean).join('\n\n').slice(0, MAX_TEXT);
    if (combined) value.note = combined;
    return { key: id, schemaId: HANDOFF_SCHEMA, value };
  });
}

/** Badge text and title from the knowledge-flow records the extension can read. */
export function badgeFor(records, now = Date.now()) {
  const handoffs = records.filter((record) => record.schemaId === HANDOFF_SCHEMA && record.value?.status === 'waiting');
  const flagged = handoffs.filter((record) => record.value.to === 'Exploration').length;
  const status = records.find((record) => record.key === STATUS_KEY)?.value;
  const endsAt = status?.explorationEndsAt ? Date.parse(status.explorationEndsAt) : 0;
  if (status?.explorationActive && endsAt > now) {
    const minutes = Math.ceil((endsAt - now) / 60_000);
    return { text: `${minutes}m`, title: `Exploring · ${minutes} min left · ${flagged} flagged`, exploring: true };
  }
  return { text: flagged ? String(Math.min(flagged, 99)) : '', title: flagged ? `${flagged} flagged for Exploration` : 'Modulo capture', exploring: false };
}

// ── Offline queue ──────────────────────────────────────────────────────────

export function normalizeQueue(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && typeof item.record?.key === 'string' && typeof item.record?.schemaId === 'string')
    .slice(0, MAX_QUEUE_ITEMS)
    .map((item) => ({ record: item.record, attempts: Number.isInteger(item.attempts) && item.attempts >= 0 ? item.attempts : 0,
      lastError: bounded(item.lastError, 500), nextAttemptAt: Number.isFinite(item.nextAttemptAt) ? item.nextAttemptAt : 0 }));
}

export function enqueue(queue, record, now = Date.now()) {
  const current = normalizeQueue(queue);
  if (current.some((item) => item.record.key === record.key)) return current;
  if (current.length >= MAX_QUEUE_ITEMS) throw new Error('The offline queue is full (50). Reconnect to Modulo first.');
  return [{ record, attempts: 0, lastError: '', nextAttemptAt: now }, ...current];
}

export function markFailure(queue, key, error, now = Date.now()) {
  return normalizeQueue(queue).map((item) => {
    if (item.record.key !== key) return item;
    const attempts = item.attempts + 1;
    return { ...item, attempts, lastError: bounded(String(error), 500) || 'Delivery failed.', nextAttemptAt: now + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** Math.min(attempts - 1, 6))) };
  });
}

export const removeFromQueue = (queue, key) => normalizeQueue(queue).filter((item) => item.record.key !== key);
export const dueQueue = (queue, now = Date.now()) => normalizeQueue(queue).filter((item) => item.nextAttemptAt <= now);
export const queueLimits = Object.freeze({ MAX_QUEUE_ITEMS, MAX_TITLE, MAX_URL, MAX_TEXT });
