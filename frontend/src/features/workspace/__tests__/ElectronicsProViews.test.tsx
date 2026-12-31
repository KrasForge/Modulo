import { movedViewPath } from '../movedViews';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BomOrdersView, FpgaBuildsView, PcbRevisionsView } from '../ElectronicsProViews';
import { emptyElectronicsData, parseElectronicsData, type ElectronicsData } from '../electronicsWorkbench';
import { newBoardRevision } from '../electronicsOps';
import electronicsProjectsPlugin from '../../../packs/electronics/plugins/electronicsProjectsPlugin';
import electronicsPartsPlugin from '../../../packs/electronics/plugins/electronicsPartsPlugin';
import electronicsLabPlugin from '../../../packs/electronics/plugins/electronicsLabPlugin';
import { placedMode } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = (): ElectronicsData => parseElectronicsData(memory.current.value('electronics', 'data') ?? emptyElectronicsData());
const seed = (patch: Partial<ElectronicsData>) => memory.current.seed('electronics', 'data', { ...emptyElectronicsData(), projects: [{ id: 'proj', title: 'Courant front-end', type: 'Module', status: 'PCB', revision: 'A', nextAction: '', definitionOfDone: '' }], ...patch }, 'modulo.workspace.electronics');

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Electronics tabs', () => {
  it('moves a board through ordering and spins the next revision', async () => {
    seed({ boards: [newBoardRevision('Courant DAC', 'A', 'proj')] });
    const user = userEvent.setup();
    render(<PcbRevisionsView />);
    await settle();
    expect(screen.getByText('0/9')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'ERC clean' }));
    await user.click(screen.getByRole('button', { name: '3. Ordered' }));
    await settle();
    expect(stored().boards[0]).toMatchObject({ status: 'Ordered', orderedOn: expect.stringMatching(/^\d{4}-/) });
    expect(stored().boards[0].checklist[0].done).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Spin next revision' }));
    await settle();
    expect(stored().boards.map((board) => board.revision)).toEqual(['A', 'B']);
    expect(screen.getByRole('tab', { name: /Rev B/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('imports a KiCad BOM and builds the vendor cart', async () => {
    seed({ parts: [{ id: 'dac', name: 'PCM5102A', category: 'IC', manufacturerPart: 'PCM5102APWR', quantity: 1, reorderAt: 0, location: '', notes: '', unitCost: 3.2 }], vendors: [{ name: 'Mouser', freeShippingAt: 50 }] });
    const user = userEvent.setup();
    render(<MemoryRouter><BomOrdersView /></MemoryRouter>);
    await settle();
    await user.click(screen.getByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: 'Courant front-end' }));
    const csv = 'Reference,Value,Footprint,Qty,MPN\nU1,PCM5102A,Package_SO:TSSOP-20,1,PCM5102APWR\nJ1 J2,Jack,Connector:Jack_3.5mm,2,PJ-398SM\n';
    await user.upload(screen.getByLabelText('BOM CSV'), new File([csv], 'courant.csv', { type: 'text/csv' }));
    await screen.findByText(/2 lines \(3 parts per board\)/);
    await user.clear(screen.getByLabelText('Boards to build'));
    await user.type(screen.getByLabelText('Boards to build'), '2');
    await user.click(screen.getByRole('button', { name: 'Import into project' }));
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 lines: 1 matched to stock, 2 short.');
    expect(stored().bom.map((item) => [item.value, item.quantity, item.status])).toEqual([['PCM5102A', 2, 'Need'], ['Jack', 4, 'Need']]);
    const shortTable = screen.getByRole('table', { name: 'Parts short across open BOMs' });
    expect(within(shortTable).getByText('PCM5102A')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Unassigned' })).toBeInTheDocument();
  });

  it('shows utilisation, timing and regressions for an FPGA design', async () => {
    seed({
      fpgaDesigns: [{ id: 'd', name: 'Courant core', device: 'XC7A35T', toolchain: 'Vivado', targetMhz: 100, capacity: { lut: 20800, ff: 41600, bram: 50, dsp: 90 }, notes: '' }],
      fpgaBuilds: [
        { id: 'b1', designId: 'd', date: '2026-11-01', lut: 9000, fmax: 125, slack: 0.4, simulation: 'Passing', notes: '' },
        { id: 'b2', designId: 'd', date: '2026-11-20', lut: 11700, ff: 13000, bram: 24, dsp: 72, fmax: 98, slack: -0.2, simulation: 'Failing', notes: '' },
      ],
    });
    render(<FpgaBuildsView />);
    await settle();
    expect(screen.getByText('Timing failed')).toBeInTheDocument();
    expect(screen.getByText('Sim failing')).toBeInTheDocument();
    expect(screen.getByText('56.3%')).toBeInTheDocument();
    expect(screen.getByText(/Fmax down 21.6% · LUTs up 30%/)).toBeInTheDocument();
  });

  it('routes all legacy electronics views into Electronics & Silicon and Bench Lab without duplicating parts in Life Inventory', () => {
    const views: ViewContribution[] = [];
    for (const plugin of [electronicsProjectsPlugin, electronicsPartsPlugin, electronicsLabPlugin]) void plugin.activate({ addView: (view: ViewContribution) => views.push(view) } as never);
    expect(views.map((view) => view.id)).toEqual(['electronics-projects', 'electronics-boards', 'electronics-parts', 'electronics-orders', 'electronics-lab', 'electronics-fpga']);
    expect(views.map((view) => placedMode(view))).toEqual([null, null, null, null, null, null]);
    expect(movedViewPath('electronics-projects', '')).toBe('hw-system?lens=projects');
    expect(movedViewPath('electronics-boards', '')).toBe('hw-boards?lens=log');
    expect(movedViewPath('electronics-parts', '')).toBe('bench-stock?lens=parts');
    expect(movedViewPath('electronics-orders', '')).toBe('bench-stock?lens=orders');
    expect(movedViewPath('group-electronics-parts', '')).toBe('bench-stock?lens=parts');
    expect(movedViewPath('electronics-fpga', '')).toBe('hw-fpga?lens=builds');
    expect(movedViewPath('hobby-hardware-design', '')).toBe('hw-rtl?lens=designs');
    expect(placedMode({ id: 'hobby-audio-dsp', mode: 'hobby-stack-audio' } as ViewContribution)).toBeNull();
    expect(movedViewPath('electronics-lab', '?q=1')).toBe('bench-bringup?q=1&lens=log');
    expect(movedViewPath('hobby-audio-dsp', '')).toBe('bench-dsp?lens=workbench');
    expect(movedViewPath('group-hardware-lab', '')).toBe('group-electronics-silicon');
  });
});
