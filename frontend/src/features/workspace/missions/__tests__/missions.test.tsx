import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CapsuleNotice } from '../../contexts/CapsuleNotice';
import { ParkFirst } from '../../contexts/ParkFirst';
import { NO_CONTEXTS, start, type FocusContexts, type Place } from '../../contexts/focusContexts';
import { useFocusContexts, type ContextActions } from '../../contexts/useFocusContexts';
import { matchingSlash } from '../../shell/omnibar';
import { slashCommands } from '../../shell/slashCommands';
import { MissionsView } from '../MissionsView';
import { readInput, readMissionText, type Mission } from '../missionsApi';

const store = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../../useWorkspaceStore', () => ({
  useServerWorkspaceStore: () => {
    const [value, setValue] = useState(store.value);
    return [value, (next: unknown) => { setValue((current: unknown) => (store.value = typeof next === 'function' ? next(current) : next)); return true; }, true];
  },
}));
const server = vi.hoisted(() => ({ calls: [] as { path: string; body: Record<string, unknown>; key: string | null }[], answers: {} as Record<string, () => [number, unknown]> }));
vi.mock('../../../../services/authenticatedRequest', () => ({
  authenticatedRequest: async (path: string, init: RequestInit = {}) => {
    const id = `${init.method ?? 'GET'} ${path}`;
    server.calls.push({ path: id, body: init.body ? JSON.parse(init.body as string) : {}, key: new Headers(init.headers).get('Idempotency-Key') });
    const [status, body] = server.answers[id]?.() ?? [404, {}];
    return new Response(JSON.stringify(body), { status });
  },
}));

const research: Mission = { name: 'epistemic-researcher', version: '1', description: 'Answers questions.', command: '/research',
  inputs: [{ name: 'question', type: 'string', description: 'What you want to know', required: true, max_length: 65536 }],
  depths: { recon: { input_tokens: 1, output_tokens: 40000, wall_seconds: 600, subagents: 0 }, deep: { input_tokens: 1, output_tokens: 240000, wall_seconds: 1800, subagents: 4 } } };
const place = (path: string): Place => ({ path, label: path, noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] });
const record = { schema: 'techne.worktree-v1', repository: 'lamp', branch: 'main', commit: 'c'.repeat(40), changes: [{ path: 'a.py', mode: '100644', sha256: 'a' }], changes_sha256: 'd'.repeat(64), next_verification: 'pytest -q' };
let contexts: ContextActions;
const notes: [string, string?][] = [];

function Shell({ query }: { query: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState(`/app/missions?${query}`);
  contexts = useFocusContexts({ root, where: place(path), open: (to) => setPath(to.path), openOverview: () => undefined, notify: (title, description) => notes.push([title, description]) });
  return <><output aria-label="path">{path}</output><div ref={root}>
    {contexts.waiting && <ParkFirst what={contexts.waiting.what} state={contexts.state} onPark={(slot) => contexts.parkContext(slot)} onCancel={contexts.waiting.cancel} />}
    {contexts.resumed && <CapsuleNotice resumed={contexts.resumed} onRetry={contexts.compareAgain} onClose={contexts.closeResumed} />}
    {path.startsWith('/app/missions') && <MissionsView contexts={contexts} navigate={(to) => setPath(`/app/${to}`)} query={new URLSearchParams(path.split('?')[1])} />}
  </div></>;
}
const path = () => screen.getByLabelText('path').textContent;
const started = () => server.calls.filter((call) => call.path === 'POST /api/missions');

beforeEach(() => {
  store.value = start({ ...NO_CONTEXTS, limit: 1 }, 'Lamp', place('/app/notes'), 't1');
  server.calls = [];
  server.answers = { 'GET /api/missions': () => [200, { configured: true, missions: [research] }], 'POST /api/missions': () => [200, { process_id: 'p-1' }] };
  notes.length = 0;
});

it('a deep mission above the limit asks to park first and then starts in a context of its own', async () => {
  render(<Shell query="mission=epistemic-researcher&ask=Why+blue&depth=deep" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start mission' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('1 of 1 are in progress');
  expect(started()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /Park Lamp/ }));
  await waitFor(() => expect(path()).toBe('/app/praxis-tasks?task=p-1'));
  expect(started()).toHaveLength(1);
  expect(started()[0].body).toEqual({ mission: 'epistemic-researcher', depth: 'deep', inputs: { question: 'Why blue' } });
  const state = store.value as FocusContexts;
  expect(state.contexts.map((one) => [one.name, Boolean(one.parked)])).toEqual([['Lamp', true], ['/research Why blue', false]]);
  expect(state.active).toBe(2);
});

