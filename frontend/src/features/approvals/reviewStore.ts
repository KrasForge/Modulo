import { authenticatedRequest } from '../../services/authenticatedRequest';

/** An embedded PNG, never an address that the browser would fetch. */
export const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

/** What other programs put into the owner's plugin state for a decision in the inbox. */
export interface Review { status: 'pending' | 'accepted' | 'rejected'; reason?: string; decidedAt?: string }
export interface StoredRecord<T extends Review> { key: string; version: number; schemaId: string; schemaVersion: number; deleted?: boolean; value: T }

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(path, { ...init, headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (response.status === 409) throw new Error('This review was changed or decided elsewhere. Refresh to see it as it is now.');
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}

/** `dropped` are the large parts of a record that are not kept after the decision. */
export function reviewStore<T extends Review>(namespace: string, isPending: (record: StoredRecord<T>) => boolean, dropped: (keyof T)[]) {
  const root = `/api/workspaces/personal/plugin-state/${namespace}`;
  return {
    async pending(): Promise<StoredRecord<T>[]> {
      const found: StoredRecord<T>[] = [];
      let cursor: string | null | undefined;
      do {
        const query: string = new URLSearchParams({ limit: '20', ...(cursor ? { cursor } : {}) }).toString();
        const page: { records?: StoredRecord<T>[]; nextCursor?: string | null } = await call(`${root}?${query}`);
        found.push(...(page.records ?? []).filter(isPending));
        cursor = page.nextCursor;
      } while (cursor);
      return found;
    },
    decide(review: StoredRecord<T>, accepted: boolean, reason: string): Promise<StoredRecord<T>> {
      const value: T = { ...review.value, status: accepted ? 'accepted' : 'rejected', reason, decidedAt: new Date().toISOString() };
      dropped.forEach(name => delete value[name]);
      return call(`${root}/${encodeURIComponent(review.key)}`, {
        method: 'PUT',
        body: JSON.stringify({ expectedVersion: review.version, schemaId: review.schemaId, schemaVersion: review.schemaVersion, value }),
      });
    },
  };
}
