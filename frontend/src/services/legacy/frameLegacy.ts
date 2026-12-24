/** For a frame of a plugin: data of old versions that belongs to it. Its own storage is empty and lasts as long as the frame. */
export function lendLegacyData(entries: [string, string][], removed: (key: string) => void): void {
  const storage = window.localStorage;
  for (const [key, value] of entries) storage.setItem(key, value);
  const remove = storage.removeItem.bind(storage);
  storage.removeItem = (key) => { remove(key); removed(key); };
}
