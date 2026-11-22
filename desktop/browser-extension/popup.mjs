import { ACTIONS, RESEARCH_QUESTIONS, originPattern, parsePairingCode } from './flow-capture.mjs';

const api = globalThis.browser || globalThis.chrome;
const byId = (id) => document.getElementById(id);
let state;

function setStatus(message, error = false) { byId('status').textContent = message; byId('status').classList.toggle('error', error); }
async function send(message) {
  const response = await api.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || 'The request failed.');
  return response;
}

function render(next) {
  state = next;
  byId('pair').classList.toggle('hidden', state.connected);
  byId('capture').classList.toggle('hidden', !state.connected);
  byId('badge').textContent = !state.connected ? 'Not connected' : state.badge?.title || 'Connected';
  byId('connection').textContent = state.connected ? `Connected to ${state.base}.` : '';
  byId('tabs').replaceChildren(...state.tabs.map((tab) => {
    const label = document.createElement('label'); label.className = 'tab-option';
    const input = document.createElement('input'); input.type = 'checkbox'; input.name = 'tab'; input.value = String(tab.id); input.checked = tab.active;
    const copy = document.createElement('span');
    const title = document.createElement('strong'); title.textContent = tab.title || tab.url;
    const url = document.createElement('small'); url.textContent = tab.url;
    copy.append(title, url); label.append(input, copy); return label;
  }));
  byId('queue').replaceChildren(...state.queue.map((item) => {
    const row = document.createElement('div'); row.className = 'queue-item';
    const title = document.createElement('strong'); title.textContent = item.title || item.key;
    const detail = document.createElement('small'); detail.textContent = item.lastError || 'Waiting to retry';
    row.append(title, detail); return row;
  }));
  if (!state.queue.length) byId('queue').textContent = 'Nothing waiting offline.';
  // While an Exploration runs, choose which trail page new pages branch from (remembered, also for the context menu).
  const trail = state.trail;
  byId('trail').classList.toggle('hidden', !trail);
  if (trail) {
    byId('trail-title').textContent = `Exploring: ${trail.title || 'free browsing'}`;
    const options = [new Option('A new starting point', ''), ...trail.visits.map((visit) => new Option(visit.title.slice(0, 80), visit.visitId))];
    byId('branch').replaceChildren(...options);
    byId('branch').value = trail.visits.some((visit) => visit.visitId === state.branch) ? state.branch : '';
  }
}

function renderActions() {
  byId('actions').replaceChildren(...ACTIONS.map((action) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = action.id === 'flag-exploration' ? 'primary' : '';
    button.textContent = action.label; button.title = action.help;
    button.addEventListener('mouseenter', () => byId('question-row').classList.toggle('hidden', action.id !== 'research-this'));
    button.addEventListener('focus', () => byId('question-row').classList.toggle('hidden', action.id !== 'research-this'));
    button.addEventListener('click', () => void capture(action));
    return button;
  }));
  byId('question').replaceChildren(...RESEARCH_QUESTIONS.map((question) => new Option(question.label, question.id)));
}

async function capture(action) {
  setStatus(`${action.label}…`);
  try {
    const tabIds = [...document.querySelectorAll('input[name="tab"]:checked')].map((input) => Number(input.value));
    const result = await send({ type: 'capture', actionId: action.id, questionId: byId('question').value, note: byId('note').value, tabIds });
    setStatus(result.queued ? `Saved offline; ${result.queued} will be sent when Modulo is reachable.` : `${action.label}: sent to Modulo.`);
    byId('note').value = '';
    render(await send({ type: 'state' }));
  } catch (error) { setStatus(error instanceof Error ? error.message : 'Capture failed.', true); }
}

byId('branch').addEventListener('change', () => { void send({ type: 'branch', visitId: byId('branch').value }).catch(() => undefined); });

byId('pair-button').addEventListener('click', () => {
  let pairing;
  try { pairing = parsePairingCode(byId('code').value); } catch (error) { setStatus(error.message, true); return; }
  // Firefox only shows the permission prompt when it is requested directly in the click handler (no await
  // before it). The prompt may close this popup; the background finishes pairing once access is granted.
  const allowed = api.permissions.request({ origins: [originPattern(pairing.base)] });
  setStatus(`Allow access to ${pairing.base} to connect…`);
  void (async () => {
    try {
      if (!(await allowed)) throw new Error(`Access to ${pairing.base} was not allowed.`);
      setStatus('Connecting…');
      const result = await send({ type: 'pair', code: byId('code').value });
      byId('code').value = ''; setStatus(`Connected to ${result.base}.`); render(await send({ type: 'state' }));
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not connect.', true); }
  })();
});
byId('unpair').addEventListener('click', async () => { await send({ type: 'unpair' }); setStatus('Disconnected. Revoke the connection in Modulo as well.'); render(await send({ type: 'state' })); });
byId('retry').addEventListener('click', async () => {
  try { const result = await send({ type: 'retry' }); setStatus(`${result.queued} item${result.queued === 1 ? '' : 's'} still waiting.`); render(await send({ type: 'state' })); }
  catch (error) { setStatus(error instanceof Error ? error.message : 'Retry failed.', true); }
});

renderActions();
send({ type: 'state' }).then(render).catch((error) => setStatus(error instanceof Error ? error.message : 'Could not load.', true));
