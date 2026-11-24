import { describe, expect, it } from 'vitest';
import { emptyElectronicsData, parseElectronicsData, type ElectronicsData, type ElectronicsPart } from '../electronicsWorkbench';
import {
  boardRevisions,
  cartCsv,
  checklistDone,
  importKicadBom,
  latestBuildCheck,
  markCartOrdered,
  matchPart,
  newBoardRevision,
  nextRevision,
  openErrata,
  parseKicadBom,
  projectCost,
  removeDesign,
  shortages,
  spinRevision,
  timingMet,
  utilisation,
  vendorCarts,
} from '../electronicsOps';

const part = (overrides: Partial<ElectronicsPart>): ElectronicsPart => ({ id: 'p', name: '10k', category: 'Resistor', quantity: 0, reorderAt: 0, location: '', notes: '', ...overrides });
const withProject = (patch: Partial<ElectronicsData> = {}): ElectronicsData => ({
  ...emptyElectronicsData(),
  projects: [{ id: 'proj', title: 'Courant front-end', type: 'Module', status: 'PCB', revision: 'A', nextAction: '', definitionOfDone: '' }],
  ...patch,
});

describe('board revisions', () => {
  it('counts revisions on', () => {
    expect(nextRevision('A')).toBe('B');
    expect(nextRevision('Z')).toBe('AA');
    expect(nextRevision('AZ')).toBe('BA');
    expect(nextRevision('3')).toBe('4');
  });

  it('spins a new revision with a fresh checklist and unfixed errata carried over', () => {
    const a = newBoardRevision('Courant DAC', 'A', 'proj');
    a.errata = [{ id: 'e1', text: 'Swapped I2S BCLK/LRCK', bodge: true }, { id: 'e2', text: 'Wrong LED resistor', bodge: false, fixedIn: 'B' }];
    a.checklist = a.checklist.map((item) => ({ ...item, done: true }));
    a.status = 'Brought up';
    let data = withProject({ boards: [a] });
    expect(checklistDone(a)).toBe(true);
    expect(openErrata(data, 'Courant DAC').map((item) => item.id)).toEqual(['e1']);
    const spun = spinRevision(data, a.id);
    data = spun.data;
    expect(spun.revision).toMatchObject({ board: 'Courant DAC', revision: 'B', status: 'Design', projectId: 'proj', fab: 'JLCPCB' });
    expect(spun.revision!.errata.map((item) => item.text)).toEqual(['From rev A: Swapped I2S BCLK/LRCK']);
    expect(checklistDone(spun.revision!)).toBe(false);
    expect(boardRevisions(data, 'courant dac').map((item) => item.revision)).toEqual(['A', 'B']);
    // Spinning A again skips the taken letter.
    expect(spinRevision(data, a.id).revision!.revision).toBe('C');
  });
});

