import type { PraxisStreamEvent, PraxisStreamPage } from './praxisApi';

/**
 * Exactly-once view of the durable Praxis bridge for one signed-in session (MODULO-01).
 *
 * The server pushes outbox rows on /user/queue/praxis at least once and keeps them for replay.
 * After every (re)connect the feed replays what it may have missed; live messages that arrive
 * meanwhile are held and released in id order after the replay. Each outbox id is handed to
 * listeners once. State lives in memory only: a new session starts from the replay.
 */
export class PraxisEventFeed {
  private replayCursor = 0;
  private readonly seen = new Set<number>();
  private readonly order: number[] = [];
  private held: PraxisStreamEvent[] | null = null;
  private readonly listeners = new Set<(event: PraxisStreamEvent) => void>();

  constructor(private readonly fetchPage: (after: number) => Promise<PraxisStreamPage>,
              private readonly memory = 5000) {}

  subscribe(listener: (event: PraxisStreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A live message from the queue. */
  push(event: PraxisStreamEvent): void {
    if (this.held) this.held.push(event);
    else this.emit(event);
  }

  /** Call on every connect, after subscribing to the queue. Pages until the server is caught up. */
  async catchUp(): Promise<void> {
    if (this.held) return;
    this.held = [];
    try {
      let after = this.replayCursor;
      let next = this.replayCursor;
      for (;;) {
        const page = await this.fetchPage(after);
        page.events.forEach(event => this.emit(event));
        next = Math.max(next, page.next);
        if (page.complete || page.events.length === 0) break;
        after = page.events[page.events.length - 1].id;
      }
      // Only past the settle window: a late-committing lower id is fetched again next time.
      this.replayCursor = next;
    } finally {
      const held = this.held ?? [];
      this.held = null;
      held.sort((a, b) => a.id - b.id).forEach(event => this.emit(event));
    }
  }

  reset(): void {
    this.replayCursor = 0;
    this.seen.clear();
    this.order.length = 0;
    this.held = null;
  }

  private emit(event: PraxisStreamEvent): void {
    if (this.seen.has(event.id)) return;
    this.seen.add(event.id);
    this.order.push(event.id);
    if (this.order.length > this.memory) this.seen.delete(this.order.shift()!);
    const normalized = typeof event.event === 'string' ? { ...event, event: safeParse(event.event) } : event;
    this.listeners.forEach(listener => {
      try {
        listener(normalized);
      } catch (error) {
        console.error('Error in Praxis event listener:', error);
      }
    });
  }
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
