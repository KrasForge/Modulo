import { describe, expect, it } from 'vitest';
import { addDays, bomRisks, daysBetween, frozen, odds, plan } from '../fab';
import type { Block, Evidence, GateReview, HwTask, Rtl } from '../hwApi';
import type { BomLine } from '../kitting';
import { meeting, newest, overlaps, rtlDsm, sheetsDsm, slower, treeOf, trendOf, type Timing } from '../system';
import { fever } from '../../swe/schedule';

const block = (id: string, more: Partial<Block> = {}): Block => ({ block_id: id, parent_id: null, code: id.toUpperCase(), name: id, block_kind: 'board', stage_gate: 'SRR', voltage_domain: '', clock_domain: '', rdl_or_sheet_path: '', pin_budget: null, address_base: null, address_size: null, clauses_json: [], tpm_budgets_json: [], ...more });
const task = (id: string, days: [number, number, number], more: Partial<HwTask> = {}): HwTask => ({ task_id: id, title: id, task_kind: 'work', optimistic_days: days[0], likely_days: days[1], pessimistic_days: days[2], done_on: null, ...more });
const link = (from: string, to: string, lag = 0) => ({ link_id: `${from}${to}`, predecessor_id: from, successor_id: to, relation_type: 'FS' as const, lag_days: lag });

describe('blocks', () => {
  it('puts parts below their parent and keeps a block whose parent is gone', () => {
    expect(treeOf([block('b10', { parent_id: 'a' }), block('b2', { parent_id: 'a' }), block('a'), block('z', { parent_id: 'gone' })]).map((one) => `${one.block.block_id}${one.depth}${one.leaf}`)).toEqual(['a0false', 'b21true', 'b101true', 'z0true']);
  });
  it('finds addresses that overlap, but not a part inside its parent', () => {
    const top = block('top', { address_base: 0x1000, address_size: 0x1000 }), one = block('one', { parent_id: 'top', address_base: 0x1000, address_size: 0x100 }), two = block('two', { parent_id: 'top', address_base: 0x10ff, address_size: 0x100 }), next = block('next', { address_base: 0x2000, address_size: 1 });
    expect(overlaps([top, one, two, next]).map((pair) => pair.map((each) => each.block_id))).toEqual([['one', 'two']]);
  });
});

describe('interfaces', () => {
  const blocks = [block('p', { rdl_or_sheet_path: 'Power', voltage_domain: '5V' }), block('l', { rdl_or_sheet_path: 'hw/panel.kicad_sch#Logic', voltage_domain: '3V3' }), block('i', { name: 'IO', voltage_domain: '3V3' })];
  const sheets = [{ name: '/Power/', components: 4 }, { name: '/Logic/', components: 9 }, { name: '/IO/', components: 2 }];
  it('marks a signal between two voltages, but no shared supply', () => {
    const dsm = sheetsDsm({ components: 15, nets: 3, sheets, shared: [{ net: 'GND', kind: 'power', sheets: ['/Power/', '/Logic/', '/IO/'] }, { net: 'PGOOD', kind: 'signal', sheets: ['/Power/', '/Logic/'] }, { net: 'SPI_CLK', kind: 'bus', sheets: ['/Logic/', '/IO/'] }] }, blocks);
    expect(meeting(dsm, 1, 0)).toMatchObject({ power: ['GND'], signal: ['PGOOD'], mismatch: '5V to 3V3' });
    expect(meeting(dsm, 1, 2)).toMatchObject({ bus: ['SPI_CLK'], mismatch: null });
    expect(meeting(dsm, 0, 2)).toMatchObject({ power: ['GND'], mismatch: null });
  });
  it('shows a clock crossing of the logic', () => {
    const rtl = { matrix: { top: 't', tops: ['t'], blocks: ['u_a', 'u_b'], modules: ['a', 'b'], clocks: ['clk_a', 'clk_b'], couplings: [{ a: 0, b: 1, kind: 'cdc', signals: ['req'] }] } } as Pick<Rtl, 'matrix'>;
    expect(rtlDsm(rtl, [])).toMatchObject({ names: ['u_a', 'u_b'], notes: ['a, clk_a', 'b, clk_b'] });
    expect(meeting(rtlDsm(rtl, []), 1, 0)?.cdc).toEqual(['req']);
  });
});

