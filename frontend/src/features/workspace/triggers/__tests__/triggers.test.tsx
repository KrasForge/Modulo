import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ScheduledRunsView } from '../ScheduledRunsView';
import { fixedValue } from '../triggersApi';
import { TriggersView } from '../TriggersView';

const server = vi.hoisted(() => ({ calls: [] as [string, unknown][], answers: {} as Record<string, () => [number, unknown]> }));
vi.mock('../../../../services/authenticatedRequest', () => ({
  authenticatedRequest: async (path: string, init: RequestInit = {}) => {
    const id = `${init.method ?? 'GET'} ${path.replace('/api/praxis', '')}`;
    server.calls.push([id, init.body ? JSON.parse(init.body as string) : null]);
    const [status, body] = server.answers[id]?.() ?? [404, { code: 'none' }];
    return new Response(JSON.stringify(body), { status });
  },
}));
vi.mock('../../../../services/websocket', () => ({ webSocketService: { subscribePraxis: () => () => undefined } }));

const workflow = { name: 'sort-note', version: '1.0.0', digest: 'd'.repeat(64) };
const trigger = { id: 't1', name: 'captures', kind: 'event', enabled: true, next_due: null, workflow, event: { type: 'modulo.capture.created' } };
const navigate = vi.fn();
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
if (!HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = () => undefined;
}
const sent = (id: string) => server.calls.filter(([call]) => call === id).map(([, body]) => body);

beforeEach(() => {
  server.calls = [];
  navigate.mockReset();
  server.answers = {
    'GET /triggers': () => [200, { triggers: [trigger], open: [{ triggerId: 't1', state: 'waiting', runs: 2 }] }],
    'GET /events': () => [200, { events: [] }],
    'GET /workflows': () => [200, { workflows: [{ ...workflow, description: '', inputs: [{ name: 'kind', type: 'string', description: 'Kind', required: true }, { name: 'limit', type: 'integer', description: '', required: false }] }] }],
    'GET /triggers/t1': () => [200, { runs: [
      { event_id: 'capture:note:2', graph_id: 'g2', refused: null, at: '2026-12-02T10:00:00Z', state: 'waiting' },
      { event_id: 'capture:note:1', graph_id: null, refused: 'event_field_missing', at: '2026-12-01T10:00:00Z', state: null }] }],
    'POST /triggers/t1/enabled': () => { trigger.enabled = !trigger.enabled; return [200, trigger]; },
  };
  trigger.enabled = true;
});

it('shows what is under way, the history, and switches a trigger off', async () => {
  render(<TriggersView navigate={navigate} />);
  expect(await screen.findByText('2 · Waits for you')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^captures/ }));
  const runs = await screen.findByRole('list', { name: 'Runs of captures' });
  expect(within(runs).getByText(/Not started: The event has no such field/)).toBeInTheDocument();
  fireEvent.click(within(runs).getByRole('button', { name: 'Decide' }));
  expect(navigate).toHaveBeenCalledWith('approvals');
  fireEvent.click(screen.getByRole('switch', { name: 'captures is on' }));
  await waitFor(() => expect(screen.getByRole('switch', { name: 'captures is on' })).not.toBeChecked());
  expect(sent('POST /triggers/t1/enabled')).toEqual([{ enabled: false }]);
  server.answers['POST /triggers/t1/permission'] = () => [200, {}];
  fireEvent.click(screen.getByRole('switch', { name: 'captures acts without asking' }));
  await waitFor(() => expect(sent('POST /triggers/t1/permission')).toEqual([{ allowed: true, digest: workflow.digest }]));
});

it('shows the events that wait even while Praxis does not answer', async () => {
  server.answers['GET /triggers'] = () => [503, { code: 'praxis_unavailable' }];
  server.answers['GET /events'] = () => [200, { events: [
    { id: 4, type: 'modulo.capture.created', state: 'PENDING', attempts: 3, error: 'praxis_unavailable', createdAt: '2026-12-01T10:00:00Z' },
    { id: 3, type: 'modulo.gate.resolved', state: 'REFUSED', attempts: 1, error: 'event_signer_unknown', createdAt: '2026-12-01T09:00:00Z' }] }];
  server.answers['POST /events/3/resend'] = () => [200, { id: 3 }];
  render(<TriggersView navigate={navigate} />);
  expect(await screen.findByText(/One event waits for Praxis/)).toBeInTheDocument();
  expect(screen.getByText(/Praxis refused one event/)).toBeInTheDocument();
  expect(await screen.findByText('Praxis cannot be reached right now. Try again shortly.')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Send again' })[1]);
  await waitFor(() => expect(sent('POST /events/3/resend')).toHaveLength(1));
});

it('creates a trigger from an event field and a fixed value, and says why one is refused', async () => {
  server.answers['POST /triggers'] = () => [409, { code: 'trigger_name_in_use' }];
  render(<TriggersView navigate={navigate} />);
  fireEvent.click(await screen.findByRole('button', { name: 'New trigger' }));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'sort' } });
  fireEvent.click(screen.getByLabelText('kind comes from'));
  fireEvent.click(screen.getByRole('option', { name: 'The event: kind' }));
  fireEvent.change(screen.getByLabelText('limit, value'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create trigger' }));
  expect(await screen.findByText('A trigger with this name exists already.')).toBeInTheDocument();
  expect(sent('POST /triggers')).toEqual([{ name: 'sort', kind: 'event', event: { type: 'modulo.capture.created' }, workflow, inputs: { kind: { event: 'data.kind' }, limit: { value: 3 } } }]);
  server.answers['POST /triggers'] = () => [200, trigger];
  fireEvent.click(screen.getByLabelText('When'));
  fireEvent.click(screen.getByRole('option', { name: 'At fixed times' }));
  fireEvent.change(screen.getByLabelText('kind, value'), { target: { value: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create trigger' }));
  await waitFor(() => expect(screen.queryByLabelText('Name')).not.toBeInTheDocument());
  // Allowed only once the trigger exists; the one that was refused got nothing.
  expect(sent('POST /triggers/t1/permission')).toEqual([{ allowed: true, digest: workflow.digest }]);
  expect(sent('POST /triggers')[1]).toMatchObject({ kind: 'cron', cron: { schedule: '0 7 * * *', missed: 'once' }, inputs: { kind: { value: 'x' } } });
});

it('reads a fixed value as the type that the workflow expects', () => {
  const input = { name: 'n', description: '', required: true };
  expect(fixedValue({ ...input, type: 'integer' }, '4')).toBe(4);
  expect(() => fixedValue({ ...input, type: 'integer' }, '4.5')).toThrow('whole number');
  expect(() => fixedValue({ ...input, type: 'number' }, ' ')).toThrow('number');
  expect(fixedValue({ ...input, type: 'json' }, '[1]')).toEqual([1]);
});

it('orders starts and the ends of missions by day', async () => {
  server.answers['GET /upcoming'] = () => [200, { configured: true,
    scheduled: [{ id: 't2', name: 'digest', at: '2026-12-03T07:00:00+00:00', workflow: 'digest' }],
    missions: [{ processId: 'p 1', objective: '/research tides', startedAt: '2026-12-02T09:00:00Z', endsBy: '2026-12-02T10:00:00Z' }] }];
  render(<ScheduledRunsView navigate={navigate} />);
  const buttons = await screen.findAllByRole('button');
  expect(buttons.map((one) => one.textContent)).toEqual([expect.stringContaining('/research tides'), expect.stringContaining('digest')]);
  fireEvent.click(buttons[0]);
  expect(navigate).toHaveBeenCalledWith('praxis-tasks?task=p%201');
});
