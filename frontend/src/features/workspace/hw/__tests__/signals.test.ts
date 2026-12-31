import { describe, expect, it } from 'vitest';
import { can, compare, decode, i2c, i2s, spi, uart, type Line } from '../signals';

/** Edges of a line that holds each level for one step. */
function line(levels: number[], step: number, from = 0): Line {
  const edges: number[] = [];
  levels.forEach((one, i) => { if (i && one !== levels[i - 1]) edges.push(from + i * step); });
  return { first: levels[0] as 0 | 1, edges };
}
const bitsOf = (value: number, count: number) => Array.from({ length: count }, (_, i) => (value >> (count - 1 - i)) & 1);

describe('bus decoders', () => {
  it('reads UART, least significant bit first, and names a missing stop bit', () => {
    const byte = (value: number, stop = 1) => [0, ...bitsOf(value, 8).reverse(), stop];
    const bit = 1 / 115_200, one = line([1, 1, 1, ...byte(0x55), ...byte(0x41), 1, 1, 1, 1], bit);
    expect(uart(one, 115_200, 27 * bit).map((frame) => frame.text)).toEqual(["55 'U'", "41 'A'"]);
    expect(uart(line([1, 1, ...byte(0x41, 0), 1, 1, 1], bit), 115_200, 15 * bit)[0]).toMatchObject({ error: 'No stop bit' });
  });

  it('reads I²C with start, address, acknowledgement and stop', () => {
    const scl: number[] = [1, 1], sda: number[] = [1, 0];
    const send = (value: number, ack: number) => [...bitsOf(value, 8), ack].forEach((one) => { scl.push(0, 0, 1, 1); sda.push(sda[sda.length - 1], one, one, one); });
    send(0x48 << 1, 0); send(0x0f, 1);
    scl.push(0, 0, 1, 1); sda.push(sda[sda.length - 1], 0, 0, 1);
    expect(i2c(line(scl, 1e-6), line(sda, 1e-6)).map((frame) => frame.text)).toEqual(['Start', 'Write 0x48 ACK', '0F NACK', 'Stop']);
  });

  it('reads SPI in both phases, only while the chip is selected', () => {
    const clock: number[] = [0, 0], data: number[] = [0, 0], select: number[] = [1, 0];
    for (const one of bitsOf(0xa5, 8)) { clock.push(0, 1); data.push(one, one); select.push(0, 0); }
    clock.push(0, 0, 1, 0); data.push(0, 1, 1, 1); select.push(0, 1, 1, 1);
    expect(spi(line(clock, 1e-6), line(data, 1e-6), line(select, 1e-6), 0).map((frame) => frame.text)).toEqual(['A5']);
    const late: number[] = [0], shifted: number[] = [0];
    for (const one of bitsOf(0x3c, 8)) { late.push(1, 0); shifted.push(one, one); }
    expect(spi(line([...late, 0], 1e-6), line([...shifted, 0], 1e-6), undefined, 1).map((frame) => frame.text)).toEqual(['3C']);
  });

  it('reads I²S one clock after the word select, with a sign', () => {
    const clock: number[] = [], word: number[] = [], data: number[] = [];
    const words = [0, -2, 5, 7], raw = words.flatMap((one) => bitsOf(one & 0xffff, 16));
    // The word select changes one bit before its word begins.
    const side = words.flatMap((_, i) => Array.from({ length: 16 }, () => i % 2));
    raw.forEach((one, i) => { clock.push(0, 1); const next = side[i + 1] ?? 0; word.push(next, next); data.push(one, one); });
    expect(i2s(line(clock, 1e-7), line(word, 1e-7), line(data, 1e-7), 16).map((frame) => frame.text)).toEqual(['R -2', 'L 5', 'R 7']);
  });

  it('checks the checksum of a CAN frame and skips its stuff bits', () => {
    const frame = (id: number, bytes: number[], spoil = false) => {
      const bits = [0, ...bitsOf(id, 11), 0, 0, 0, ...bitsOf(bytes.length, 4), ...bytes.flatMap((one) => bitsOf(one, 8))];
      let crc = 0;
      for (const one of bits) crc = ((crc << 1) & 0x7fff) ^ ((one ^ (crc >> 14)) & 1 ? 0x4599 : 0);
      const all = [...bits, ...bitsOf(spoil ? crc ^ 1 : crc, 15)], sent: number[] = [];
      let same = 0, last = -1;
      for (const one of all) { sent.push(one); same = one === last ? same + 1 : 1; last = one; if (same === 5) { last = 1 - one; sent.push(last); same = 1; } }
      return [...sent, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    };
    const bit = 1 / 500_000, sent = [...Array(12).fill(1), ...frame(0x000, [0, 0xff]), ...frame(0x123, [0xde, 0xad])];
    expect(can(line(sent, bit), 500_000, sent.length * bit)).toMatchObject([{ text: '0x000 [2] 00 FF' }, { text: '0x123 [2] DE AD' }]);
    expect(can(line(sent, bit), 500_000, sent.length * bit).every((one) => !one.error)).toBe(true);
    const wrong = [...Array(12).fill(1), ...frame(0x123, [0xde, 0xad], true)];
    expect(can(line(wrong, bit), 500_000, wrong.length * bit)[0].error).toBe('Wrong checksum');
  });

  it('says nothing without the lines it needs', () => {
    expect(decode('i2c', [line([1, 0], 1), undefined], { rate: 1, mode: 0, width: 16 }, 2)).toEqual([]);
  });
});

describe('bench against simulation', () => {
  const sine = (shift: number, gain = 1) => ({ length: 0.01, channel: { name: 'v', digital: false as const, min: -1, max: 1, mean: 0, rms: 0.7, ripple: 2, columns: Array.from({ length: 500 }, (_, i) => { const at = i * 2e-5, v = gain * Math.sin(2 * Math.PI * 250 * (at - shift)); return [at, v, v] as [number, number, number]; }) } });
  it('finds the delay of the recording and measures what is left', () => {
    const same = compare(sine(3e-4), sine(0))!;
    expect(same.shift).toBeCloseTo(3e-4, 5);
    expect(same.rms).toBeLessThan(0.005);
    expect(compare(sine(0, 1.2), sine(0))!.rms).toBeCloseTo(0.0707, 2);
  });
});
