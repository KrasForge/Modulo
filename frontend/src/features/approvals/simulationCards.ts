import { PNG, reviewStore, type Review, type StoredRecord } from './reviewStore';

/**
 * Simulations that failed in Chora, sent by tools/modulo_mcp/send_simulation_cards.py. They are records in the
 * owner's simulation-cards namespace. A decision is kept on the record; nothing else happens because of it.
 */
export const SIMULATION_CARD_NAMESPACE = 'simulation-cards';

export interface SimulatedRun { model: object; seed: number; parameters: Record<string, number>; tick: number; window_start: number; state_sha256: string; engine: string }
export interface SimulationCard extends Review {
  title: string;
  createdAt: string;
  card: {
    schema: 'chora.sim-card-v1'; kind: string; name: string; approved: boolean; reason: string; scope: string;
    summary: { label: string; value: string }[];
    run: SimulatedRun | null;
  };
  /** Removed with the decision; their digests stay in the card. `frame` is a chora.viewport-v1 in base64. */
  picture?: string;
  frame?: string;
}
export type StoredCard = StoredRecord<SimulationCard>;

/** A record that another program wrote into the namespace must not break the inbox. */
export function isPendingCard(record: StoredCard): boolean {
  const value = record.value as SimulationCard | null;
  const card = value?.card;
  const run = card?.run;
  return !record.deleted && value?.status === 'pending' && card?.schema === 'chora.sim-card-v1' && typeof card.approved === 'boolean'
    && Array.isArray(card.summary) && card.summary.every(line => typeof line?.label === 'string' && typeof line.value === 'string')
    && (run === null || (typeof run?.model === 'object' && run.model !== null && Number.isInteger(run.seed) && Number.isInteger(run.tick) && typeof run.state_sha256 === 'string'));
}

export const simulationCards = reviewStore<SimulationCard>(SIMULATION_CARD_NAMESPACE, isPendingCard, ['picture', 'frame']);

export const still = (value: SimulationCard): string | undefined => (typeof value.picture === 'string' && PNG.test(value.picture) ? value.picture : undefined);

export function frameOf(value: SimulationCard): ArrayBuffer | undefined {
  if (typeof value.frame !== 'string') return undefined;
  try { return Uint8Array.from(atob(value.frame), char => char.charCodeAt(0)).buffer; } catch { return undefined; }
}
