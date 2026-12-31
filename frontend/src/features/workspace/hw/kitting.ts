import type { CheckedLine, WantedLine } from '../stock/stockApi';

export interface BomLine { references: string[]; quantity: number; value: string; footprint: string; manufacturer: string; mpn: string; lifecycle: string; moq: string; msl: string; alternates: string }
export interface Bom { columns: string[]; lines: BomLine[] }

export const wantedFor = (lines: readonly BomLine[], boards: number): WantedLine[] => lines.map(({ references, mpn, value, footprint, quantity }) => ({ references, quantity: quantity * boards, ...(mpn && { mpn }), ...(value && { value }), ...(footprint && { footprint }) }));

/**
 * How many boards the bins allow, from a check for a number of boards. Lines with the same part share its stock.
 * A check names only what each line gets, so the stock comes from the parts themselves.
 */
export function buildable(lines: readonly CheckedLine[], boards: number, stock: ReadonlyMap<string, number>): number {
  const need = new Map<string, number>();
  for (const one of lines) {
    if (!one.partId) return 0;
    need.set(one.partId, (need.get(one.partId) ?? 0) + one.quantity / boards);
  }
  return need.size ? Math.min(...[...need].map(([part, each]) => Math.floor((stock.get(part) ?? 0) / each + 1e-9))) : 0;
}
