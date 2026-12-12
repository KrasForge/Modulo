import { describe, expect, it, vi } from 'vitest';
import { PraxisEventFeed } from '../praxisEventFeed';
import type { PraxisStreamEvent, PraxisStreamPage } from '../praxisApi';

const event = (id: number, cursor = id): PraxisStreamEvent => ({ id, processId: 'p-1', cursor, type: `step.${cursor}`, event: '{"n":1}' });

describe('PraxisEventFeed', () => {
  it('hands each outbox id to listeners once across replay, live pushes and reconnects', async () => {
    const pages: Record<number, PraxisStreamPage> = {
      0: { events: [event(1), event(2), event(3)], next: 2, complete: true },
      2: { events: [event(3), event(4), event(5)], next: 5, complete: true },
    };
    const fetchPage = vi.fn(async (after: number) => pages[after]);
    const feed = new PraxisEventFeed(fetchPage);
    const received: number[] = [];
    feed.subscribe(e => received.push(e.id));

    feed.push(event(2));                 // before the first connect's replay: delivered at once
    await feed.catchUp();
    feed.push(event(3));                 // a retried push of an id the replay already gave
    feed.push(event(4));                 // a new live event
    await feed.catchUp();                // reconnect: resumes from next=2, not from the highest id
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([0, 2]);
    expect(received).toEqual([2, 1, 3, 4, 5]);
  });

  it('holds live messages during a replay and releases them in id order without repeats', async () => {
    let release!: (page: PraxisStreamPage) => void;
    const feed = new PraxisEventFeed(() => new Promise(resolve => { release = resolve; }));
    const received: number[] = [];
    feed.subscribe(e => received.push(e.id));
    const catching = feed.catchUp();
    feed.push(event(9));
    feed.push(event(7));
    expect(received).toEqual([]);
    release({ events: [event(6), event(7)], next: 7, complete: true });
    await catching;
    expect(received).toEqual([6, 7, 9]);
  });

  it('pages until complete and parses replayed event bodies', async () => {
    const fetchPage = vi.fn(async (after: number): Promise<PraxisStreamPage> => after === 0
      ? { events: [event(1), event(2)], next: 2, complete: false }
      : { events: [event(3)], next: 2, complete: true });
    const feed = new PraxisEventFeed(fetchPage);
    const bodies: unknown[] = [];
    feed.subscribe(e => bodies.push(e.event));
    await feed.catchUp();
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([0, 2]);
    expect(bodies).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
  });

  it('a failed replay releases what it held and retries from the same cursor', async () => {
    const fetchPage = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ events: [event(1)], next: 1, complete: true });
    const feed = new PraxisEventFeed(fetchPage);
    const received: number[] = [];
    feed.subscribe(e => received.push(e.id));
    const failing = feed.catchUp();
    feed.push(event(4));
    await expect(failing).rejects.toThrow('offline');
    expect(received).toEqual([4]);
    await feed.catchUp();
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([0, 0]);
    expect(received).toEqual([4, 1]);
  });
});
