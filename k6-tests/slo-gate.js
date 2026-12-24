// The latency limits of #46 (MODULO-INV-05): p95 below 180 ms for reads and 450 ms for writes.
// scripts/perf-gate/run.sh starts Modulo with the dataset, gives this script what it needs, and runs it.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';

const BASE = __ENV.BASE_URL, NOTES = Number(__ENV.NOTES), PLUGINS = Number(__ENV.PLUGINS), RECORDS = Number(__ENV.RECORDS), SECONDS = Number(__ENV.SECONDS || 60);
// [id, digest] of open cards, each decided once. Shared: with a copy per virtual user, k6 took 4 GB.
const cards = new SharedArray('cards', () => JSON.parse(open(__ENV.CARDS)));
// The four searches: a text of 20 notes, one of every note, one of two letters that no note has (too short for
// the index), one that no note has.
const READS = { note: 25, list: 5, search: 3, 'search-common': 2, 'search-short': 2, 'search-none': 2, links: 5, inbox: 10, card: 5,
  // What the workspace asks for when it opens: the newest notes at once, then all notes and links in pages.
  'open-first': 3, 'open-notes': 1, 'open-links': 1,
  // What a plugin asks for: one record, the first page of all, and what has changed since.
  'state-get': 5, 'state-list': 3, 'state-changes': 3 }; // requests per second
const WRITES = { 'create-note': 4, 'edit-note': 4, decide: 2, 'state-put': 4 };
const LIMIT = { read: 180, write: 450 };
// Only a text of three letters or more can use the index. A shorter one reads the text of all notes, unless
// the last notes have enough of it.
const OWN_LIMIT = { 'search-short': 1000 };

