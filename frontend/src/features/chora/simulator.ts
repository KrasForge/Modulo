import wasmUrl from '@/vendor/chora/chora.wasm?url';
import { connect, type Client, type Shaders } from '@/vendor/chora';

export interface Simulator { client: Client; shaders: Shaders }

let running: Promise<Simulator> | undefined;

/** Chora's engine in one worker for the whole page. It starts with the first picture, and again after a failure. */
export function simulator(): Promise<Simulator> {
  running ??= (async () => {
    const worker = new Worker(new URL('../../vendor/chora/worker.js', import.meta.url), { type: 'module' });
    const client = await connect(worker, new URL(wasmUrl, window.location.href));
    return { client, shaders: await client.shaders() };
  })().catch((error: unknown) => {
    running = undefined;
    throw error;
  });
  return running;
}

export const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
