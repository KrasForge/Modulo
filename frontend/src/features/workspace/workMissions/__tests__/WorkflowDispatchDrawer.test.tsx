import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticatedRequest } from '../../../../services/authenticatedRequest';
import type { MissionEntityV1 } from '../workMissionsModel';
import { readAnswer, repositoryName } from '../workflowText';
import { WorkflowDispatchDrawer, type WorkflowDispatchDrawerProps } from '../WorkflowDispatchDrawer';

vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: vi.fn() }));
const request = vi.mocked(authenticatedRequest);

const DEPTH = { recon: { input_tokens: 1, cost_usd: null, wall_seconds: 600, subagents: 0 } };
const WORKFLOWS = [
  { name: 'implementer', version: '1', command: '/implement', description: 'Changes code.', depths: DEPTH, missing: [], repositories: ['KrasForge/*'],
    inputs: [{ name: 'goal', type: 'string', description: 'What to change', required: true }, { name: 'verify', type: 'string', description: 'Command that checks it', required: true }] },
  { name: 'security-auditor', version: '1', command: '/audit', description: 'Audits.', depths: DEPTH, missing: ['chora', 'basanos-mcp'], repositories: [], inputs: [] },
];
const MISSION = { mission_id: 'M-1', title: 'Parser', resource_bindings: { repo_path: 'https://github.com/KrasForge/Praxis.git', git_branch: 'dev' } } as MissionEntityV1;
const can = (available: boolean) => ({ supported: true, available, reason: null });

let runs: unknown[], view: Record<string, unknown>, missions: unknown, refuse: string | null;
const sent = (path: string) => request.mock.calls.filter(([url, init]) => String(url).endsWith(path) && init?.method === 'POST');

beforeEach(() => {
  runs = []; missions = { configured: true, missions: WORKFLOWS }; refuse = null;
  view = { process_id: 'p-1', attempt_id: 'a-1', state: 'running', summary: { finished: false, execution: {} },
    controls: { suspend: can(true), cancel: can(true), resume: can(false) } };
  request.mockReset();
  request.mockImplementation(async (url, init) => {
    const path = String(url), json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === '/api/missions' && init?.method === 'POST') {
      if (refuse) return json({ code: refuse }, 409);
      runs = [{ processId: 'p-1', objective: '/implement fix it', executor: 'harness', active: true, createdAt: null, publishRequested: false,
        task: String((init.headers as Record<string, string>)['Idempotency-Key']).split(':').slice(1, 3).join(':') }];
      return json({ process_id: 'p-1' });
    }
    if (path === '/api/missions') return json(missions);
    if (path.endsWith('/status')) return json({ configured: true, executors: { harness: [] } });
    if (path.endsWith('/control')) return json({ control: {} });
    if (path.endsWith('/processes')) return json({ processes: runs });
    return json(view);
  });
});

const open = (more: Partial<WorkflowDispatchDrawerProps> = {}) => render(<MemoryRouter><WorkflowDispatchDrawer mission={MISSION} taskIds={['t-1']}
  enclave="internal_eng" expanded={false} onToggleExpanded={() => undefined} onClose={() => undefined} {...more} /></MemoryRouter>);

describe('Workflow Launcher', () => {
  it('starts the playbook on the code of the mission and shows the run that Praxis reports', async () => {
    open({ task: { id: 't-1', title: 'Fix the parser' } });
    expect(await screen.findByLabelText('What to change')).toHaveValue('Fix the parser');
    expect(screen.getByTestId('workflow-launch-btn')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Command that checks it'), { target: { value: 'git diff' } });
    fireEvent.click(screen.getByTestId('workflow-launch-btn'));
    const card = await screen.findByTestId('workflow-run-p-1');
    const [, init] = sent('/api/missions')[0];
    expect(JSON.parse(String(init!.body))).toEqual({ mission: 'implementer', depth: 'recon', inputs: { goal: 'Fix the parser', verify: 'git diff' },
      enclave: 'internal_eng', repository: { name: 'KrasForge/Praxis', ref: 'dev' } });
    expect((init!.headers as Record<string, string>)['Idempotency-Key']).toMatch(/^task:work:t-1:/);
    expect(await within(card).findByText('The agent is working on it.')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(sent('/p-1/control')).toHaveLength(1));
    expect(JSON.parse(String(sent('/p-1/control')[0][1]!.body))).toMatchObject({ operation: 'suspend', attemptId: 'a-1' });
  });

  it('shows no run when the start was refused, and sends the same request with the same key', async () => {
    refuse = 'praxis_unavailable';
    open({ task: { id: 't-1', title: 'Fix it' } });
    fireEvent.change(await screen.findByLabelText('Command that checks it'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('workflow-launch-btn'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Praxis cannot be reached');
    expect(screen.queryByTestId('workflow-run-p-1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflow-launch-btn'));
    await waitFor(() => expect(sent('/api/missions')).toHaveLength(2));
    const keys = sent('/api/missions').map(([, init]) => (init!.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys[0]).toBe(keys[1]);
  });

  it('names what a workflow lacks and does not offer it', async () => {
    open({ defaultWorkflow: '/audit' });
    expect(await screen.findByText('/audit cannot start here: the worker has no connection to chora, basanos-mcp.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '/audit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '/implement' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers no repository to an enclave that may not leave the machine', async () => {
    open({ enclave: 'pdk_nda_airgap' });
    await screen.findByLabelText('What to change');
    expect(screen.queryByLabelText('Repository')).not.toBeInTheDocument();
  });

  it('lists only the runs of this mission and its tasks, with the patch of a finished one', async () => {
    const run = { objective: 'x', executor: 'harness', active: false, createdAt: null, publishRequested: false };
    runs = [{ ...run, processId: 'p-1', task: 'mission:M-1' }, { ...run, processId: 'p-2', task: 'work:other' }];
    view = { ...view, state: 'completed', summary: { finished: true, execution: {} }, controls: {},
      result: { outcome: { stdout: JSON.stringify({ summary: 'Fixed.', patch: '+x = 2', open: ['tests not run'] }) } } };
    open();
    const card = await screen.findByTestId('workflow-run-p-1');
    expect(await within(card).findByLabelText('Answer of the agent')).toHaveTextContent('Fixed. Still open: - tests not run');
    expect(within(card).getByLabelText('Patch')).toHaveTextContent('+x = 2');
    expect(within(card).queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflow-run-p-2')).not.toBeInTheDocument();
  });

  it('says that nothing is connected', async () => {
    missions = { configured: false, missions: [] };
    open();
    expect(await screen.findByText('This server is not connected to Praxis and Techne.')).toBeInTheDocument();
    expect(screen.queryByTestId('workflow-launch-btn')).not.toBeInTheDocument();
  });
});

it('reads names of repositories and answers', () => {
  expect(['KrasForge/Modulo', 'https://github.com/KrasForge/Modulo.git', '/home/me/x', 'Modulo', undefined].map(repositoryName))
    .toEqual(['KrasForge/Modulo', 'KrasForge/Modulo', '', '', '']);
  expect(readAnswer('plain')).toEqual({ text: 'plain', patch: null });
});