describe('KiCad BOM import', () => {
  const csv = [
    '"Reference","Value","Datasheet","Footprint","Qty","DNP","MPN"',
    '"R1,R2,R5","10k","~","Resistor_SMD:R_0603_1608Metric","3","","RC0603FR-0710KL"',
    '"C1 C2","100n","~","Capacitor_SMD:C_0603_1608Metric","2","",""',
    '"U1","PCM5102A","","Package_SO:TSSOP-20_4.4x6.5mm_P0.65mm","1","","PCM5102APWR"',
    '"R9","DNP_TEST","","Resistor_SMD:R_0603_1608Metric","1","DNP",""',
  ].join('\n');

  it('parses lines and skips do-not-populate parts', () => {
    const parsed = parseKicadBom(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines.map((line) => [line.references.join(' '), line.value, line.quantity, line.mpn])).toEqual([
      ['R1 R2 R5', '10k', 3, 'RC0603FR-0710KL'], ['C1 C2', '100n', 2, undefined], ['U1', 'PCM5102A', 1, 'PCM5102APWR'],
    ]);
    expect(parseKicadBom('a,b\n1,2').errors).toHaveLength(1);
  });

  it('matches stock by MPN or value and footprint, prices lines and finds shortages', () => {
    const parts = [
      part({ id: 'r10k', name: '10k', manufacturerPart: 'RC0603FR-0710KL', footprint: 'R_0603_1608Metric', quantity: 100, unitCost: 0.01 }),
      part({ id: 'c100n', name: '100n', footprint: 'Capacitor_SMD:C_0603_1608Metric', quantity: 5, unitCost: 0.02 }),
      part({ id: 'dac', name: 'PCM5102A', manufacturerPart: 'PCM5102APWR', quantity: 2, unitCost: 3.2 }),
    ];
    expect(matchPart(parts, { mpn: 'rc0603fr-0710kl', value: '', footprint: '' })?.id).toBe('r10k');
    let data = withProject({ parts, bom: [{ id: 'manual', projectId: 'proj', description: 'Knob', quantity: 1, status: 'Need' }] });
    const result = importKicadBom(data, 'proj', parseKicadBom(csv).lines, 5);
    data = result.data;
    expect([result.lines, result.matched, result.short]).toEqual([3, 3, 2]);
    expect(data.bom.find((item) => item.value === '10k')).toMatchObject({ quantity: 15, status: 'In stock', partId: 'r10k', unitPrice: 0.01 });
    expect(data.bom.find((item) => item.value === 'PCM5102A')).toMatchObject({ quantity: 5, status: 'Need' });
    expect(data.bom.some((item) => item.id === 'manual')).toBe(true);
    expect(projectCost(data, 'proj')).toEqual({ total: 16.35, unpriced: 1, lines: 4 });
    expect(shortages(data).map((item) => [item.description, item.needed, item.inStock, item.missing])).toEqual([['100n', 10, 5, 5], ['PCM5102A', 5, 2, 3], ['Knob', 1, 0, 1]]);
    // Re-importing replaces imported lines instead of duplicating them.
    expect(importKicadBom(data, 'proj', parseKicadBom(csv).lines, 1).data.bom).toHaveLength(4);
  });

  it('builds per-vendor carts with free-shipping progress and marks them ordered', () => {
    const data = withProject({
      parts: [part({ id: 'dac', name: 'PCM5102A', manufacturerPart: 'PCM5102APWR', quantity: 1, unitCost: 3.2 })],
      bom: [
        { id: 'b1', projectId: 'proj', partId: 'dac', description: 'PCM5102A', quantity: 5, status: 'Need', vendor: 'Mouser' },
        { id: 'b2', projectId: 'proj', description: 'Jack 3.5 mm', mpn: 'PJ-398SM', quantity: 4, status: 'Need', vendor: 'Mouser', unitPrice: 0.6 },
        { id: 'b3', projectId: 'proj', description: 'Standoffs', quantity: 4, status: 'Need' },
      ],
      vendors: [{ name: 'Mouser', freeShippingAt: 50 }],
    });
    const carts = vendorCarts(data);
    expect(carts.map((cart) => [cart.vendor, cart.subtotal, cart.toFreeShipping])).toEqual([['Mouser', 15.2, 34.8], ['Unassigned', 0, undefined]]);
    expect(carts[0].lines.map((line) => [line.mpn, line.quantity])).toEqual([['PJ-398SM', 4], ['PCM5102APWR', 4]]);
    expect(cartCsv(carts[0]).split('\n')[1]).toBe('PJ-398SM,4,Jack 3.5 mm,Courant front-end');
    const ordered = markCartOrdered(data, carts[0], 'M-123');
    expect(ordered.bom.filter((item) => item.status === 'Ordered').map((item) => [item.id, item.orderReference])).toEqual([['b1', 'M-123'], ['b2', 'M-123']]);
  });
});

describe('FPGA builds', () => {
  it('computes utilisation, timing and regressions between builds', () => {
    const design = { id: 'd', name: 'Courant core', device: 'XC7A35T', toolchain: 'Vivado' as const, targetMhz: 100, capacity: { lut: 20800, ff: 41600, bram: 50, dsp: 90 }, notes: '' };
    const data = withProject({
      fpgaDesigns: [design],
      fpgaBuilds: [
        { id: 'b1', designId: 'd', date: '2026-11-01', lut: 9000, ff: 12000, bram: 20, dsp: 40, fmax: 125, slack: 0.4, simulation: 'Passing', notes: '' },
        { id: 'b2', designId: 'd', date: '2026-11-20', lut: 11700, ff: 13000, bram: 24, dsp: 72, fmax: 98, slack: -0.2, simulation: 'Failing', notes: '' },
      ],
    });
    expect(utilisation(design, data.fpgaBuilds[1])).toEqual({ lut: 56.3, ff: 31.3, bram: 48, dsp: 80 });
    expect(timingMet(design, data.fpgaBuilds[0])).toBe(true);
    expect(timingMet(design, { ...data.fpgaBuilds[1], slack: undefined })).toBe(false);
    expect(latestBuildCheck(data, design)).toEqual({ met: false, fmaxDrop: 21.6, lutGrowth: 30 });
    expect(removeDesign(data, 'd').fpgaBuilds).toEqual([]);
  });
});

describe('storage', () => {
  it('keeps old records and fills the new collections', () => {
    const parsed = parseElectronicsData({ projects: [], parts: [], bom: [{ id: 'x', projectId: 'p', description: 'R', quantity: 2, references: ['R1', 2], unitPrice: '0.5' }], lab: [] });
    expect(parsed.boards).toEqual([]);
    expect(parsed.vendors.map((vendor) => vendor.name)).toEqual(['Reichelt', 'Mouser', 'DigiKey', 'LCSC']);
    expect(parsed.bom[0]).toMatchObject({ references: ['R1'], unitPrice: 0.5 });
    const board = newBoardRevision('X');
    expect(parseElectronicsData(JSON.parse(JSON.stringify({ ...emptyElectronicsData(), boards: [board] }))).boards[0]).toEqual(board);
  });
});
