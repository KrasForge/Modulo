import { connect, type Client, type Shaders } from '@/vendor/chora';

export interface Simulator { client: Client; shaders: Shaders }

let running: Promise<Simulator> | undefined;

/**
 * Chora's engine in one worker for the whole page. It starts with the first picture, and again after a failure.
 * Plugins run in frames without an origin and without a network, which can load neither a worker nor the module from an
 * address. Both therefore come as scripts of their own, that are loaded here and nowhere else.
 */
export function simulator(): Promise<Simulator> {
  running ??= (async () => {
    const [{ default: EngineWorker }, { default: address }] = await Promise.all([import('./engineWorker?worker&inline'), import('@/vendor/chora/chora.wasm?url&inline')]);
    const text = atob(address.slice(address.indexOf(',') + 1));
    const module = Uint8Array.from(text, (one) => one.charCodeAt(0)).buffer;
    const worker = new EngineWorker();
    worker.postMessage({ module }, [module]);
    const client = await connect(worker, 'chora.wasm');
    return { client, shaders: await client.shaders() };
  })().catch((error: unknown) => {
    running = undefined;
    throw error;
  });
  return running;
}

export const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Why there can be no picture here, or nothing. */
export function noCanvas(): string | undefined {
  if (typeof WebAssembly !== 'object') return 'this browser runs no WebAssembly';
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'this browser has no WebGL2';
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return undefined;
}
