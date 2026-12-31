import type { AnalogChannel, Channel, EdgeChannel } from './hwApi';

/** Decoders for the buses on a board, from the edges of a logic analyser. Times are in seconds. */
export interface Frame { at: number; to: number; text: string; error?: string }
export type Line = Pick<EdgeChannel, 'first' | 'edges'>;
export const PROTOCOLS = { uart: 'UART', i2c: 'I²C', spi: 'SPI', i2s: 'I²S', can: 'CAN' } as const;
export type Protocol = keyof typeof PROTOCOLS;
/** The lines that a protocol needs, in the order of the decoder. */
export const LINES: Record<Protocol, readonly { name: string; optional?: boolean; match: RegExp }[]> = {
  uart: [{ name: 'Data', match: /tx|rx|uart/i }], i2c: [{ name: 'SCL', match: /scl/i }, { name: 'SDA', match: /sda/i }],
  spi: [{ name: 'Clock', match: /s?clk|sck/i }, { name: 'Data', match: /mosi|copi|miso|cipo|sdi|sdo/i }, { name: 'Chip select', match: /cs|ss|nss/i, optional: true }],
  i2s: [{ name: 'Bit clock', match: /bclk|bck|sck/i }, { name: 'Word select', match: /lrck?|lrclk|ws/i }, { name: 'Data', match: /sd|din|dout|data/i }], can: [{ name: 'CAN RX', match: /can/i }],
};
export interface Options { /** Bits per second, for UART and CAN. */ rate: number; /** 0 to 3, for SPI. */ mode: number; /** Bits of a sample, for I²S. */ width: number }
const MOST = 5000;
const hex = (value: number, digits = 2) => value.toString(16).toUpperCase().padStart(digits, '0');

/** How many edges lie at or before a moment. */
export function edgesBefore(edges: readonly number[], at: number): number {
  let low = 0, high = edges.length;
  while (low < high) { const middle = (low + high) >> 1; if (edges[middle] <= at) low = middle + 1; else high = middle; }
  return low;
}
export const levelAt = (line: Line, at: number): 0 | 1 => ((line.first + edgesBefore(line.edges, at)) % 2) as 0 | 1;
const rises = (line: Line, index: number) => (line.first + index) % 2 === 0;

export function uart(line: Line, rate: number, end: number): Frame[] {
  const bit = 1 / rate, found: Frame[] = [];
  for (let i = 0; i < line.edges.length && found.length < MOST; i += 1) {
    const start = line.edges[i];
    if (rises(line, i) || start + 9.5 * bit > end) continue;
    if (levelAt(line, start + bit / 2)) continue; // shorter than a start bit
    let value = 0;
    for (let n = 0; n < 8; n += 1) value |= levelAt(line, start + (1.5 + n) * bit) << n;
    const stop = levelAt(line, start + 9.5 * bit), sign = value >= 32 && value < 127 ? ` '${String.fromCharCode(value)}'` : '';
    found.push({ at: start, to: start + 10 * bit, text: `${hex(value)}${sign}`, ...(!stop && { error: 'No stop bit' }) });
    i = edgesBefore(line.edges, start + 9.5 * bit) - 1;
  }
  return found;
}

export function i2c(scl: Line, sda: Line): Frame[] {
  const found: Frame[] = [];
  const events = [...scl.edges.map((at, i) => ({ at, clock: true, up: rises(scl, i) })), ...sda.edges.map((at, i) => ({ at, clock: false, up: rises(sda, i) }))].sort((a, b) => a.at - b.at || Number(a.clock) - Number(b.clock));
  let bits: number[] = [], from = 0, first = true, open = false;
  for (const event of events) {
    if (found.length >= MOST) break;
    if (!event.clock) {
      // Data may change only while the clock is low. Otherwise it is a start or a stop.
      if (!levelAt(scl, event.at)) continue;
      if (bits.length > 1 && open) found.push({ at: from, to: event.at, text: `${bits.length} bits`, error: 'Ended inside a byte' });
      found.push({ at: event.at, to: event.at, text: event.up ? 'Stop' : open ? 'Repeated start' : 'Start' });
      open = !event.up; bits = []; first = true;
    } else if (event.up && open) {
      if (!bits.length) from = event.at;
      bits.push(levelAt(sda, event.at));
      if (bits.length < 9) continue;
      const value = bits.slice(0, 8).reduce((sum, one) => sum * 2 + one, 0), ack = bits[8] === 0;
      found.push({ at: from, to: event.at, text: `${first ? `${value & 1 ? 'Read' : 'Write'} 0x${hex(value >> 1)}` : hex(value)} ${ack ? 'ACK' : 'NACK'}`, ...(first && !ack && { error: 'Nobody answered' }) });
      bits = []; first = false;
    }
  }
  return found;
}

