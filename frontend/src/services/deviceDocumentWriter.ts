import { deviceDocuments } from './deviceDocuments';

/**
 * Writes one device document in call order, so a slow earlier write never
 * lands on top of a later one. A failed write leaves the in-memory value in use.
 */
export function orderedDeviceWriter(key: string): (value: unknown) => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  return (value) => {
    last = last.then(() => deviceDocuments().set(key, value)).catch((error) => {
      console.error(`${key} could not be stored on this device:`, error);
    });
    return last;
  };
}
