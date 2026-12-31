import { describe, expect, it } from 'vitest';
import { calibration, floorLife, leaderboard, nextSerial, protocolOf, regressions, yieldOf, type Bench } from '../bench';
import { small, wanted } from '../format';
import { buildable, wantedFor } from '../kitting';
import type { BenchRun, Evidence, Instrument, InstrumentCheck } from '../hwApi';

const run = (serial: string, result: BenchRun['result'], started_at: string): BenchRun => ({ run_id: serial + started_at, revision: 'A', serial, steps_json: [], result, notes: '', started_at });
const bench = (summary: Bench, created_at: string) => ({ evidence_id: created_at, block_id: null, revision: 'A', kind: 'dsp', name: 'x.json', sha256: '', tool: '', result: 'none', summary, created_at }) as Evidence<Bench>;

describe('bring-up', () => {
  it('counts a board once, by its newest run, and its first try for the first-pass yield', () => {
    expect(yieldOf([run('SN-002', 'pass', '2'), run('SN-001', 'pass', '3'), run('SN-001', 'fail', '1')])).toMatchObject({ passed: 2, failed: 0, firstPass: 0.5 });
    expect(yieldOf([run('SN-001', 'open', '1')]).firstPass).toBeNull();
  });
  it('numbers the next board and starts it with an empty protocol', () => {
    expect(nextSerial([{ serial: 'SN-009' }, { serial: 'proto' }, { serial: 'SN-002' }])).toBe('SN-010');
    const [step] = protocolOf([{ ...run('SN-001', 'pass', '1'), steps_json: [{ kind: 'rail', name: '3V3', expected: 3.3, tolerance_pct: 3, unit: 'V', observed: 3.31, outcome: 'pass' }] }]);
    expect(step).toEqual({ kind: 'rail', name: '3V3', expected: 3.3, tolerance_pct: 3, unit: 'V', observed: null });
    expect(wanted(step)).toBe('3.3 V ± 3 %');
    // Shorts are ruled out before the board gets power.
    const kinds = protocolOf([]).map((one) => one.kind);
    expect(kinds.indexOf('shorts')).toBeLessThan(kinds.indexOf('power'));
  });
});

describe('instruments and parts', () => {
  const meter: Instrument = { instrument_id: 'm', name: 'DMM', kind: 'multimeter', serial: '', interval_days: 365, notes: '' };
  const check = (checked_on: string, passed = true, kind: InstrumentCheck['kind'] = 'calibration'): InstrumentCheck => ({ check_id: checked_on, instrument_id: 'm', checked_on, kind, passed, note: '' });
  it('trusts an instrument only while its calibration is valid', () => {
    expect(calibration(meter, [], '2026-12-31').state).toBe('fail');
    expect(calibration(meter, [check('2026-06-01')], '2026-12-31')).toMatchObject({ state: 'pass', dueOn: '2027-06-01' });
    expect(calibration(meter, [check('2026-01-10')], '2026-12-31')).toMatchObject({ state: 'warn', text: 'Valid for 10 days' });
    expect(calibration(meter, [check('2025-12-30')], '2026-12-31')).toMatchObject({ state: 'fail', text: 'Overdue by 1 day' });
    expect(calibration(meter, [check('2026-06-01'), check('2026-07-01', false)], '2026-12-31').state).toBe('fail');
    expect(calibration(meter, [check('2026-12-01', true, 'bake')], '2026-12-31').text).toBe('Never checked');
  });
  it('knows how long a moisture-sensitive part may lie open', () => {
    const opened = new Date('2026-12-01T00:00:00').getTime();
    expect(floorLife('3', '2026-12-01', opened + 100 * 3_600_000)).toEqual({ state: 'pass', text: '2 days left' });
    expect(floorLife('3', '2026-12-01', opened + 169 * 3_600_000).state).toBe('fail');
    expect(floorLife('6', '2026-12-01', opened).state).toBe('fail');
    expect(floorLife('1', '2020-01-01', opened).state).toBe('pass');
  });
  it('shares the stock of a part between the lines that need it', () => {
    const line = (partId: string | null, quantity: number) => ({ references: [], wanted: '', quantity, partId, part: null, location: null, by: null, inStock: quantity, missing: 0 }), stock = new Map([['r', 20], ['c', 9]]);
    expect(buildable([line('r', 8), line('r', 4), line('c', 2)], 2, stock)).toBe(3);
    expect(buildable([line('r', 4), line(null, 1)], 1, stock)).toBe(0);
    expect(wantedFor([{ references: ['R1', 'R2'], quantity: 2, value: '10k', footprint: '', manufacturer: '', mpn: '', lifecycle: '', moq: '', msl: '', alternates: '' }], 3)).toEqual([{ references: ['R1', 'R2'], quantity: 6, value: '10k' }]);
  });
});

describe('benchmarks', () => {
  it('compares the newest run of a kernel on a board with the best before it', () => {
    const all = [bench({ kernel: 'fir', board: 'H7', cycles_per_sample: 100, snr_db: 100 }, '1'), bench({ kernel: 'fir', board: 'H7', cycles_per_sample: 110, snr_db: 99.5 }, '3'), bench({ kernel: 'fir', board: 'H7', cycles_per_sample: 104 }, '2'), bench({ kernel: 'fir', board: 'M4', cycles_per_sample: 300 }, '4')];
    expect(regressions(all)).toEqual([expect.objectContaining({ kernel: 'fir', board: 'H7', key: 'cycles_per_sample', before: 100, now: 110 })]);
    expect(regressions(all.filter((one) => one.created_at !== '3'))).toEqual([]);
    expect(leaderboard(all).map((one) => [one.board, one.best.cycles_per_sample])).toEqual([['H7', 100], ['M4', 300]]);
  });
  it('writes small values with a prefix', () => { expect(small(3.2e-6, 's')).toBe('3.2 µs'); expect(small(0, 's')).toBe('0 s'); });
});
