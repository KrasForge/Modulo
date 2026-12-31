import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SweExecutionHillView } from '../SweExecutionHillView';
import { SweFlowDoraView } from '../SweFlowDoraView';
import { exposure, typst } from '../governance';
import { SweGovernanceRtmView } from '../SweGovernanceRtmView';
import { SweScheduleCcpmView } from '../SweScheduleCcpmView';
import { SweScopeArchView } from '../SweScopeArchView';
import { SweWorktreesQuotaView } from '../SweWorktreesQuotaView';
import type { Board, Matrix } from '../sweApi';
import { samplePackage } from './sample';

const request = vi.hoisted(() => vi.fn());
const kept = vi.hoisted(() => ({ value: { repo: 'KrasForge/Example' } as unknown }));
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
vi.mock('../../plugins/pluginsContext', () => ({ usePlugins: () => ({ preferences: { status: 'ready', get: () => kept, set: async () => undefined } }) }));

const A = samplePackage({ package_id: '11111111-1111-4111-8111-111111111111', wbs_code: '1', title: 'Ledger', acceptance_ears_json: [{ id: 'REQ-001', text: 'WHEN x, it SHALL y.' }], hill_position_pct: 60, status: 'in_progress', pr_number: 7 });
const B = samplePackage({ package_id: '22222222-2222-4222-8222-222222222222', wbs_code: '2', title: 'Runner', resource: 'human' });
const BOARD: Board = {
  repos: ['KrasForge/Example'], wip: { in_progress: 3, verifying: 4 }, packages: [A, B], links: [{ link_id: 'l', predecessor_id: A.package_id, successor_id: B.package_id, relation_type: 'FS', lag_minutes: 0 }],
  transitions: [{ transition_id: 1, package_id: A.package_id, from_status: null, to_status: 'framing', override_reason: null, at: new Date(Date.now() - 3 * 86_400_000).toISOString() }, { transition_id: 2, package_id: B.package_id, from_status: null, to_status: 'framing', override_reason: null, at: new Date(Date.now() - 86_400_000).toISOString() }],
  baselines: [], raid: [{ raid_id: 'r', raid_kind: 'risk', title: 'Quota runs out', likelihood_1_5: 4, impact_1_5: 5, mitigation_or_test: '', owner_daci_driver: 'human', due_at: null, status: 'open', history: [{ at: '2026-12-01T00:00:00Z', exposure: 20 }], updated_at: '' }], daci: [], postmortems: [],
};
const MATRIX: Matrix = { commit: 'c'.repeat(40), source_problem: null, rows: [
  { key: 'wbs-1/REQ-001', text: 'WHEN x, it SHALL y.', source: 'package', code: ['src/a.py#run'], tests: ['tests/test_a.py'], status: 'drift', code_name: 'ArtifactDrift', reasons: ['changed:src/a.py#run'] },
  { key: 'wbs-2/REQ-001', text: 'It SHALL z.', source: 'package', code: [], tests: [], status: 'unverified', code_name: 'UNVERIFIED_REQUIREMENT', reasons: ['no_test'] }] };
const answers: Record<string, [number, unknown]> = {};
const show = (view: ReactNode) => render(<MemoryRouter>{view}</MemoryRouter>);

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const key of Object.keys(answers)) delete answers[key];
  Object.assign(answers, {
    '/api/swe-governance/board': [200, BOARD], '/api/swe-governance/rtm': [200, MATRIX], '/api/swe-governance/delivery': [200, { pulls: [], releases: [], complete: true }],
    '/api/swe-governance/modules': [200, { commit: 'c'.repeat(40), prefix: '', modules: [{ name: 'ledger/', files: 2 }, { name: 'mux/', files: 1 }], edges: [{ from: 0, to: 1, count: 3, example: 'a → b' }, { from: 1, to: 0, count: 1, example: 'b → a' }] }],
    '/api/work-missions/bootstrap': [200, { opaque_envelopes: [] }], '/api/praxis/status': [200, { configured: true, executors: { harness: [] } }], '/api/praxis/processes': [200, { processes: [] }],
    '/api/praxis/quota/status': [200, { available: false, pools: [], parked: [] }], '/api/host/homelab': [404, { code: 'homelab_not_connected' }],
  });
  request.mockReset();
  request.mockImplementation(async (url: string) => { const [status, body] = answers[url.split('?')[0]] ?? [404, { code: 'not_found' }]; return { ok: status < 400, status, json: async () => body, headers: new Headers() }; });
});

