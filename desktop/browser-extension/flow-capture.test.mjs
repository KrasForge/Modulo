import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIONS, CAPTURE_SCHEMA, HANDOFF_SCHEMA, STATUS_KEY, badgeFor, buildRecords, dueQueue, enqueue, grantNeedsRenewal,
  markFailure, originPattern, parsePairingCode, queueLimits, removeFromQueue, safeCaptureUrl, safeModuloBase,
} from './flow-capture.mjs';

const tab = (overrides = {}) => ({ title: 'Heat islands', url: 'https://example.test/a?x=1', selection: 'Cities are warmer.', ...overrides });
const code = (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url');

test('only safe page URLs and Modulo addresses are accepted', () => {
  assert.equal(safeCaptureUrl('file:///etc/passwd'), '');
  assert.equal(safeCaptureUrl('https://user:pw@example.test/'), '');
  assert.equal(safeModuloBase('https://modulo.example.test/app'), 'https://modulo.example.test');
  assert.equal(safeModuloBase('http://modulo.localhost:8080'), 'http://modulo.localhost:8080');
  assert.equal(safeModuloBase('http://modulo.zt:8081'), 'http://modulo.zt:8081');
  assert.equal(safeModuloBase('http://modulo.example.test'), '');
  assert.equal(originPattern('http://modulo.localhost:8080'), 'http://modulo.localhost/*');
  assert.equal(originPattern('https://modulo.example.test'), 'https://modulo.example.test/*');
});

test('pairing codes carry address, workload and grant', () => {
  const pairing = parsePairingCode(code({ v: 1, base: 'http://modulo.localhost:8080', workload: 'w'.repeat(43), grant: 'g'.repeat(43), grantExpiresAt: '2026-11-22T12:00:00Z' }));
  assert.deepEqual(pairing, { base: 'http://modulo.localhost:8080', workload: 'w'.repeat(43), grant: 'g'.repeat(43), grantExpiresAt: '2026-11-22T12:00:00Z', workspace: 'personal' });
  assert.throws(() => parsePairingCode('nonsense'));
  assert.throws(() => parsePairingCode(code({ v: 1, base: 'http://evil.test', workload: 'w'.repeat(43), grant: 'g'.repeat(43) })));
  assert.throws(() => parsePairingCode(code({ v: 1, base: 'https://modulo.test', workload: 'short', grant: 'g'.repeat(43) })));
});

test('grants are renewed shortly before they expire', () => {
  const now = Date.parse('2026-11-22T12:00:00Z');
  assert.equal(grantNeedsRenewal('2026-11-22T12:30:00Z', now), false);
  assert.equal(grantNeedsRenewal('2026-11-22T12:03:00Z', now), true);
  assert.equal(grantNeedsRenewal('', now), true);
});

test('handoff actions follow the Awareness arrows and never send page text', () => {
  const now = new Date('2026-11-22T12:00:00Z');
  for (const action of ACTIONS.filter((item) => item.kind === 'handoff')) {
    const [record] = buildRecords({ actionId: action.id, tabs: [tab({ content: 'FULL PAGE TEXT' })], now });
    assert.equal(record.schemaId, HANDOFF_SCHEMA);
    assert.equal(record.key, record.value.id);
    assert.deepEqual([record.value.from, record.value.to, record.value.status], ['Awareness', action.to, 'waiting']);
    assert.equal(record.value.selection, 'Cities are warmer.');
    assert.ok(!JSON.stringify(record).includes('FULL PAGE TEXT'));
  }
  const [trail] = buildRecords({ actionId: 'add-to-trail', tabs: [tab()], now });
  assert.equal(trail.value.origin, 'extension:trail');
  const [research] = buildRecords({ actionId: 'research-this', questionId: 'verify-claim', note: 'Is this replicated?', tabs: [tab({ selection: '' })], now });
  assert.match(research.value.note, /^Verify the selected claim[\s\S]*Is this replicated\?$/);
  assert.equal(research.value.kind, 'page');
});

test('read later and save source become captures for Modulo to file', () => {
  const [later] = buildRecords({ actionId: 'read-later', tabs: [tab()] });
  assert.equal(later.schemaId, CAPTURE_SCHEMA);
  assert.deepEqual([later.value.intent, later.value.url], ['read-later', 'https://example.test/a?x=1']);
  const [source] = buildRecords({ actionId: 'save-source', tabs: [tab({ selection: '' })] });
  assert.equal(source.value.intent, 'save-source');
  assert.equal(source.value.selection, undefined);
  assert.throws(() => buildRecords({ actionId: 'read-later', tabs: [tab({ incognito: true })] }));
  assert.throws(() => buildRecords({ actionId: 'read-later', tabs: [tab({ url: 'about:blank' })] }));
  assert.throws(() => buildRecords({ actionId: 'unknown', tabs: [tab()] }));
});

test('the badge shows flagged items or the running session', () => {
  const now = Date.parse('2026-11-22T12:00:00Z');
  const waiting = { key: 'h1', schemaId: HANDOFF_SCHEMA, value: { status: 'waiting', to: 'Exploration' } };
  assert.deepEqual(badgeFor([waiting, { ...waiting, key: 'h2', value: { status: 'done', to: 'Exploration' } }], now).text, '1');
  const status = { key: STATUS_KEY, schemaId: 'knowledge-flow-status', value: { explorationActive: true, explorationEndsAt: '2026-11-22T12:42:00Z' } };
  assert.deepEqual(badgeFor([waiting, status], now), { text: '42m', title: 'Exploring · 42 min left · 1 flagged', exploring: true });
  assert.equal(badgeFor([], now).text, '');
});

test('the offline queue is bounded, deduplicated and backs off', () => {
  const [record] = buildRecords({ actionId: 'read-later', tabs: [tab()] });
  let queue = enqueue([], record, 0);
  assert.equal(enqueue(queue, record, 0).length, 1);
  queue = markFailure(queue, record.key, 'offline', 0);
  assert.equal(dueQueue(queue, 1000).length, 0);
  assert.equal(dueQueue(queue, 20_000).length, 1);
  assert.equal(removeFromQueue(queue, record.key).length, 0);
  let full = [];
  for (let index = 0; index < queueLimits.MAX_QUEUE_ITEMS; index += 1) full = enqueue(full, { ...record, key: `k${index}` }, 0);
  assert.throws(() => enqueue(full, { ...record, key: 'one-more' }, 0));
});

test('trail pages carry the visit they branch from, and the popup sees the running trail', async () => {
  const { TRAIL_KEY, trailFrom } = await import('./flow-capture.mjs');
  const visit = `visit:${'a'.repeat(32)}`;
  const [record] = buildRecords({ actionId: 'add-to-trail', fromVisitId: visit, tabs: [tab()] });
  assert.equal(record.value.ref, visit);
  assert.equal(buildRecords({ actionId: 'flag-exploration', fromVisitId: visit, tabs: [tab()] })[0].value.ref, undefined);
  assert.equal(buildRecords({ actionId: 'add-to-trail', fromVisitId: 'nope', tabs: [tab()] })[0].value.ref, undefined);
  const now = Date.parse('2026-11-22T12:00:00Z');
  const status = { key: STATUS_KEY, value: { explorationActive: true, explorationEndsAt: '2026-11-22T13:00:00Z' } };
  const trail = { key: TRAIL_KEY, value: { sessionTitle: 'Heat', visits: [{ visitId: visit, title: 'Root' }, { visitId: `visit:${'b'.repeat(32)}`, title: 'Child' }] } };
  assert.deepEqual(trailFrom([status, trail], now).visits.map((item) => item.title), ['Child', 'Root']);
  assert.equal(trailFrom([trail], now), null);
});
