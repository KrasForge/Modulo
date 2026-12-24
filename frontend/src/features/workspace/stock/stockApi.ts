import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { ElectronicsData } from '../electronicsWorkbench';

export interface WantedLine { references: string[]; mpn?: string; value?: string; footprint?: string; quantity: number }
export interface CheckedLine {
  references: string[]; wanted: string; quantity: number; partId: string | null; part: string | null; location: string | null;
  by: 'mpn' | 'value' | null; inStock: number; missing: number;
}
export interface StockCheck { lines: CheckedLine[]; complete: boolean; checkedAt: string }
export interface Booking {
  id: string; purpose: string; bookedBy: string; createdAt: string; reversedAt: string | null;
  lines: { partId: string; part: string; quantity: number; left: number }[];
}

const MESSAGES: Record<string, string> = {
  StockTooLow: 'The stock changed since the check and no longer suffices for',
  StockPartGone: 'These parts are not in the stock any more',
  StockLinesInvalid: 'The list has a line without a part, or without a whole number of pieces.',
  StockBookingDiffers: 'This booking was already made with other parts.',
  StockBookingNotFound: 'This booking is not here any more.',
};

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await authenticatedRequest(`/api/stock${path}`, body === undefined ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    const { code = '', parts = [] } = await response.json().catch(() => ({})) as { code?: string; parts?: string[] };
    throw new Error(MESSAGES[code] ? `${MESSAGES[code]}${parts.length ? `: ${parts.join(', ')}` : ''}` : 'The stock could not be reached. Nothing is known to have changed; trying again is safe.');
  }
  return await response.json() as T;
}

export const stockApi = {
  check: (lines: WantedLine[]) => call<StockCheck>('/check', { lines }),
  bookings: () => call<Booking[]>('/bookings'),
  book: (id: string, lines: { partId: string; quantity: number }[], purpose: string) => call<Booking>('/bookings', { id, lines, purpose }),
  reverse: (id: string) => call<Booking>(`/bookings/${encodeURIComponent(id)}/reverse`, {}),
};

/** The parts list of a project as it was imported from KiCad or written by hand. */
export const projectLines = (data: ElectronicsData, projectId: string): WantedLine[] => data.bom
  .filter((item) => item.projectId === projectId && item.status !== 'Placed' && item.quantity > 0)
  .map((item) => {
    const part = data.parts.find((one) => one.id === item.partId);
    return { references: item.references ?? [], quantity: Math.ceil(item.quantity),
      mpn: item.mpn ?? part?.manufacturerPart, value: item.value ?? part?.name ?? item.description, footprint: item.footprint ?? part?.footprint };
  });

/** `morphe.bom-v1`. Parts that are made, not bought, are in no drawer. */
export function morpheLines(text: string): { project: string; lines: WantedLine[] } {
  let bom: { schema?: string; schema_id?: string; project?: string; revision?: string; lines?: Record<string, unknown>[] };
  try { bom = JSON.parse(text) as typeof bom; } catch { throw new Error('This is no parts list of Morphe (morphe.bom-v1).'); }
  if ((bom?.schema ?? bom?.schema_id) !== 'morphe.bom-v1' || !Array.isArray(bom.lines)) throw new Error('This is no parts list of Morphe (morphe.bom-v1).');
  const given = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  return {
    project: [bom.project, bom.revision].filter(Boolean).join(' '),
    lines: bom.lines.filter((line) => line.kind !== 'made').map((line) => ({
      references: Array.isArray(line.references) ? line.references.map(String) : [], quantity: Number(line.quantity),
      mpn: given(line.mpn), value: given(line.name), footprint: given(line.footprint),
    })),
  };
}

/** What a check found, as parts to take out. Only what is there; nothing is taken for a line that is short. */
export const picksOf = (check: StockCheck): { partId: string; quantity: number }[] =>
  check.lines.filter((line) => line.partId && line.missing === 0).map((line) => ({ partId: line.partId!, quantity: line.quantity }));
