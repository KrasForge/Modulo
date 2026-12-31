import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceViewProps } from '../../plugins/types';
import { HwBoardsView } from '../HwBoardsView';
import { HwFabView } from '../HwFabView';
import { HwFpgaView } from '../HwFpgaView';
import { HwGovernanceView } from '../HwGovernanceView';
import { HwRtlView } from '../HwRtlView';
import { HwSystemView } from '../HwSystemView';
import type { Block, HwBoard, Rollup } from '../hwApi';
import { emptyBoard, SYSTEM } from './sample';

const request = vi.hoisted(() => vi.fn());
const kept = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
vi.mock('../../plugins/pluginsContext', () => ({ usePlugins: () => ({ preferences: { status: 'ready', get: () => kept, set: async () => undefined } }) }));

let board: HwBoard;
let answers: Record<string, [number, unknown]>;
const show = (view: ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}>{view}</MemoryRouter>);
const sent = (method: string, path: string) => request.mock.calls.filter(([url, init]) => init?.method === method && url.startsWith(path)).map(([, init]) => (typeof init.body === 'string' ? JSON.parse(init.body) : init.body));
const block = (id: string, more: Partial<Block> = {}): Block => ({ block_id: id, parent_id: null, code: id.toUpperCase(), name: `Block ${id}`, block_kind: 'board', stage_gate: 'SRR', voltage_domain: '', clock_domain: '', rdl_or_sheet_path: '', pin_budget: null, address_base: null, address_size: null, clauses_json: [], tpm_budgets_json: [], ...more });
const row = (id: string, more: Partial<Rollup>): Rollup => ({ block_id: id, metric: 'current_ma', rule: 'sum', unit: 'mA', allocated: 500, hard_max: null, estimated: null, current: 430, measured: false, from: 'parts', margin: 70, margin_pct: 14, over: false, ...more });
const evidence = (id: string, kind: string, summary: Record<string, unknown>, result = 'pass', at = '2026-12-02T00:00:00Z') => ({ evidence_id: id, block_id: null, revision: 'A', kind, name: 'fifo', sha256: 'ab'.repeat(32), tool: 'tool', result, summary, created_at: at }) as HwBoard['evidence'][number];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => undefined, releasePointerCapture: () => undefined, scrollIntoView: () => undefined });
  kept.value = { enclave: 'internal_eng', system: SYSTEM.system_id };
  board = emptyBoard();
  answers = { '/api/praxis/status': [200, { configured: true, executors: { harness: [] } }], '/api/praxis/processes': [200, { processes: [] }] };
  request.mockReset();
  request.mockImplementation(async (url: string, init?: { method?: string }) => {
    const path = url.split('?')[0], [status, body] = answers[path] ?? (path === '/api/hw-governance/board' ? [200, board] : init?.method === 'PUT' ? [200, {}] : [404, { code: 'not_found' }]);
    return { ok: status < 400, status, json: async () => body, headers: new Headers() };
  });
});

describe('System', () => {
  it('shows a parent in red whose parts need more than it was given', async () => {
    board.blocks = [block('sys'), block('pwr', { parent_id: 'sys' })];
    board.rollup = [row('sys', { current: 520, margin: -20, margin_pct: -4, over: true }), row('pwr', { allocated: 200, current: 180, margin: 20, margin_pct: 10, from: 'own' })];
    show(<HwSystemView />, '/?lens=budgets');
    const parent = (await screen.findByRole('button', { name: 'SYS Block sys' })).closest('tr')!;
    expect(parent).toHaveClass('bg-destructive/10');
    expect(within(parent).getByText('-20 (-4 %)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PWR Block pwr' }).closest('tr')).not.toHaveClass('bg-destructive/10');
  });

  it('saves the address of a block as a number, and never its budgets with it', async () => {
    board.blocks = [block('uart', { tpm_budgets_json: [{ metric: 'lut', unit: '', allocated: 100, estimated: null, measured: null, hard_max: null }] })];
    show(<HwSystemView />);
    await userEvent.click(await screen.findByRole('button', { name: /UART Block uart/ }));
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '0x40000000' } });
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '0x1000' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/blocks/')[0]).toMatchObject({ address_base: 0x40000000, address_size: 4096 }));
    expect(sent('PUT', '/api/hw-governance/records/blocks/')[0]).not.toHaveProperty('tpm_budgets_json');
  });
});

