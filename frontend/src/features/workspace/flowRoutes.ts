// Where taking over a handoff leads: the target stage's view, prefilled from the handoff.
import { exploreRoute } from './explore';
import { STAGE_ENTRY, type Handoff } from './knowledgeFlow';

export function takeRoute(handoff: Handoff): string {
  const params = new URLSearchParams({ handoff: handoff.id });
  switch (handoff.to) {
    case 'Exploration': return `${exploreRoute(handoff.title, handoff.url)}&handoff=${encodeURIComponent(handoff.id)}`;
    default: return `${STAGE_ENTRY[handoff.to]}?${params}`;
  }
}