it('nothing starts when nobody parks, and recon needs no room', async () => {
  render(<Shell query="mission=epistemic-researcher&ask=Why&depth=deep" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start mission' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Begin nothing' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(started()).toHaveLength(0);
  fireEvent.click(screen.getByRole('radio', { name: /recon/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Start mission' }));
  await waitFor(() => expect(path()).toBe('/app/praxis-tasks?task=p-1'));
  expect((store.value as FocusContexts).contexts).toHaveLength(1);
});

it('a retry after a lost answer keeps its key, a changed question gets another', async () => {
  server.answers['POST /api/missions'] = () => [503, { code: 'praxis_unavailable' }];
  render(<Shell query="mission=epistemic-researcher&ask=Why" />);
  const send = async (n: number) => { fireEvent.click(await screen.findByRole('button', { name: 'Start mission' })); await waitFor(() => expect(started()).toHaveLength(n)); await screen.findByText(/cannot be reached/); };
  await send(1);
  await send(2);
  fireEvent.change(screen.getByLabelText('What you want to know'), { target: { value: 'How' } });
  await send(3);
  const keys = started().map((call) => call.key);
  expect(keys[0]).toBe(keys[1]);
  expect(keys[2]).not.toBe(keys[1]);
});

it('a capsule is recorded when parked and compared when resumed; a changed working copy is shown', async () => {
  const state = store.value as FocusContexts;
  store.value = { ...state, contexts: state.contexts.map((one) => ({ ...one, repository: 'lamp' })) };
  server.answers['POST /api/capsules/state'] = () => [200, record];
  server.answers['POST /api/capsules/comparison'] = () => [200, { same: true, differences: [], now: record, next_verification: 'pytest -q' }];
  render(<Shell query="" />);
  const palette = () => slashCommands({ contexts, lens: 'standard', navigate: () => undefined, notify: () => undefined }, []);
  matchingSlash('/park pytest -q', palette())[0].command.run('pytest -q');
  await waitFor(() => expect((store.value as FocusContexts).contexts[0].worktree).toEqual(record));
  expect(server.calls.find((call) => call.path.includes('state'))!.body).toEqual({ repository: 'lamp', nextVerification: 'pytest -q' });

  matchingSlash('/resume', palette())[0].command.run('');
  const calm = await screen.findByText('lamp is as it was parked');
  expect(calm.closest('section')).toHaveTextContent(record.changes_sha256);
  expect(calm.closest('section')).toHaveTextContent('Next check: pytest -q');
  expect(server.calls.at(-1)!.body).toEqual(record);
  expect(path()).toBe('/app/missions?'); // it was parked there

  server.answers['POST /api/capsules/comparison'] = () => [200, { same: false, now: { ...record, changes_sha256: 'e'.repeat(64) }, next_verification: '',
    differences: [{ kind: 'commit', parked: 'c'.repeat(40), now: 'f'.repeat(40) }, { kind: 'file', path: 'a.py', change: 'changed' }] }];
  contexts.parkContext(1);
  await waitFor(() => expect((store.value as FocusContexts).contexts[0].worktree).toEqual(record));
  contexts.resume(1);
  const alert = await screen.findByRole('alert', { name: 'Working copy' });
  expect(alert).toHaveTextContent('has changed since it was parked');
  expect(alert).toHaveTextContent('Commit cccccccccc is now ffffffffff');
  expect(alert).toHaveTextContent('a.py: changed again');
  expect(alert).toHaveTextContent('e'.repeat(64));
});

it('a working copy that cannot be read is said, both ways', async () => {
  const state = store.value as FocusContexts;
  store.value = { ...state, contexts: state.contexts.map((one) => ({ ...one, repository: 'lamp' })) };
  server.answers['POST /api/capsules/state'] = () => [422, { error: 'repository_not_configured' }];
  render(<Shell query="" />);
  contexts.parkContext(1);
  await waitFor(() => expect(notes.at(-1)).toEqual(['The working copy of Lamp was not recorded', 'Techne does not know a working copy of that name.']));
  server.answers['POST /api/capsules/state'] = () => [200, record];
  contexts.resume(1);
  await waitFor(() => expect((store.value as FocusContexts).contexts[0].parked).toBeUndefined());
  contexts.parkContext(1);
  await waitFor(() => expect((store.value as FocusContexts).contexts[0].worktree).toEqual(record));
  contexts.resume(1);
  expect(await screen.findByRole('alert', { name: 'Working copy' })).toHaveTextContent('could not be compared');
  expect(screen.getByRole('button', { name: 'Compare again' })).toBeEnabled();
});

it('reads the depth and the inputs', () => {
  expect(readMissionText('why --depth deep blue')).toEqual({ ask: 'why blue', depth: 'deep' });
  expect(readMissionText('why --depth endless')).toEqual({ ask: 'why --depth endless', depth: null });
  const input = { name: 'n', description: 'N', required: true };
  expect(readInput({ ...input, type: 'integer', choices: [1, 2] }, '2')).toBe(2);
  expect(() => readInput({ ...input, type: 'integer' }, '1.5')).toThrow('whole number');
  expect(matchingSlash('/pa', [{ verb: '/park', hint: '', run: () => undefined }])).toHaveLength(1);
  expect(matchingSlash('/parking lot', [{ verb: '/park', hint: '', run: () => undefined }])).toHaveLength(0);
});

it('parks an active mission run with harness_paused, frees the Sophrosyne WIP slot, enforces WIP ceiling on resume, and resumes the run', async () => {
  const withRun = start({ ...NO_CONTEXTS, limit: 1 }, 'Audit Vault', place('/app/praxis-tasks?task=run-99'), 't1', { runId: 'run-99', repository: 'lamp' })!;
  store.value = withRun;
  server.answers['POST /api/missions/run-99/pause'] = () => [200, { process_id: 'run-99', attempt_id: 'att-1', state: 'suspended', status: 'harness_paused', paused: true }];
  server.answers['POST /api/missions/run-99/resume'] = () => [200, { process_id: 'run-99', attempt_id: 'att-1', state: 'running', status: 'resumed', resumed: true }];
  server.answers['POST /api/capsules/state'] = () => [200, record];
  server.answers['POST /api/capsules/comparison'] = () => [200, { same: true, differences: [], now: record, next_verification: 'cargo test' }];

  render(<Shell query="" />);
  const palette = () => slashCommands({ contexts, lens: 'standard', navigate: () => undefined, notify: (title, description) => notes.push([title, description]) }, []);

  // 1. /park pauses the active Techne run, snapshots gitDiffHash + nextVerificationCommand, and frees the WIP slot.
  matchingSlash('/park cargo test', palette())[0].command.run('cargo test');
  await waitFor(() => expect(server.calls.some((call) => call.path === 'POST /api/missions/run-99/pause')).toBe(true));
  await waitFor(() => expect((store.value as FocusContexts).contexts[0].gitDiffHash).toBe(record.changes_sha256));
  const parkedState = store.value as FocusContexts;
  expect(parkedState.active).toBeNull();
  expect(parkedState.contexts[0]).toMatchObject({
    runId: 'run-99',
    gitDiffHash: record.changes_sha256,
    nextVerificationCommand: 'cargo test',
    nextVerification: 'cargo test',
  });
  expect(parkedState.contexts[0].parked).toBeTruthy();

  // 2. Starting another context occupies the single Sophrosyne WIP slot; /resume 1 must refuse and prompt to /park.
  contexts.begin('Other Work', '/app/notes');
  await waitFor(() => expect((store.value as FocusContexts).active).toBe(2));
  matchingSlash('/resume 1', palette())[0].command.run('1');
  expect(notes.at(-1)?.[0]).toBe('No room to resume it');
  expect(notes.at(-1)?.[1]).toContain('/park');
  expect(server.calls.filter((call) => call.path === 'POST /api/missions/run-99/resume')).toHaveLength(0);
  expect((store.value as FocusContexts).contexts.find((one) => one.slot === 1)?.parked).toBeTruthy();

  // 3. Parking slot 2 frees the WIP slot; /resume 1 now succeeds and resumes the paused mission run.
  matchingSlash('/park', palette())[0].command.run('');
  await waitFor(() => expect((store.value as FocusContexts).active).toBeNull());
  matchingSlash('/resume 1', palette())[0].command.run('1');
  await waitFor(() => expect(server.calls.some((call) => call.path === 'POST /api/missions/run-99/resume')).toBe(true));
  expect((store.value as FocusContexts).active).toBe(1);
  expect((store.value as FocusContexts).contexts.find((one) => one.slot === 1)?.parked).toBeUndefined();
});

it('degrades gracefully on /park when Praxis pause endpoint is offline and still frees the WIP slot', async () => {
  store.value = start({ ...NO_CONTEXTS, limit: 1 }, 'Offline Run', place('/app/praxis-tasks?task=run-offline'), 't1', { runId: 'run-offline' })!;
  server.answers['POST /api/missions/run-offline/pause'] = () => [503, { code: 'praxis_unavailable' }];

  render(<Shell query="" />);
  contexts.parkContext(1, 'pytest -q');
  await waitFor(() => expect(server.calls.some((call) => call.path === 'POST /api/missions/run-offline/pause')).toBe(true));
  const state = store.value as FocusContexts;
  expect(state.active).toBeNull();
  expect(state.contexts[0].parked).toBeTruthy();
  expect(state.contexts[0].nextVerificationCommand).toBe('pytest -q');
  // The freed WIP slot can immediately accept a new context.
  contexts.begin('Follow-up', '/app/notes');
  await waitFor(() => expect((store.value as FocusContexts).active).toBe(2));
});
