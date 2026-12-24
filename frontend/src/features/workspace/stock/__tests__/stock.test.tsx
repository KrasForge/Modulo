import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as requests from '../../../../services/authenticatedRequest';
import { emptyElectronicsData, type ElectronicsData } from '../../electronicsWorkbench';
import { morpheLines, projectLines } from '../stockApi';
import { StockPanel } from '../StockPanel';

const data: ElectronicsData = { ...emptyElectronicsData(),
  projects: [{ id: 'p', title: 'Amp', type: 'Circuit', status: 'PCB', revision: 'A', nextAction: '', definitionOfDone: '' } as ElectronicsData['projects'][number]],
  parts: [{ id: 'r', name: '10k', category: 'Resistor', quantity: 5, reorderAt: 0, location: 'A1', notes: '' }],
  bom: [{ id: 'b', projectId: 'p', partId: 'r', description: '10k', quantity: 3, status: 'Need', references: ['R1', 'R2', 'R3'], value: '10k' },
    { id: 'c', projectId: 'p', description: 'Knob', quantity: 1, status: 'Placed' }] };
const line = { references: ['R1', 'R2', 'R3'], wanted: '10k', quantity: 3, partId: 'r', part: '10k', location: 'A1', by: 'value', inStock: 3, missing: 0 };
const booking = { id: 'x', purpose: 'Amp', bookedBy: 'morphe-stock', createdAt: '2026-01-01T00:00:00Z', reversedAt: null as string | null, lines: [{ partId: 'r', part: '10k', quantity: 3, left: 2 }] };

let sent: { path: string; body: { id?: string; lines?: unknown } }[], answers: Record<string, () => Response>;
beforeEach(() => {
  sent = [];
  answers = { '/api/stock/check': () => Response.json({ lines: [line], complete: true, checkedAt: '' }), '/api/stock/bookings': () => Response.json([]) };
  vi.spyOn(requests, 'authenticatedRequest').mockImplementation(async (path, init) => {
    if (init?.method === 'POST') sent.push({ path: String(path), body: JSON.parse(String(init.body)) as (typeof sent)[number]['body'] });
    return answers[`${init?.method === 'POST' && path === '/api/stock/bookings' ? 'POST ' : ''}${String(path)}`]();
  });
});

describe('parts from stock', () => {
  it('reads the lists of a project and of Morphe', () => {
    expect(projectLines(data, 'p')).toEqual([{ references: ['R1', 'R2', 'R3'], quantity: 3, mpn: undefined, value: '10k', footprint: undefined }]);
    const bom = { schema: 'morphe.bom-v1', project: 'amp', revision: 'B', lines: [
      { kind: 'electronic', references: ['U1'], quantity: 1, name: 'op amp', mpn: 'TL072', footprint: null },
      { kind: 'made', references: ['case'], quantity: 1, name: 'case' }] };
    expect(morpheLines(JSON.stringify(bom))).toEqual({ project: 'amp B', lines: [{ references: ['U1'], quantity: 1, mpn: 'TL072', value: 'op amp', footprint: undefined }] });
    for (const wrong of ['', '{}', 'null', '{"schema":"other","lines":[]}']) expect(() => morpheLines(wrong)).toThrow('no parts list');
  });

  it('checks first, books as a step of its own, and tries again under the same name', async () => {
    const user = userEvent.setup();
    render(<StockPanel data={data} wanted="amp" />);
    await user.click(screen.getByRole('button', { name: 'Check the stock' }));
    expect(await screen.findByText('Nothing has been taken yet.')).toBeVisible();
    expect(sent.map((one) => one.path)).toEqual(['/api/stock/check']);
    expect(within(screen.getByRole('table')).getByText('same value only')).toBeVisible();

    answers['POST /api/stock/bookings'] = () => new Response('', { status: 502 });
    await user.click(screen.getByRole('button', { name: 'Book the parts out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('trying again is safe');
    answers['POST /api/stock/bookings'] = () => Response.json(booking);
    answers['/api/stock/bookings'] = () => Response.json([booking]);
    await user.click(screen.getByRole('button', { name: 'Book the parts out' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Taken out: 3 × 10k.');
    const [, first, second] = sent;
    expect(first.body).toEqual(second.body);
    expect(first.body).toMatchObject({ lines: [{ partId: 'r', quantity: 3 }], purpose: 'Amp' });
    expect(screen.queryByRole('button', { name: 'Book the parts out' })).toBeNull();

    answers['/api/stock/bookings/x/reverse'] = () => Response.json({ ...booking, reversedAt: '2026-01-02T00:00:00Z' });
    answers['/api/stock/bookings'] = () => Response.json([{ ...booking, reversedAt: '2026-01-02T00:00:00Z' }]);
    await user.click(screen.getByRole('button', { name: 'Put back the parts for Amp' }));
    await waitFor(() => expect(screen.getByText('Put back')).toBeVisible());
    expect(screen.getByText(/by morphe-stock/)).toBeVisible();
  });

  it('says which part ran out, and offers only complete lines', async () => {
    const user = userEvent.setup();
    answers['/api/stock/check'] = () => Response.json({ lines: [line, { ...line, partId: 'u', part: 'Op amp', missing: 2 }, { ...line, partId: null, part: null, by: null, missing: 1 }], complete: false, checkedAt: '' });
    answers['POST /api/stock/bookings'] = () => Response.json({ code: 'StockTooLow', parts: ['10k'] }, { status: 409 });
    render(<StockPanel data={data} wanted="Amp" />);
    await user.click(screen.getByRole('button', { name: 'Check the stock' }));
    await user.click(await screen.findByRole('button', { name: 'Book out the 1 complete lines' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer suffices for: 10k');
    expect(sent.at(-1)!.body.lines).toEqual([{ partId: 'r', quantity: 3 }]);
  });
});
