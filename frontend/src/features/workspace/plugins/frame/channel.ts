/**
 * Calls over a MessagePort. Values are structured clones; a function in the arguments, props or results becomes
 * a function on the other side that calls back and returns a promise. Messages keep their order, so a state
 * change that is posted before the answer to a call has arrived when the call resolves.
 */
type Wire =
  | { t: 'call'; id: number; name: string; args: unknown[] }
  | { t: 'back'; id: number; ok: true; value: unknown }
  | { t: 'back'; id: number; ok: false; error: { message: string; name: string; detail?: Record<string, unknown> } }
  | { t: 'invoke'; id: number; fn: number; args: unknown[] }
  | { t: 'drop'; fns: number[] };

export type Handlers = Record<string, (...args: never[]) => unknown>;
type Fn = (...args: unknown[]) => unknown;

const FUNCTION = '\u0000fn';
/** Anything else (Blob, ArrayBuffer, Date, Map, File) is left to structured clone. */
const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === null || prototype === Object.prototype;
};

export class Channel {
  private next = 0;
  private closed = false;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }>();
  private readonly functions = new Map<number, Fn>();
  private readonly ids = new WeakMap<Fn, number>();
  private readonly remote = new Map<number, WeakRef<Fn>>();
  private readonly gone = new FinalizationRegistry<number>((id) => {
    // Another function for the same id may have been made meanwhile.
    if (this.remote.get(id)?.deref()) return;
    this.remote.delete(id);
    this.post({ t: 'drop', fns: [id] });
  });

  /** The other side is gone although nobody closed the channel here: its process died or it loaded something else. */
  onLost?: () => void;

  /** Calls that came before this side could answer them. */
  private held?: Wire[];

  /** With `hold`, calls from the other side wait until `release`. Answers to calls of this side do not. */
  constructor(private readonly port: MessagePort, private readonly handlers: Handlers, hold = false) {
    if (hold) this.held = [];
    port.onmessage = (event: MessageEvent<Wire>) => { void this.receive(event.data); };
    // Not in every browser; without it the missing answers to `ping` tell.
    port.addEventListener('close', () => { if (!this.closed) { this.close(); this.onLost?.(); } });
  }

  release(): void {
    const held = this.held ?? [];
    this.held = undefined;
    for (const message of held) void this.receive(message);
  }

  call<T = unknown>(name: string, ...args: unknown[]): Promise<T> {
    return this.ask((id) => ({ t: 'call', id, name, args: args.map((one) => this.encode(one)) })) as Promise<T>;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.port.onmessage = null;
    this.port.close();
    for (const { reject } of this.waiting.values()) reject(new Error('The plugin was stopped.'));
    this.waiting.clear();
    this.functions.clear();
    this.remote.clear();
  }

  private ask(message: (id: number) => Wire): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('The plugin was stopped.'));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      try { this.port.postMessage(message(id)); } catch (error) { this.waiting.delete(id); reject(error); }
    });
  }

  private post(message: Wire): void {
    if (!this.closed) this.port.postMessage(message);
  }

  private async receive(message: Wire): Promise<void> {
    if (this.closed) return;
    if (message.t === 'call' && this.held) { this.held.push(message); return; }
    if (message.t === 'drop') {
      for (const id of message.fns) this.functions.delete(id);
      return;
    }
    if (message.t === 'back') {
      const waiting = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.ok) waiting?.resolve(this.decode(message.value));
      else waiting?.reject(Object.assign(new Error(message.error.message), message.error.detail, { name: message.error.name }));
      return;
    }
    try {
      const run = message.t === 'invoke' ? this.functions.get(message.fn)
        : Object.hasOwn(this.handlers, message.name) ? this.handlers[message.name] as Fn : undefined;
      if (!run) throw new Error(message.t === 'invoke' ? 'This function is no longer available.' : `Unknown call: ${message.name}`);
      const value = await run(...message.args.map((one) => this.decode(one)));
      this.post({ t: 'back', id: message.id, ok: true, value: this.encode(value) });
    } catch (error) {
      const { message: text, name } = error instanceof Error ? error : new Error(String(error));
      const detail = error instanceof Error ? Object.fromEntries(Object.entries(error).filter(([, one]) => typeof one !== 'function')) : undefined;
      try { this.post({ t: 'back', id: message.id, ok: false, error: { message: text, name, detail } }); }
      catch { this.post({ t: 'back', id: message.id, ok: false, error: { message: text, name } }); }
    }
  }

  private encode(value: unknown): unknown {
    if (typeof value === 'function') {
      const known = this.ids.get(value as Fn);
      const id = known ?? ++this.next;
      if (known === undefined) this.ids.set(value as Fn, id);
      this.functions.set(id, value as Fn);
      return { [FUNCTION]: id };
    }
    if (Array.isArray(value)) return value.some(needsWork) ? value.map((one) => this.encode(one)) : value;
    if (!isPlain(value) || !needsWork(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, this.encode(one)]));
  }

  private decode(value: unknown): unknown {
    if (Array.isArray(value)) return value.some(needsWork) ? value.map((one) => this.decode(one)) : value;
    if (!isPlain(value)) return value;
    const id = value[FUNCTION];
    if (typeof id === 'number') return this.functionOf(id);
    return needsWork(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, this.decode(one)])) : value;
  }

  private functionOf(fn: number): Fn {
    const known = this.remote.get(fn)?.deref();
    if (known) return known;
    const made: Fn = (...args) => this.ask((id) => ({ t: 'invoke', id, fn, args: args.map((one) => this.encode(one)) }));
    this.remote.set(fn, new WeakRef(made));
    this.gone.register(made, fn);
    return made;
  }
}

/** Notes and records can be thousands of plain objects; only those that hold a function are copied. */
function needsWork(value: unknown, depth = 0): boolean {
  if (typeof value === 'function') return true;
  if (depth > 6 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((one) => needsWork(one, depth + 1));
  return isPlain(value) && (FUNCTION in value || Object.values(value).some((one) => needsWork(one, depth + 1)));
}
