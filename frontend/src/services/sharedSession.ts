/**
 * Values that several plugins share until the page is closed, such as an audit bundle that was opened from disk.
 * Plugins run in frames of their own, so a module variable would be seen by one of them only.
 */
const values = new Map<string, unknown>();
const listeners = new Set<(key: string) => void>();
let publish: ((key: string, value: unknown) => void) | undefined;

export const sharedValue = <T,>(key: string): T | undefined => values.get(key) as T | undefined;
export function setSharedValue(key: string, value: unknown): void {
  receiveSharedValue(key, value);
  publish?.(key, value);
}
/** Takes a value over that was set elsewhere. */
export function receiveSharedValue(key: string, value: unknown): void {
  values.set(key, value);
  for (const listener of listeners) listener(key);
}
export function subscribeShared(key: string, listener: () => void): () => void {
  const heard = (changed: string) => { if (changed === key) listener(); };
  listeners.add(heard);
  return () => { listeners.delete(heard); };
}
export function publishSharedWith(send: typeof publish): void { publish = send; }
