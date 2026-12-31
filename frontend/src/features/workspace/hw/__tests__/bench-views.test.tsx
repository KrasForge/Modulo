import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BenchBringUpView } from '../BenchBringUpView';
import { BenchDspView } from '../BenchDspView';
import { BenchInstrumentsView } from '../BenchInstrumentsView';
import { BenchStockView } from '../BenchStockView';
import type { WorkspaceViewProps } from '../../plugins/types';
import type { HwBoard } from '../hwApi';
import { emptyBoard, SYSTEM } from './sample';

const request = vi.hoisted(() => vi.fn());
const kept = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
vi.mock('../../plugins/pluginsContext', () => ({ usePlugins: () => ({ preferences: { status: 'ready', get: () => kept, set: async () => undefined } }) }));
vi.mock('../../useElectronicsStore', () => ({ useElectronicsStore: () => [{ projects: [], bom: [], lab: [], fpga: [], parts: [{ id: 'p', name: '10k', category: 'Resistor', quantity: 2, reorderAt: 10, location: 'A1', notes: '' }] }, () => true, true] }));

let board: HwBoard;
let answers: Record<string, [number, unknown]>;
const show = (view: ReactNode) => render(<MemoryRouter>{view}</MemoryRouter>);
const sent = (method: string, path: string) => request.mock.calls.filter(([url, init]) => init?.method === method && url.startsWith(path)).map(([url, init]) => ({ url: url as string, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }));
const evidence = (id: string, kind: string, summary: Record<string, unknown>) => ({ evidence_id: id, block_id: null, revision: 'A', kind, name: `${id}.csv`, sha256: 'ab'.repeat(32), tool: 'csv', result: 'none', summary, created_at: `2026-12-0${id.length}T00:00:00Z` }) as HwBoard['evidence'][number];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  kept.value = { enclave: 'internal_eng', system: SYSTEM.system_id };
  board = emptyBoard();
  answers = { '/api/praxis/status': [200, { configured: true, executors: { harness: [] } }], '/api/praxis/processes': [200, { processes: [] }] };
  request.mockReset();
  request.mockImplementation(async (url: string, init?: { method?: string }) => {
    const path = url.split('?')[0], [status, body] = answers[path] ?? (path === '/api/hw-governance/board' ? [200, board] : init?.method === 'PUT' ? [200, {}] : [404, { code: 'not_found' }]);
    return { ok: status < 400, status, json: async () => body, headers: new Headers() };
  });
});

describe('Bench Lab & Test Ops', () => {
  it('starts a run for the next board, and makes an erratum of a failed step', async () => {
    board.runs = [{ run_id: 'r1', revision: 'A', serial: 'SN-001', result: 'fail', notes: '', started_at: '2026-12-01T00:00:00Z', steps_json: [{ kind: 'rail', name: '3V3 rail', expected: 3.3, tolerance_pct: 3, unit: 'V', observed: 3.6, outcome: 'fail' }] }];
    show(<BenchBringUpView />);
    expect(await screen.findByLabelText('Serial number')).toHaveValue('SN-002');
    await userEvent.click(screen.getByRole('button', { name: 'SN-001' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make it an erratum' }));
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/errata/')[0]?.body).toMatchObject({ found_in_rev: 'A', target_fix_rev: 'B', title: '3V3 rail: 3.6 V instead of 3.3 V ± 3 %', linked_bench_run_id: 'r1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start run' }));
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/runs/')[0]?.body).toMatchObject({ serial: 'SN-002', steps_json: [{ observed: null }] }));
  });

  it('sends a measured value and keeps text that is no number out', async () => {
    board.runs = [{ run_id: 'r1', revision: 'A', serial: 'SN-001', result: 'open', notes: '', started_at: '2026-12-01T00:00:00Z', steps_json: [{ kind: 'rail', name: '3V3 rail', expected: 3.3, tolerance_pct: 3, unit: 'V', observed: null, outcome: 'open' }] }];
    show(<BenchBringUpView />);
    await userEvent.click(await screen.findByRole('button', { name: 'SN-001' }));
    const field = await screen.findByLabelText('Observed: 3V3 rail');
    fireEvent.change(field, { target: { value: 'abc' } }); fireEvent.blur(field);
    expect(sent('PUT', '/api/hw-governance/records/runs/r1')).toHaveLength(0);
    fireEvent.change(field, { target: { value: '3,31' } }); fireEvent.blur(field);
    await waitFor(() => expect(sent('PUT', '/api/hw-governance/records/runs/r1')[0]?.body.steps_json[0].observed).toBe(3.31));
  });

  it('shows nothing of one enclave in another', async () => {
    kept.value = { enclave: 'pdk_nda_airgap', system: SYSTEM.system_id };
    board.systems = [];
    show(<BenchBringUpView />);
    expect(await screen.findByText('No systems in this enclave')).toBeInTheDocument();
    expect(screen.getByText('TLP:RED, no cloud agent')).toBeInTheDocument();
    expect(screen.queryByText('Radian')).not.toBeInTheDocument();
    expect(request.mock.calls.every(([url]) => !url.startsWith('/api/hw-governance') || url.includes('enclave=pdk_nda_airgap'))).toBe(true);
  });

  it('decodes a recording', async () => {
    board.evidence = [evidence('cap', 'capture', {})];
    const bit = 1 / 115_200;
    answers['/api/hw-governance/evidence/cap'] = [200, evidence('cap', 'capture', { samples: 100, start_s: 0, length_s: 20 * bit, channels: [{ name: 'TX', digital: true, first: 1, edges: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((one) => one * bit), cut: false }] })];
    show(<BenchInstrumentsView />);
    expect(await screen.findByText("55 'U'", { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('1 frame, 0 with an error')).toBeInTheDocument();
  });

  it('warns of a benchmark that became slower', async () => {
    board.evidence = [evidence('a', 'dsp', { kernel: 'fir', cycles_per_sample: 100 }), evidence('bb', 'dsp', { kernel: 'fir', cycles_per_sample: 120 })];
    show(<BenchDspView {...({ navigateView: () => undefined } as unknown as WorkspaceViewProps)} />);
    expect(within(await screen.findByRole('alert')).getByText(/fir: Cycles per sample went from 100 to 120 \(\+20 %\)/)).toBeInTheDocument();
  });

  it('answers whether the boards can be built from the bins', async () => {
    board.evidence = [evidence('bom', 'bom', {})];
    answers['/api/hw-governance/evidence/bom'] = [200, evidence('bom', 'bom', { columns: [], lines: [{ references: ['R1', 'R2'], quantity: 2, value: '10k', footprint: '', mpn: '' }] })];
    answers['/api/stock/check'] = [200, { complete: false, checkedAt: '', lines: [{ references: ['R1', 'R2'], wanted: '10k', quantity: 6, partId: 'p', part: '10k', location: 'A1', by: 'value', inStock: 2, missing: 4 }] }];
    show(<BenchStockView />);
    fireEvent.change(await screen.findByLabelText('Boards'), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: 'Check the bins' }));
    expect(await screen.findByText('whole boards')).toBeInTheDocument();
    expect(sent('POST', '/api/stock/check').map((one) => one.body.lines[0].quantity)).toEqual([6]);
    expect(screen.getByText('4 missing')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take from stock' })).not.toBeInTheDocument();
  });
});
