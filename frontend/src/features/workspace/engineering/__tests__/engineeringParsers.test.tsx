import { describe, expect, it } from 'vitest';
import { SPEC_TEMPLATES, parseDspBenchmark, parseFpgaReport } from '../engineeringParsers';

describe('Engineering report parsers & domain templates', () => {
  it('parses Vivado utilization & timing summary reports', () => {
    const vivado = `
| Site Type        | Used   | Available | Util% |
| Slice LUTs*      | 11,700 | 20,800    | 56.25 |
| Slice Registers  | 13,000 | 41,600    | 31.25 |
| Block RAM Tile   | 24     | 50        | 48.00 |
| DSPs             | 72     | 90        | 80.00 |
WNS(ns): -0.214  Fmax: 98.4 MHz  commit: a1b2c3d4e5
`;
    expect(parseFpgaReport(vivado)).toEqual({
      lut: 11700,
      ff: 13000,
      bram: 24,
      dsp: 72,
      fmax: 98.4,
      slack: -0.214,
      commit: 'a1b2c3d4e5',
    });
  });

  it('parses nextpnr / Yosys utilization and Max frequency lines', () => {
    const nextpnr = `
Info: Device utilisation:
Info:            ICESTORM_LC:  2841/ 5280    53%
Info:           ICESTORM_RAM:    12/   30    40%
Info:           ICESTORM_DSP:     4/    8    50%
Info: Max frequency for clock 'clk_sys$SB_GB': 64.25 MHz (PASS at 48.00 MHz)
slack=1.42ns
`;
    expect(parseFpgaReport(nextpnr)).toMatchObject({
      lut: 2841,
      bram: 12,
      dsp: 4,
      fmax: 64.25,
      slack: 1.42,
    });
  });

  it('parses freeform and JSON audio DSP profiler outputs', () => {
    expect(
      parseDspBenchmark('biquad_x8: 48000Hz blk=64 14.2 cyc/smp 18.5% CPU 1.33ms commit=deadbeef'),
    ).toEqual({
      kernel: 'biquad_x8',
      sampleRate: '48000',
      blockSize: '64',
      cyclesPerSample: '14.2',
      cpu: '18.5',
      latencyMs: '1.33',
      commit: 'deadbeef',
    });

    expect(
      parseDspBenchmark(
        JSON.stringify({ kernel: 'FDTD_2D', sr: 96000, block: 128, cps: 22.4, cpu: 41.2, latencyMs: 1.33 }),
      ),
    ).toMatchObject({
      kernel: 'FDTD_2D',
      sampleRate: '96000',
      blockSize: '128',
      cyclesPerSample: '22.4',
      cpu: '41.2',
      latencyMs: '1.33',
    });
  });

  it('provides starter templates for all three software/systems/security spec studios', () => {
    expect(SPEC_TEMPLATES['hobby-full-stack'].length).toBeGreaterThanOrEqual(3);
    expect(SPEC_TEMPLATES['hobby-low-level'].length).toBeGreaterThanOrEqual(2);
    expect(SPEC_TEMPLATES['hobby-security-research'].length).toBeGreaterThanOrEqual(2);
  });
});