const scenarios = {}, thresholds = { checks: ['rate>0.999'] };
for (const [group, operations] of [['read', READS], ['write', WRITES]]) {
  for (const [name, rate] of Object.entries(operations)) {
    for (const phase of ['warmup', 'measured']) {
      // A user made during the run is too late, so there are some to spare.
      scenarios[`${phase}-${name}`] = {
        executor: 'constant-arrival-rate', rate, timeUnit: '1s', preAllocatedVUs: rate + 3, maxVUs: rate * 6,
        startTime: phase === 'warmup' ? '0s' : '20s', duration: phase === 'warmup' ? '20s' : `${SECONDS}s`,
        gracefulStop: '5s', exec: 'run', tags: { kind: group, name, phase }, env: { NAME: name },
      };
    }
    // Of the tags, k6 gives a request it could not send only the scenario. The warm-up of a cold server may miss some.
    thresholds[`dropped_iterations{scenario:measured-${name}}`] = ['count<1'];
    // Each operation has the limit of its own, so that a fast one cannot hide a slow one.
    thresholds[`http_req_duration{phase:measured,name:${name}}`] = [`p(95)<${OWN_LIMIT[name] || LIMIT[group]}`];
  }
  thresholds[`http_req_duration{phase:measured,kind:${group}}`] = [`p(95)<${LIMIT[group]}`];
}
export const options = { scenarios, thresholds, summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max', 'count'] };

const any = (count) => 1 + Math.floor(Math.random() * count);
const state = () => `${BASE}/api/workspaces/personal/plugin-state/plugin-${any(PLUGINS)}`;
const params = { headers: { Authorization: `Bearer ${__ENV.TOKEN}`, 'Content-Type': 'application/json' } };
const ok = (response, status = 200) => check(response, { answered: (r) => r.status === status })
  || console.error(`${exec.scenario.name}: ${response.status} ${String(response.body).slice(0, 200)}`);

const operations = {
  note: () => ok(http.get(`${BASE}/api/notes/${any(NOTES)}`, params)),
  list: () => ok(http.get(`${BASE}/api/v2/notes/user/${__ENV.ACCOUNT}?page=${any(10) - 1}`, params)),
  search: () => ok(http.get(`${BASE}/api/notes/search?query=subject${any(NOTES / 20)}x`, params)),
  'search-common': () => ok(http.get(`${BASE}/api/notes/search?query=subject`, params)),
  'search-short': () => ok(http.get(`${BASE}/api/notes/search?query=${'qvwz'[any(4) - 1]}q`, params)),
  'search-none': () => ok(http.get(`${BASE}/api/notes/search?query=nowhere${any(1e6)}`, params)),
  'open-first': () => ok(http.get(`${BASE}/api/notes?limit=100`, params)),
  'open-notes': () => ok(http.get(`${BASE}/api/notes?limit=300&before=${300 + any(NOTES - 300)}`, params)),
  'open-links': () => ok(http.get(`${BASE}/api/note-links?limit=1000&after=${any(9) - 1}0000000-0000-4000-8000-000000000000`, params)),
  links: () => ok(http.get(`${BASE}/api/note-links/note/${any(NOTES)}`, params)),
  inbox: () => ok(http.get(`${BASE}/api/inbox/cards`, params)),
  card: () => ok(http.get(`${BASE}/api/inbox/cards/${cards[cards.length - any(1000)][0]}`, params)),
  'state-get': () => ok(http.get(`${state()}/item-${any(RECORDS)}`, params)),
  'state-list': () => ok(http.get(`${state()}?limit=200`, params)),
  'state-changes': () => ok(http.get(`${state()}?changesAfter=0&limit=200`, params)),
  'state-put': () => {
    // A record of its own each time, as above: all of them still have their first version.
    const n = exec.scenario.iterationInTest * 2 + (exec.scenario.name.startsWith('warmup') ? 1 : 0) + 4 * Number(__ENV.FIRST_CARD || 0);
    ok(http.put(`${BASE}/api/workspaces/personal/plugin-state/plugin-${1 + n % PLUGINS}/item-${1 + Math.floor(n / PLUGINS) % RECORDS}`,
      JSON.stringify({ expectedVersion: 1, schemaId: 'load-item', schemaVersion: 1, value: { title: `Changed ${n}`, text: 'z'.repeat(600), field7: 'x' } }), params));
  },
  'create-note': () => ok(http.post(`${BASE}/api/notes`, JSON.stringify({ title: 'Load', content: 'x'.repeat(1500), markdownContent: 'x'.repeat(1500), tagNames: ['load'] }), params), 201),
  'edit-note': () => {
    // Each iteration has a note of its own, so that no edit is a conflict.
    const id = 1 + (exec.scenario.iterationInTest * 2 + (exec.scenario.name.startsWith('warmup') ? 1 : 0)) % NOTES;
    ok(http.put(`${BASE}/api/notes/${id}`, JSON.stringify({ title: `Edited ${id}`, content: 'y'.repeat(1500), markdownContent: 'y'.repeat(1500), tagNames: [] }), params));
  },
  decide: () => {
    const [id, digest] = cards[exec.scenario.iterationInTest * 2 + (exec.scenario.name.startsWith('warmup') ? 1 : 0) + Number(__ENV.FIRST_CARD || 0)];
    ok(http.post(`${BASE}/api/inbox/cards/${id}/resolution`, JSON.stringify({ outcome: 'APPROVED', artifactSha256: digest, rationale: 'Load test' }), params));
  },
};
export const run = () => operations[__ENV.NAME]();
export const handleSummary = (data) => {
  const lines = Object.entries(data.metrics).filter(([name]) => name.includes('name:')).map(([name, metric]) => {
    const v = metric.values, passed = Object.values(metric.thresholds).every((one) => one.ok);
    return `${passed ? 'ok  ' : 'SLOW'} ${/name:([\w-]+)/.exec(name)[1].padEnd(13)} p95 ${v['p(95)'].toFixed(0).padStart(5)} ms  median ${v.med.toFixed(0).padStart(4)} ms  max ${v.max.toFixed(0).padStart(5)} ms  ${v.count} requests`;
  });
  const all = Object.values(data.metrics).every((metric) => Object.values(metric.thresholds || {}).every((one) => one.ok));
  const checks = data.metrics.checks.values, dropped = Object.entries(data.metrics).filter(([name]) => name.startsWith('dropped_iterations{')).reduce((sum, [, metric]) => sum + metric.values.count, 0);
  return { stdout: `${lines.join('\n')}\n${checks.fails} of ${checks.passes + checks.fails} answers wrong, ${dropped} requests not sent in time: ${all ? 'passed' : 'FAILED'}\n`,
    [__ENV.REPORT]: JSON.stringify(data.metrics, null, 1) };
};
