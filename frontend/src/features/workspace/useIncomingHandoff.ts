// Taking over a handoff opens the target view with ?handoff=<id>. The view reads it once, prefills a
// new item from it, and marks the handoff done (with what it became) once that item is saved.
import { useState } from 'react';
import { useHandoffs } from './useHandoffs';
import type { Handoff } from './knowledgeFlow';

const clearParam = () => {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('handoff')) return;
  params.delete('handoff');
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
};

export function useIncomingHandoff() {
  const flow = useHandoffs();
  const [id] = useState(() => new URLSearchParams(window.location.search).get('handoff'));
  const [consumed, setConsumed] = useState(false);
  const handoff = id && !consumed ? flow.handoffs.find((item) => item.id === id) : undefined;
  return {
    /** The handoff to prefill from, until `consume` is called. */
    handoff,
    /** Stop offering it (the view has prefilled its draft) and tidy the URL. */
    consume: () => { setConsumed(true); clearParam(); },
    /** Record what the handoff became. */
    complete: (handoffId: string, outcome: string) => { void flow.update(handoffId, { status: 'done', outcome }).catch(() => undefined); },
  };
}

/** One line of provenance kept on the record a handoff became. */
export const flowFrom = (handoff: Handoff) => `${handoff.from}: ${handoff.title}`.slice(0, 500);
export const handoffText = (handoff: Handoff) => [handoff.note, handoff.selection, handoff.url].filter(Boolean).join('\n\n');
