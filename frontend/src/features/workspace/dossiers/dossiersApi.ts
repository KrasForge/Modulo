import { authenticatedRequest } from '../../../services/authenticatedRequest';

export type DossierKind = 'noesis-report-export-v1' | 'noesis.evidence-bundle-v1' | 'metron.wap-receipt-v1' | 'modulo.metron-table-v1' | 'logos.receipt-v1';
export interface Dossier {
  sha256: string; kind: DossierKind; series: string; revision: number | null; title: string; madeAt: string | null;
  /** `unchecked`: only whoever has the key of the sender can check it. */
  integrity: 'digest' | 'unchecked'; createdAt: string;
}
export interface DossierList { items: Dossier[]; sources: { noesis: boolean; metron: boolean } }
export interface MetronTable { asset: string; title: string; namespace: string; current: { recorded_at: string; rows: number } | null }

const MESSAGES: Record<string, string> = {
  DossierInvalid: 'This is no dossier or receipt that Modulo knows, or it was changed after it was issued.',
  DossierTooLarge: 'The document is too large to be kept.',
  DossierNotFound: 'This document is not here any more.',
  DossierNameMissing: 'Enter what to fetch.',
  DossierSourceNotAvailable: 'Only the account that is set up as reviewer can fetch this.',
  DossierRefused: 'It was refused. Check the names, and whether Modulo may read it.',
  DossierSourceUnavailable: 'The other system cannot be reached. Try again later.',
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedRequest(`/api/dossiers${path}`, init);
  if (!response.ok) {
    const { code, detail } = await response.json().catch(() => ({})) as { code?: string; detail?: string };
    throw new Error((MESSAGES[code ?? ''] ?? 'The dossiers could not be loaded. Try again.') + (code === 'DossierInvalid' && detail ? ` (${detail})` : ''));
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
const post = (body: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

export const dossiersApi = {
  list: () => call<Partial<DossierList>>('').then(({ items = [], sources }): DossierList => ({ items, sources: { noesis: Boolean(sources?.noesis), metron: Boolean(sources?.metron) } })),
  body: (sha256: string) => call<unknown>(`/${sha256}`),
  keep: (document: string) => call<Dossier>('', post(document)),
  remove: (sha256: string) => call<void>(`/${sha256}`, { method: 'DELETE' }),
  report: (namespace: string, reportId: string) => call<Dossier>('/noesis', post(JSON.stringify({ namespace, reportId }))),
  tables: () => call<{ tables: MetronTable[] }>('/metron').then((found) => found.tables),
  table: (asset: string) => call<Dossier>('/metron', post(JSON.stringify({ asset }))),
};

/** The newest one of the same series, which may be the one that was given. */
export const newestOf = (items: readonly Dossier[], kind: string, series: string): Dossier | undefined =>
  items.filter((one) => one.kind === kind && one.series === series)
    .sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0) || (b.madeAt ?? b.createdAt).localeCompare(a.madeAt ?? a.createdAt))[0];
