import type { AgentProposal } from './agentProposals';
import { isPendingReview, type LayoutReview, type StoredReview } from './layoutReviews';
import { isPendingCard, type SimulationCard, type StoredCard } from './simulationCards';
import { request, type CardReceipt } from './inboxCards';

interface Review { kind: 'agent_proposal' | 'layout_review' | 'simulation_card'; id: string; artifactSha256: string; value: unknown }

/** What waits in Modulo itself (backend: com.modulo.inbox.LocalReviews): proposals of agents, pairs of layouts, failed simulations. */
export const localReviews = {
  async open(signal?: AbortSignal): Promise<{ proposals: AgentProposal[]; layouts: StoredReview[]; simulations: StoredCard[] }> {
    const { reviews } = await request<{ reviews: Review[] }>('/reviews', { signal });
    return {
      proposals: reviews.filter((one) => one.kind === 'agent_proposal').map((one) => ({ ...(one.value as AgentProposal), artifactSha256: one.artifactSha256 })),
      layouts: reviews.filter((one) => one.kind === 'layout_review').map((one) => ({ key: one.id, artifactSha256: one.artifactSha256, value: one.value as LayoutReview })).filter(isPendingReview),
      simulations: reviews.filter((one) => one.kind === 'simulation_card').map((one) => ({ key: one.id, artifactSha256: one.artifactSha256, value: one.value as SimulationCard })).filter(isPendingCard),
    };
  },
  /** `receipt` is null on a server without a signing key. */
  resolve: <T>(kind: Review['kind'], id: string, artifactSha256: string, approved: boolean, rationale: string) =>
    request<{ value: T; receipt: CardReceipt | null }>(`/reviews/${kind}/${encodeURIComponent(id)}/resolution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcome: approved ? 'APPROVED' : 'REJECTED', artifactSha256, rationale }),
    }),
};