describe('Software Engineering', () => {
  it('shows the tree, opens a package, and shows a circular coupling in the matrix', async () => {
    show(<SweScopeArchView />);
    await userEvent.click(await screen.findByRole('button', { name: /^1\s*Ledger$/ }));
    expect(await screen.findByDisplayValue('WHEN x, it SHALL y.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compile change capsule' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Dependencies' }));
    expect(await screen.findByText(/1 circular coupling: ledger\/ ⇄ mux\//)).toBeInTheDocument();
  });

  it('does not offer to build a package that is uphill', async () => {
    show(<SweScopeArchView />);
    await userEvent.click(await screen.findByRole('button', { name: /^2\s*Runner$/ }));
    expect(await screen.findByText('Still uphill: plan it first')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Plan Runner/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Implement/ })).not.toBeInTheDocument();
  });

  it('sends only what was changed', async () => {
    show(<SweScopeArchView />);
    await userEvent.click(await screen.findByRole('button', { name: /^2\s*Runner$/ }));
    fireEvent.change(await screen.findByDisplayValue('Runner'), { target: { value: 'Warm runner' } });
    answers[`/api/swe-governance/packages/${B.package_id}`] = [200, B];
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const put = request.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(put[1].body)).toEqual({ title: 'Warm runner' });
    expect(put[0]).toContain('enclave=internal_eng&repo=KrasForge%2FExample');
  });

  it('draws the schedule and names a circle instead of calculating', async () => {
    const { unmount } = show(<SweScheduleCcpmView />);
    expect(await screen.findByText(/of work/)).toHaveTextContent('2.2 h');
    await userEvent.click(screen.getByRole('button', { name: 'Critical chain' }));
    expect(screen.getByText('Project buffer')).toBeInTheDocument();
    unmount();
    answers['/api/swe-governance/board'] = [200, { ...BOARD, links: [...BOARD.links, { ...BOARD.links[0], link_id: 'm', predecessor_id: B.package_id, successor_id: A.package_id }] }];
    show(<SweScheduleCcpmView />);
    expect(await screen.findByText(/wait for each other/)).toHaveTextContent('Ledger, Runner');
  });

  it('asks for a reason when a stage is not done', async () => {
    answers[`/api/swe-governance/packages/${A.package_id}/move`] = [409, { code: 'exit_criteria_unmet', unmet: ['check:mutants', 'wip_limit'] }];
    show(<SweExecutionHillView />);
    const card = (await screen.findAllByText('Ledger')).map((one) => one.closest('li[draggable]')).find(Boolean)!;
    const cells = card.closest('tr')!.querySelectorAll('td');
    const data = new Map<string, string>(), dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(cells[4], { dataTransfer });
    expect(await screen.findByText('Check is green: mutants')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Reason to move it anyway'), 'red on main too');
    answers[`/api/swe-governance/packages/${A.package_id}/move`] = [200, A];
    await userEvent.click(screen.getByRole('button', { name: 'Move anyway' }));
    await waitFor(() => expect(request.mock.calls.filter(([url]) => String(url).includes('/move')).map(([, init]) => JSON.parse(init.body))).toEqual([{ to: 'arbitration' }, { to: 'arbitration', reason: 'red on main too' }]));
  });

  it('gives no forecast without enough history', async () => {
    show(<SweFlowDoraView />);
    expect(await screen.findByText(/needs at least 5 merged packages. There are 0/)).toBeInTheDocument();
    expect(await screen.findByText('Nothing was merged in the last 12 weeks.')).toBeInTheDocument();
  });

  it('shows runs, and says what the server does not report', async () => {
    show(<SweWorktreesQuotaView navigateView={vi.fn()} />);
    expect(await screen.findByText(/No agent has worked on these packages yet/)).toBeInTheDocument();
    expect(await screen.findByText('This server does not report its state to Modulo.')).toBeInTheDocument();
  });

  it('marks drift and missing tests, and exports nothing that drifted', async () => {
    show(<SweGovernanceRtmView />);
    expect(await screen.findByText('Drift')).toHaveAttribute('title', 'ArtifactDrift');
    expect(screen.getByText('Unverified')).toHaveAttribute('title', 'UNVERIFIED_REQUIREMENT');
    answers['/api/swe-governance/rtm/export'] = [409, { code: 'ArtifactDrift', requirements: ['wbs-1/REQ-001'] }];
    await userEvent.click(screen.getByRole('button', { name: 'JSON' }));
    expect(await screen.findByText(/Confirm them again before the export/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'RAID' }));
    expect(await screen.findByRole('button', { name: 'Likelihood 4, impact 5: 1 risks' })).toBeInTheDocument();
  });

  it('puts clauses into Typst as strings', () => {
    expect(typst({ ...MATRIX, rows: [{ ...MATRIX.rows[0], text: 'a "b" #c]' }] }, 'o/r')).toContain('text("a \\"b\\" #c]")');
    expect(exposure(BOARD.raid, Date.parse('2026-12-02T00:00:00Z'), 3)).toEqual([0, 20, 20]);
  });
});