describe('Fabrication', () => {
  it('draws a wait, and links tasks', async () => {
    board.tasks = [{ task_id: 'a', title: 'Layout', task_kind: 'work', optimistic_days: 4, likely_days: 5, pessimistic_days: 6, done_on: null }, { task_id: 'b', title: 'Board house', task_kind: 'fab', optimistic_days: 7, likely_days: 10, pessimistic_days: 19, done_on: null }];
    show(<HwFabView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Board house' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'After' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Layout' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/links/')[0]).toEqual({ predecessor_id: 'a', successor_id: 'b', relation_type: 'FS', lag_days: 0 }));
    await userEvent.click(screen.getByRole('button', { name: 'Freeze baseline' }));
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/baselines/')[0]).toMatchObject({ label: 'Rev A', snapshot_json: { start: '2026-12-01', minutesPerDay: 1 } }));
  });
});

describe('Freeze gates', () => {
  const items = [{ id: 'erc', state: 'met', about: [] }, { id: 'errata', state: 'unmet', about: ['3V3 too high'] }, { id: 'polarity', state: 'look', about: [] }];
  it('holds the freeze until the erratum is waived and somebody looked', async () => {
    answers['/api/hw-governance/gates'] = [200, ['SRR', 'PDR', 'CDR', 'GERBER_FREEZE', 'PRR'].map((gate) => ({ gate, review: null, items: gate === 'GERBER_FREEZE' ? items : [] }))];
    answers['/api/hw-governance/gates/GERBER_FREEZE'] = [200, { review_id: 'x' }];
    show(<HwBoardsView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Gerber freeze: something is missing' }));
    const lock = screen.getByRole('button', { name: 'Sign and lock' });
    expect(screen.getByText('3V3 too high')).toBeInTheDocument();
    expect(lock).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Polarity and pin 1 are marked' }));
    expect(lock).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Waive: Every erratum for this revision is fixed in CAD' }));
    expect(lock).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reason to waive: Every erratum for this revision is fixed in CAD'), 'Prototype only');
    await userEvent.click(lock);
    await waitFor(() => expect(sent('POST', '/api/hw-governance/gates/GERBER_FREEZE')[0]).toEqual({ looked_at: ['polarity'], waivers: { errata: 'Prototype only' } }));
  });
});

describe('RTL', () => {
  it('never shows a proof in green whose cover was not reached', async () => {
    board.evidence = [evidence('p', 'formal', { verdict: 'VACUOUS_PASS_BLOCKED', reason: 'cover_not_reached', properties: [] }, 'fail')];
    show(<HwRtlView {...({} as WorkspaceViewProps)} />, '/?lens=formal');
    expect((await screen.findByText('VACUOUS_PASS_BLOCKED')).closest('span')!.parentElement!.querySelector('svg')).toHaveClass('text-destructive');
    expect(screen.queryByText(/Proven/)).not.toBeInTheDocument();
  });

  it('names the constants that drifted from the register map', async () => {
    answers['/api/hw-governance/registers'] = [200, { commit: null, source_problem: null, orphans: [], unread: [], maps: [{ file: 'uart.rdl', map: { map: 'uart', sha256: 'cd'.repeat(32), base: 0x40000000, registers: [{ name: 'ctrl', offset: 0, width: 32, fields: [{ name: 'enable', high: 0, low: 0, access: 'rw', reset: 0 }] }] }, files: [{ file: 'pac.rs', language: 'rust', made_from: null, drifts: [{ name: 'DATA_OFFSET', wanted: '0x8', found: '0x4', reason: 'other_value' }] }] }] }];
    show(<HwRtlView {...({} as WorkspaceViewProps)} />);
    expect(await screen.findByText('409 ArtifactDrift: pac.rs')).toBeInTheDocument();
    expect(screen.getByText('DATA_OFFSET').closest('li')).toHaveTextContent('0x4 instead of 0x8');
    expect(screen.getByText('enable')).toBeInTheDocument();
  });
});

describe('FPGA', () => {
  it('warns about a clock that lost more than 5 %', async () => {
    const timing = (mhz: number) => ({ clocks: [{ name: 'clk', achieved_mhz: mhz, constraint_mhz: 100 }], paths: [{ from: 'a', to: 'b', delay_ns: 11 }], utilization: { lut: { used: 900, available: 1000 } }, wns_ns: -0.8 });
    board.evidence = [evidence('new', 'timing', timing(92), 'fail'), evidence('old', 'timing', timing(110), 'pass', '2026-12-01T00:00:00Z')];
    show(<HwFpgaView />);
    expect(await screen.findByText(/clk fell from 110 to 92 MHz \(−16 %\)/)).toBeInTheDocument();
    expect(screen.getByText('Tight')).toBeInTheDocument();
  });
});

describe('Governance', () => {
  it('lets nobody confirm a requirement whose proof was vacuous', async () => {
    const base = { text: 'The FIFO SHALL never overflow.', block_id: 'f', design: ['Logic'] };
    answers['/api/hw-governance/htm'] = [200, { commit: null, source_problem: null, revision: 'A', stale_registers: [], proofs: [], rows: [{ ...base, key: 'FPGA/REQ-001', proofs: [{ ref: 'formal:fifo', result: 'fail', verdict: 'VACUOUS_PASS_BLOCKED' }], status: 'failed', reasons: ['vacuous:formal:fifo'] }, { ...base, key: 'FPGA/REQ-002', proofs: [{ ref: 'formal:b', result: 'pass', verdict: 'PROVEN' }], status: 'unverified', reasons: ['not_confirmed'] }] }];
    answers['/api/hw-governance/htm/confirm'] = [200, {}];
    show(<HwGovernanceView />);
    await userEvent.click(await screen.findByText('FPGA/REQ-001'));
    expect(screen.getByText('VACUOUS_PASS_BLOCKED: formal:fifo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await userEvent.click(screen.getByText('FPGA/REQ-002'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(sent('POST', '/api/hw-governance/htm/confirm')[0]).toEqual({ key: 'FPGA/REQ-002' }));
  });

  it('shows an 8D report with its six causes', async () => {
    board.postmortems = [{ postmortem_id: 'm', kind: 'incident', title: 'Rail too high', occurred_on: '2026-12-01', source_ref: '', whys: [], causes: { assembly: ['Wrong resistor'] }, regression_rule: '', status: 'open' }];
    show(<HwGovernanceView />, '/?lens=learn');
    await userEvent.click(await screen.findByRole('button', { name: /Rail too high/ }));
    for (const name of ['Schematic or concept', 'Layout, SI and PI', 'Part or lot tolerance', 'RTL or firmware timing', 'Assembly and solder', 'Bench setup and probe ground']) expect(screen.getAllByText(name).length).toBeGreaterThan(0);
  });
});