/** The moments at which a clock samples. */
const samples = (clock: Line, onRise: boolean) => clock.edges.filter((_, i) => rises(clock, i) === onRise);

export function spi(clock: Line, data: Line, select: Line | undefined, mode: number): Frame[] {
  const found: Frame[] = [];
  let bits: number[] = [], from = 0, block = -1;
  const broken = (at: number) => { if (bits.length) found.push({ at: from, to: at, text: `${bits.length} bits`, error: 'Ended inside a byte' }); bits = []; };
  for (const at of samples(clock, mode === 0 || mode === 3)) {
    if (found.length >= MOST) break;
    const now = select ? edgesBefore(select.edges, at) : 0;
    if (now !== block) { broken(at); block = now; }
    if (select && levelAt(select, at)) continue;
    if (!bits.length) from = at;
    // An edge of the data at the same sample as the clock belongs to the next bit.
    bits.push(levelAt(data, at - 1e-12));
    if (bits.length === 8) { found.push({ at: from, to: at, text: hex(bits.reduce((sum, one) => sum * 2 + one, 0)) }); bits = []; }
  }
  return found;
}

/** Philips format: the word starts one clock after the word select changes. */
export function i2s(clock: Line, word: Line, data: Line, width: number): Frame[] {
  const found: Frame[] = [], at = samples(clock, true);
  let from = -1, side = -1;
  for (let i = 1; i < at.length && found.length < MOST; i += 1) {
    const now = levelAt(word, at[i]);
    if (now === levelAt(word, at[i - 1])) continue;
    if (from >= 0) {
      const bits = at.slice(from, i + 1), used = bits.slice(0, width);
      const value = used.reduce((sum, one) => sum * 2 + levelAt(data, one), 0), signed = used.length && levelAt(data, used[0]) ? value - 2 ** used.length : value;
      found.push({ at: bits[0], to: bits[bits.length - 1], text: `${side ? 'R' : 'L'} ${signed}`, ...(bits.length < width && { error: `Only ${bits.length} bits` }) });
    }
    from = i + 1; side = now;
  }
  return found;
}

const crc15 = (bits: readonly number[]) => bits.reduce((crc, one) => { const flip = one ^ (crc >> 14) & 1; return ((crc << 1) & 0x7fff) ^ (flip ? 0x4599 : 0); }, 0);

export function can(line: Line, rate: number, end: number): Frame[] {
  const bit = 1 / rate, found: Frame[] = [];
  let free = -Infinity;
  for (let i = 0; i < line.edges.length && found.length < MOST; i += 1) {
    const start = line.edges[i];
    if (rises(line, i) || start < free) continue;
    // A frame starts after the bus was idle.
    if (i > 0 && start - line.edges[i - 1] < 6.5 * bit) continue;
    let zero = start, n = 0, same = 0, last = -1, stuffing: string | null = null;
    const bits: number[] = [];
    const next = (): number | null => {
      const at = zero + (n + 0.5) * bit;
      if (at > end) return null;
      // Each falling edge sets the phase again, as the receivers on the bus do.
      const k = edgesBefore(line.edges, at) - 1;
      if (k >= 0 && !rises(line, k) && at - line.edges[k] < bit) { zero = line.edges[k]; n = 0; }
      const value = levelAt(line, zero + (n + 0.5) * bit);
      n += 1;
      return value;
    };
    const take = (count: number): number[] | null => {
      const from = bits.length;
      while (bits.length < from + count) {
        const value = next();
        if (value === null) return null;
        if (same === 5) { if (value === last) { stuffing = 'Six equal bits'; return null; } same = 1; last = value; continue; }
        same = value === last ? same + 1 : 1; last = value; bits.push(value);
      }
      return bits.slice(from);
    };
    const number = (list: number[] | null) => (list ?? []).reduce((sum, one) => sum * 2 + one, 0);
    const head = take(14); // start, 11 bits of identifier, RTR, IDE
    if (!head) { if (stuffing) found.push({ at: start, to: zero + n * bit, text: 'Broken frame', error: stuffing }); continue; }
    let id = number(head.slice(1, 12)), remote = head[12] === 1;
    const long = head[13] === 1;
    if (long) { const rest = take(18), flags = take(2); if (!rest || !flags) continue; id = id * 2 ** 18 + number(rest); remote = flags[0] === 1; }
    if (!take(1)) continue;
    const size = Math.min(8, number(take(4))), data: number[] = [];
    let whole = true;
    for (let k = 0; !remote && k < size && whole; k += 1) { const one = take(8); if (one) data.push(number(one)); else whole = false; }
    const expected = crc15(bits), read = whole ? take(15) : null;
    // One more stuff bit may follow the checksum. Then its delimiter, and the acknowledgement of a receiver.
    if (read && same === 5) next();
    const delimiter = read ? next() : null, ack = read ? next() : null;
    free = zero + (n + 7) * bit;
    const error = stuffing ?? (!read ? 'Ended early' : number(read) !== expected ? 'Wrong checksum' : delimiter !== 1 ? 'No delimiter' : ack !== 0 ? 'Not acknowledged' : undefined);
    found.push({ at: start, to: zero + n * bit, text: `0x${hex(id, long ? 8 : 3)}${remote ? ' request' : ` [${size}] ${data.map((one) => hex(one)).join(' ')}`}`, ...(error && { error }) });
  }
  return found;
}