describe('reports over time', () => {
  const report = (id: string, at: string, mhz: number, name = 'top'): Evidence<Timing> => ({ evidence_id: id, block_id: null, revision: 'A', kind: 'timing', name, sha256: '', tool: 'nextpnr', result: 'pass', created_at: at, summary: { clocks: [{ name: 'clk', achieved_mhz: mhz }], paths: [], utilization: {} } });
  it('calls a clock slower only when it lost more than 5 %', () => {
    const all = [report('1', '2026-12-01', 100), report('2', '2026-12-02', 95), report('3', '2026-12-03', 94.9), report('x', '2026-12-01', 300, 'other')];
    expect(slower(all, all[0])).toEqual([]);
    expect(slower(all, all[1])).toEqual([]);
    expect(slower(all, all[2])).toEqual([{ clock: 'clk', before: 100, now: 94.9 }]);
    expect(newest(all).map((one) => one.evidence_id)).toEqual(['3', 'x']);
  });
  it('reads the trend of a budget from the gates that were passed', () => {
    const review = (revision: string, at: string, current: number | null) => ({ revision, gate: 'GERBER_FREEZE', decided_at: at, package_json: { budgets: [{ block_id: 's', metric: 'current_ma', current }] } }) as unknown as GateReview;
    expect(trendOf([review('B', '2026-12-09', 420), review('A', '2026-11-01', 480), review('C', '2026-12-10', null)], 's', 'current_ma')).toEqual([{ name: 'Rev A, GERBER FREEZE', value: 480 }, { name: 'Rev B, GERBER FREEZE', value: 420 }]);
  });
});

describe('fabrication', () => {
  const tasks = [task('layout', [4, 5, 6]), task('fab', [7, 10, 19], { task_kind: 'fab' }), task('parts', [2, 3, 10], { task_kind: 'distributor' }), task('solder', [1, 1, 1])];
  const links = [link('layout', 'fab'), link('layout', 'parts'), link('fab', 'solder'), link('parts', 'solder')];
  it('finds the critical path through a wait, and lets two suppliers work side by side', () => {
    const now = plan(tasks, links, 'cpm');
    expect(now.network.times.get('fab')!.critical).toBe(true);
    expect(now.network.times.get('parts')!.totalFloat).toBeCloseTo(7);
    expect(now.placement.start.get('parts')).toBe(now.placement.start.get('fab'));
    expect(now.placement.finish).toBeCloseTo(17);
  });
  it('puts a buffer after the parts that wait for nothing critical, and freezes the chain', () => {
    const now = plan(tasks, links, 'chain');
    expect(now.chain!.chain).toEqual(['layout', 'fab', 'solder']);
    expect(now.chain!.feeding[0]).toMatchObject({ after: 'parts', before: 'solder' });
    const kept = frozen(now, '2026-12-01');
    expect(kept.projectBuffer).toBeGreaterThan(0);
    expect(fever(kept, new Map([['layout', Date.parse('2026-12-06')]]), (at) => (at - Date.parse('2026-12-01')) / 86_400_000, Date.parse('2026-12-06')).at(-1)).toMatchObject({ consumed: 0 });
  });
  it('counts calendar days', () => {
    expect(addDays('2026-12-30', 2.1)).toBe('2027-01-02');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });
  it('simulates the end, the same each time', () => {
    const at = { start: '2026-12-01', today: '2026-12-01', promised: '2026-12-18' }, chance = odds(tasks, links, at)!;
    expect(chance.p50).toBeGreaterThan(16);
    expect(chance.p50).toBeLessThan(chance.p85);
    expect(chance.inTime).toBeGreaterThan(0.2);
    expect(chance.inTime).toBeLessThan(0.6);
    expect(chance.histogram.reduce((sum, one) => sum + one.value, 0)).toBeCloseTo(1);
    expect(odds(tasks, links, at)).toEqual(chance);
    expect(odds(tasks, [...links, link('solder', 'layout')], at)).toBeNull();
  });
  it('knows what is done and what day it is', () => {
    const dated = (dates: Record<string, string>) => tasks.map((one) => ({ ...one, done_on: dates[one.task_id] ?? null }));
    // The fab is still not back on day 30, so the promise of day 17 is gone.
    const late = odds(dated({ layout: '2026-12-06' }), links, { start: '2026-12-01', today: '2026-12-31', promised: '2026-12-18' })!;
    expect(late.inTime).toBe(0);
    expect(late.p50).toBeCloseTo(31);
    const over = odds(dated({ layout: '2026-12-06', fab: '2026-12-15', parts: '2026-12-10', solder: '2026-12-16' }), links, { start: '2026-12-01', today: '2026-12-31', promised: '2026-12-18' })!;
    expect([over.p50, over.p95, over.inTime]).toEqual([15, 15, 1]);
  });
});

describe('BOM risks', () => {
  const line = (more: Partial<BomLine>): BomLine => ({ references: ['U1'], quantity: 1, value: 'IC', footprint: '', manufacturer: '', mpn: 'X', distributor: '', sku: '', lifecycle: '', moq: '', msl: '', alternates: 'Y', ...more }) as BomLine;
  it('puts what stops the order first', () => {
    const risks = bomRisks([line({ moq: '3,000', alternates: '' }), line({ lifecycle: 'EOL', msl: 'MSL 3' }), line({ lifecycle: 'NRND', msl: '1' })], ['mpn', 'alternates', 'lifecycle', 'moq', 'msl'], 5);
    expect(risks.map((one) => one.text)).toEqual(['No longer made (EOL)', 'One source, no alternate', 'Smallest order is 3000, 5 needed', 'MSL 3: bake after the floor life', 'Not for new designs (NRND)']);
  });
  it('says nothing about a column that is not there', () => { expect(bomRisks([line({ mpn: '', alternates: '' })], [], 1)).toEqual([]); });
});
