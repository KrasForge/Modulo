import { describe, expect, it, vi } from 'vitest';
import { Channel, type Handlers } from '../channel';

function pair(left: Handlers, right: Handlers, hold = false) {
  const { port1, port2 } = new MessageChannel();
  return [new Channel(port1, left), new Channel(port2, right, hold)] as const;
}

describe('the channel between Modulo and a frame', () => {
  it('answers calls and passes on what went wrong', async () => {
    const [left, right] = pair({}, {
      add: (a: number, b: number) => a + b,
      fail: () => { throw Object.assign(new Error('no'), { name: 'NotGranted', what: 'notes' }); },
    });
    await expect(left.call('add', 2, 3)).resolves.toBe(5);
    await expect(left.call('fail')).rejects.toMatchObject({ message: 'no', name: 'NotGranted', what: 'notes' });
    await expect(left.call('toString')).rejects.toThrow('Unknown call: toString');
    left.close(); right.close();
  });

  it('turns functions into functions of the other side, also deep inside values', async () => {
    const heard: unknown[] = [];
    const [left, right] = pair({}, {
      subscribe: async (options: { on: { change: (value: string) => Promise<number> } }) => { heard.push(await options.on.change('hello')); return { stop: () => 'stopped' }; },
    });
    const answer = await left.call<{ stop: () => Promise<string> }>('subscribe', { on: { change: (value: string) => value.length } });
    expect(heard).toEqual([5]);
    await expect(answer.stop()).resolves.toBe('stopped');
    left.close(); right.close();
  });

  it('keeps calls until the other side is ready, in their order', async () => {
    const seen: number[] = [];
    const [left, right] = pair({}, { see: (n: number) => { seen.push(n); } }, true);
    const calls = [1, 2, 3].map((n) => left.call('see', n));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual([]);
    right.release();
    await Promise.all(calls);
    expect(seen).toEqual([1, 2, 3]);
    left.close(); right.close();
  });

  it('ends everything that waits when it is closed, and refuses the rest', async () => {
    const run = vi.fn();
    const [left, right] = pair({}, { never: () => new Promise(() => undefined), run });
    const waiting = left.call('never');
    left.close();
    await expect(waiting).rejects.toThrow('The plugin was stopped.');
    await expect(left.call('run')).rejects.toThrow('The plugin was stopped.');
    expect(run).not.toHaveBeenCalled();
    right.close();
  });
});
