import { describe, expect, it } from 'vitest';
import { AndroidDeviceDocuments } from '../deviceDocuments';

/** Refuses what ModuloStateCachePlugin.java refuses. */
function nativeCache() {
  const rows = new Map<string, string>();
  return {
    load: async ({ partition }: { partition: string }) => ({ snapshot: rows.get(partition) ?? null }),
    save: async ({ partition, snapshot }: { partition: string; snapshot: string }) => {
      const parsed = JSON.parse(snapshot) as { partition?: string; format?: number };
      if (parsed.partition !== partition || parsed.format !== 1) throw new Error('Plugin state cache is malformed.');
      rows.set(partition, snapshot);
    },
  };
}

describe('documents of the Android app', () => {
  it('are accepted by the native cache, and removed again', async () => {
    const documents = new AndroidDeviceDocuments(nativeCache());
    await documents.set('draft', { title: 'A' });
    expect(await documents.get('draft')).toEqual({ title: 'A' });
    expect(await documents.removeIfEqual('draft', { title: 'B' })).toBe(false);
    expect(await documents.removeIfEqual('draft', { title: 'A' })).toBe(true);
    expect(await documents.get('draft')).toBeUndefined();
  });
});