export function decode(protocol: Protocol, lines: readonly (Line | undefined)[], options: Options, end: number): Frame[] {
  const [a, b, c] = lines;
  if (!a || (!b && protocol !== 'uart' && protocol !== 'can') || (!c && protocol === 'i2s')) return [];
  switch (protocol) {
    case 'uart': return uart(a, options.rate, end);
    case 'can': return can(a, options.rate, end);
    case 'i2c': return i2c(a, b!);
    case 'spi': return spi(a, b!, c, options.mode);
    case 'i2s': return i2s(a, b!, c!, options.width);
  }
}

// -------------------------------------------------- bench against simulation

const valueAt = (channel: Channel, at: number): number => {
  if (channel.digital) return levelAt(channel, at);
  const { columns } = channel as AnalogChannel;
  let low = 0, high = columns.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (columns[middle][0] <= at) low = middle; else high = middle - 1; }
  const middleOf = (one: [number, number, number]) => (one[1] + one[2]) / 2, a = columns[low], b = columns[Math.min(low + 1, columns.length - 1)];
  return b[0] === a[0] || at <= a[0] ? middleOf(a) : middleOf(a) + ((middleOf(b) - middleOf(a)) * (at - a[0])) / (b[0] - a[0]);
};

export interface Comparison { /** Seconds by which the bench recording is later. */ shift: number; x: number[]; bench: number[]; simulated: number[]; /** Shares of the range of the simulation. */ rms: number; worst: number; worstAt: number }

/** Lays a recording over a simulation where they fit best, within a fifth of the shorter one, and measures what is left. */
export function compare(bench: { channel: Channel; length: number }, simulated: { channel: Channel; length: number }): Comparison | null {
  const POINTS = 400, length = Math.min(bench.length, simulated.length);
  if (!(length > 0)) return null;
  const error = (shift: number) => {
    const from = Math.max(0, -shift), to = Math.min(simulated.length, bench.length - shift), x: number[] = [], a: number[] = [], b: number[] = [];
    for (let i = 0; i < POINTS; i += 1) { const at = from + ((to - from) * (i + 0.5)) / POINTS; x.push(at); a.push(valueAt(bench.channel, at + shift)); b.push(valueAt(simulated.channel, at)); }
    return { x, a, b, sum: a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0) / POINTS };
  };
  let shift = 0, best = error(0).sum;
  for (let step = length / 100, around = 0, span = 20, round = 0; round < 4; round += 1, around = shift, step /= 10, span = 10) {
    for (let k = -span; k <= span; k += 1) { const now = error(around + k * step).sum; if (now < best - 1e-15) { best = now; shift = around + k * step; } }
  }
  const { x, a, b, sum } = error(shift), range = Math.max(...b) - Math.min(...b) || Math.max(1e-12, Math.abs(b[0]));
  const off = a.map((value, i) => Math.abs(value - b[i])), worst = Math.max(...off);
  return { shift, x, bench: a, simulated: b, rms: Math.sqrt(sum) / range, worst: worst / range, worstAt: x[off.indexOf(worst)] };
}
