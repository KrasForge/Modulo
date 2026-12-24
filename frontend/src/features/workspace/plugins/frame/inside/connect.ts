import { Channel, type Handlers } from '../channel';
import type { Boot } from '../broker';

/** Waits for a port in answer to `hello`. The answer must come from the window that was asked. */
function portFrom(target: Window, hello: object, answer: string): Promise<MessagePort> {
  return new Promise((resolve) => {
    const receive = (event: MessageEvent) => {
      if (event.source !== target || (event.data as { type?: string } | null)?.type !== answer || !event.ports[0]) return;
      window.removeEventListener('message', receive);
      resolve(event.ports[0]);
    };
    window.addEventListener('message', receive);
    // The page has another origin than this frame; the message holds a ticket for this one frame and nothing else.
    target.postMessage(hello, '*');
  });
}

/** What Modulo tells the frame, whoever listens. */
export const heard: Handlers = {};
/** What the part that shows this frame tells it. */
export const asked: Handlers = {};

export let modulo: Channel;
export let embedder: Channel;
export let boot: Boot;

export async function connect(): Promise<void> {
  const ticket = window.location.hash.slice(1);
  const [host, parent] = await Promise.all([
    portFrom(window.top!, { type: 'modulo-plugin-hello', ticket }, 'modulo-plugin-port'),
    portFrom(window.parent, { type: 'modulo-plugin-parent', ticket }, 'modulo-plugin-props'),
  ]);
  modulo = new Channel(host, heard, true);
  embedder = new Channel(parent, asked, true);
  boot = await modulo.call<Boot>('boot');
}
