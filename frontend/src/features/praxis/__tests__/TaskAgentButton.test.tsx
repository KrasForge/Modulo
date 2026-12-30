import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {}; // jsdom has none, and the list of a Select calls it
const { api } = vi.hoisted(() => ({ api: { status: vi.fn(), list: vi.fn(), submit: vi.fn(), inspect: vi.fn() } }));
vi.mock('../praxisApi', async importOriginal => ({ ...(await importOriginal<object>()), praxisApi: api }));

import { PraxisError } from '../praxisApi';
import { TaskAgentButton, type TaskAgentButtonProps } from '../TaskAgentButton';

const run = (over: object = {}) => ({ processId: 'p-1', objective: 'o', executor: 'harness', publishRequested: false, createdAt: null,
  task: 'todo:td-1', active: false, ...over });
const view = (state: string, stdout?: string) => ({ process_id: 'p-1', state, result: { outcome: { stdout } },
  summary: { finished: state !== 'running', execution: { status: state, reason: null } } });

function show(props: Partial<TaskAgentButtonProps> = {}, onRow = () => {}) {
  return render(<MemoryRouter><div onClick={onRow} onKeyDown={onRow}>
    <TaskAgentButton source="todo" id="td-1" title="Compare three VPNs" {...props} /></div></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.status.mockResolvedValue({ configured: true, executors: { harness: [] } });
  api.list.mockResolvedValue([]);
  api.submit.mockResolvedValue({ process_id: 'p-1' });
  api.inspect.mockResolvedValue(view('running'));
});
afterEach(cleanup);

describe('TaskAgentButton', () => {
  it('starts an agent with the text that was shown, for this task', async () => {
    const onRow = vi.fn();
    show({ details: 'For two people.' }, onRow);
    await userEvent.click(await screen.findByRole('button', { name: 'Let an agent do Compare three VPNs' }));
    const text = screen.getByLabelText('What the agent should do');
    expect(text).toHaveValue('Compare three VPNs\n\nFor two people.');
    await userEvent.type(text, ' Cheap.');
    api.list.mockResolvedValue([run({ active: true })]);
    await userEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    expect(await screen.findByText('The agent is working on it.')).toBeInTheDocument();
    const [task, key] = api.submit.mock.calls[0];
    expect(task).toMatchObject({ objective: 'Compare three VPNs\n\nFor two people. Cheap.', executor: 'harness', enclave: 'internal_eng', publish: false });
    expect(key).toMatch(/^task:todo:td-1:\w+$/);
    expect(onRow).not.toHaveBeenCalled(); // the row has clicks and keys of its own
  });

  it('says what the agent can reach, which depends on the enclave', async () => {
    api.status.mockResolvedValue({ configured: true, executors: { harness: [] }, taskNetwork: true });
    const { unmount } = show();
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    expect(screen.getByText(/the internet, your public repositories/)).toBeInTheDocument();
    expect(screen.queryByText(/deploy what is on main/)).toBeNull();
    unmount();
    show({ enclave: 'personal_vault' });
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    expect(screen.getByText(/has no internet access/)).toBeInTheDocument();
  });

  it('says so when the agent can change things', async () => {
    api.status.mockResolvedValue({ configured: true, executors: { harness: [] }, taskNetwork: true, taskWrites: true });
    show();
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    expect(screen.getByText(/merge its pull requests when CI is green.*deploy what is on main/)).toBeInTheDocument();
  });

  it('offers the devices of the user instead of the internet', async () => {
    api.status.mockResolvedValue({ configured: true, executors: { harness: [] }, taskNetwork: true, taskWrites: true, taskDevices: true });
    show();
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    screen.getByRole('combobox', { name: 'What it can reach' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(await screen.findByRole('option', { name: 'My devices, without internet' }));
    expect(screen.getByText(/your own devices, without the internet/)).toBeInTheDocument();
    expect(screen.queryByText(/deploy what is on main/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    await waitFor(() => expect(api.submit.mock.calls[0][0]).toMatchObject({ enclave: 'internal_eng', devices: true }));
  });

  it('starts nothing twice when an answer was lost', async () => {
    api.submit.mockRejectedValueOnce(new PraxisError('praxis_unavailable', 503));
    show();
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    expect(await screen.findByText(/cannot be reached/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    await waitFor(() => expect(api.submit).toHaveBeenCalledTimes(2));
    expect(api.submit.mock.calls[1][1]).toBe(api.submit.mock.calls[0][1]);
  });

  it('shows the answer and offers another run, but not for a finished task', async () => {
    api.list.mockResolvedValue([run(), run({ processId: 'p-0' })]);
    api.inspect.mockResolvedValue(view('completed', 'Take the second one.'));
    const { unmount } = show();
    await userEvent.click(await screen.findByRole('button', { name: /Answer of the agent/ }));
    expect(await screen.findByText('Take the second one.')).toBeInTheDocument();
    expect(api.inspect).toHaveBeenCalledWith('p-1'); // the newest
    await userEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('What the agent should do')).toBeInTheDocument();
    unmount();
    show({ done: true });
    await userEvent.click(await screen.findByRole('button', { name: /Answer of the agent/ }));
    expect(await screen.findByText('Take the second one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
  });

  it('says so when the agent failed', async () => {
    api.list.mockResolvedValue([run()]);
    api.inspect.mockResolvedValue(view('failed'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: /Answer of the agent/ }));
    expect(await screen.findByText(/did not manage it/)).toBeInTheDocument();
  });

  it('keeps the enclave of the task', async () => {
    show({ enclave: 'pdk_nda_airgap' });
    await userEvent.click(await screen.findByRole('button', { name: /Let an agent/ }));
    expect(screen.getByLabelText('Enclave')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    await waitFor(() => expect(api.submit.mock.calls[0][0].enclave).toBe('pdk_nda_airgap'));
  });

  it('is absent without Praxis and on a finished task that no agent did', async () => {
    api.status.mockResolvedValue({ configured: false, executors: {} });
    const { unmount } = show();
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    api.status.mockResolvedValue({ configured: true, executors: { harness: [] } });
    show({ done: true });
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks again when the first question failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.status.mockRejectedValueOnce(new Error('offline'));
    show();
    await waitFor(() => expect(api.status).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(10_500);
    expect(await screen.findByRole('button', { name: /Let an agent/ })).toBeInTheDocument();
    vi.useRealTimers();
  });
});
