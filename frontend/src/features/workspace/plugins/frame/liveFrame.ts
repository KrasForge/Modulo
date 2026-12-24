import { Channel } from './channel';
import type { FrameAccessApi } from './frameAccess';
import { changes, flatten } from './surfaceProps';
import type { Surface } from './broker';
import { setFrameOverlays } from '../../../../services/androidLifecycle';
import { setPlaceKeepers, type InnerPlace, type PlaceKeeper } from '../../contexts/focusContexts';

const SANDBOX = 'allow-scripts allow-forms allow-downloads allow-modals';
/** A view that was left stays loaded this long, so that coming back is immediate. */
const KEEP_MS = 5 * 60_000;
const MOST_KEPT = 6;

/** One frame with its port. It outlives the component that shows it while it is kept. */
export class LiveFrame implements PlaceKeeper {
  readonly element: HTMLIFrameElement;
  channel?: Channel;
  sent = new Map<string, unknown>();
  props: Record<string, unknown> = {};
  place?: InnerPlace;
  ready = false;
  failure?: string;
  height?: number;
  timer?: ReturnType<typeof setTimeout>;
  onChange: () => void = () => undefined;
  private readonly ticket: Promise<string>;
  ended = false;
  lost = false;

  constructor(private readonly access: FrameAccessApi, readonly surface: Surface, title: string) {
    this.element = document.createElement('iframe');
    this.element.title = title;
    this.element.setAttribute('sandbox', SANDBOX);
    this.element.setAttribute('allow', `fullscreen${access.records(surface.plugin) ? '; microphone' : ''}`);
    this.element.dataset.plugin = surface.plugin;
    this.element.dataset.surface = surface.id;
    this.element.className = 'block size-full border-0 bg-transparent';
    places.set(this.element, this);
    window.addEventListener('message', this.hello);
    this.ticket = access.admit(surface);
    this.ticket.then((ticket) => { if (!this.ended) this.element.src = `/plugin-frame.html#${ticket}`; },
      (error: unknown) => this.fail(error instanceof Error ? error.message : String(error)));
  }

  private readonly hello = (event: MessageEvent) => {
    if (event.source !== this.element.contentWindow || (event.data as { type?: string } | null)?.type !== 'modulo-plugin-parent' || this.channel) return;
    const { port1, port2 } = new MessageChannel();
    this.channel = new Channel(port1, {
      prop: (path: string, args: unknown[]) => {
        const flat = flatten(this.props);
        const run = flat.get(path);
        if (typeof run !== 'function') throw new Error(`There is no function ${path}.`);
        return (run as (...args: unknown[]) => unknown)(...args);
      },
      ready: () => { this.ready = true; this.onChange(); },
      failed: (message: string) => this.fail(message),
      height: (height: number) => { this.height = height; this.onChange(); },
      place: (place: InnerPlace) => { this.place = place; },
      immersive: (on: boolean) => { this.immersive = on; this.onChange(); },
    });
    this.channel.onLost = () => { this.lost = true; this.onChange(); };
    this.element.contentWindow!.postMessage({ type: 'modulo-plugin-props' }, '*', [port2]);
    this.send();
  };
  immersive = false;

  private fail(message: string) { this.failure = message; this.onChange(); }

  update(props: Record<string, unknown>): void { this.props = props; this.send(); }
  private send(): void {
    if (!this.channel) return;
    const now = flatten(this.props);
    const update = changes(this.sent, now);
    this.sent = now;
    if (update.values.length || update.functions.length) void this.channel.call('props', update).catch(() => undefined);
  }

  restore(place: InnerPlace): void { void this.channel?.call('restore', place).catch(() => undefined); }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    window.removeEventListener('message', this.hello);
    this.channel?.close();
    this.element.remove();
    void this.ticket.then((ticket) => this.access.withdraw(ticket), () => undefined);
  }
}

const places = new WeakMap<Element, LiveFrame>();
setPlaceKeepers((element) => places.get(element));

/** Closes the topmost dialog or menu in the frames that are shown here. A frame that does not answer has none. */
export async function closeShownOverlay(): Promise<boolean> {
  for (const element of document.querySelectorAll('[data-plugin-slot] iframe')) {
    const channel = places.get(element)?.channel;
    if (!channel) continue;
    const late = new Promise<boolean>((resolve) => { setTimeout(resolve, 500, false); });
    if (await Promise.race([channel.call<boolean>('back').catch(() => false), late])) return true;
  }
  return false;
}
setFrameOverlays(closeShownOverlay);

/** Frames that nobody looks at. They move here without being loaded again, where the browser can do that. */
class Parking {
  private readonly kept = new Map<string, LiveFrame>();
  private lot?: HTMLElement;
  private place(): HTMLElement {
    if (!this.lot?.isConnected) {
      this.lot = Object.assign(document.createElement('div'), { hidden: true });
      this.lot.dataset.pluginParking = '';
      document.body.append(this.lot);
    }
    return this.lot;
  }
  put(key: string, frame: LiveFrame): void {
    const lot = this.place() as HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void };
    if (!lot.moveBefore || frame.ended || !frame.ready || frame.failure || frame.lost || this.kept.has(key)) return frame.end();
    lot.moveBefore(frame.element, null);
    frame.onChange = () => undefined;
    frame.timer = setTimeout(() => this.drop(key), KEEP_MS);
    this.kept.set(key, frame);
    if (this.kept.size > MOST_KEPT) this.drop(this.kept.keys().next().value!);
  }
  take(key: string): LiveFrame | undefined {
    const frame = this.kept.get(key);
    clearTimeout(frame?.timer);
    this.kept.delete(key);
    return frame;
  }
  private drop(key: string): void { this.take(key)?.end(); }
  /** Ends what belongs to plugins that may no longer run. */
  clear(gone: (plugin: string) => boolean = () => true): void {
    for (const [key, frame] of [...this.kept]) if (gone(frame.surface.plugin)) this.drop(key);
  }
}
export const parking = new Parking();
