import { authenticatedRequest } from '../../../services/authenticatedRequest';

/** How old a table of Metron is (backend: LedgerService.Age). */
export interface TableAge {
  view: 'finance' | 'training'; asset: string; state: 'fresh' | 'stale' | 'undated' | 'none' | 'down';
  recordedAt: string | null; lagSeconds: number | null; maxLagSeconds: number | null;
}

/** Null if this account has no data in Metron, which is nothing to complain about. */
export async function tableAges(signal?: AbortSignal): Promise<TableAge[] | null> {
  const response = await authenticatedRequest('/api/ledger/ages', { signal, cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Metron cannot be asked.');
  const { tables } = await response.json() as { tables?: TableAge[] };
  return Array.isArray(tables) ? tables : [];
}

const UNITS: [number, string][] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute']];
export function duration(seconds: number): string {
  const [size, name] = UNITS.find(([length]) => seconds >= length) ?? [60, 'minute'], count = Math.max(1, Math.floor(seconds / size));
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

/** One sentence about a table, and whether it needs a look. */
export function ageText(age: TableAge, now = Date.now()): { text: string; warn: boolean } {
  if (age.state === 'down') return { text: 'Metron cannot be reached. What you enter here works without it.', warn: true };
  if (age.state === 'none') return { text: 'Metron has published nothing yet.', warn: false };
  const at = age.recordedAt ? Date.parse(age.recordedAt) : NaN;
  const written = Number.isNaN(at) ? 'at an unknown time' : `${duration((now - at) / 1000)} ago`;
  if (age.state === 'stale') return { warn: true,
    text: `Published ${written}, and out of date: the source was last read ${age.lagSeconds === null ? 'never' : `${duration(age.lagSeconds)} ago`}${age.maxLagSeconds === null ? '' : `, ${duration(age.maxLagSeconds)} is the limit`}.` };
  return { text: `Published ${written}${age.state === 'undated' ? '; Metron sets no limit for its age' : ''}.`, warn: false };
}
