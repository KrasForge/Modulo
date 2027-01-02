import { afterEach, describe, expect, it, vi } from 'vitest';
import { orderedDeviceWriter } from '../deviceDocumentWriter';
import { setDeviceDocuments, type DeviceDocuments } from '../deviceDocuments';

afterEach(() => { setDeviceDocuments(undefined); vi.restoreAllMocks(); });

describe('ordered device writer', () => {
  it('keeps the last value when an earlier write is slow, and goes on after a failed one', async () => {
    const stored: unknown[] = [];
    const delays = [20, 0, 0];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setDeviceDocuments({
      set: async (_key: string, value: unknown) => {
        await new Promise((resolve) => setTimeout(resolve, delays.shift()));
        if (value === 'fails') throw new Error('full');
        stored.push(value);
      },
    } as unknown as DeviceDocuments);
    const write = orderedDeviceWriter('preference.test');
    await Promise.all([write('first'), write('fails'), write('last')]);
    expect(stored).toEqual(['first', 'last']);
  });
});
