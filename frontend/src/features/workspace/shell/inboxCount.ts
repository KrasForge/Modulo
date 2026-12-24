import { useEffect, useState } from 'react';
import { INBOX_DECIDED, inboxCards } from '../../approvals/inboxCards';
import { webSocketService } from '../../../services/websocket';
import type { Lens } from '../plugins/modes';
import { useCaptures } from '../inbox/useCaptures';
import { useWaitingCaptures } from '../inbox/useWaitingCaptures';

const EVERY_MS = 60_000;

/** The one number at the inbox: the captures, and with the standard lens everything that waits for a decision. */
export function useInboxCount(lens: Lens): number {
  const { captures } = useCaptures();
  const waiting = useWaitingCaptures();
  const [gates, setGates] = useState(0);
  useEffect(() => {
    if (lens === 'off-hours') return setGates(0);
    const controller = new AbortController();
    const count = () => {
      if (document.visibilityState === 'hidden') return;
      // Without an answer the last number stays.
      void inboxCards.waiting(controller.signal).then((open) => { if (!controller.signal.aborted) setGates(open); }).catch(() => undefined);
    };
    count();
    const timer = window.setInterval(count, EVERY_MS);
    const stop = webSocketService.subscribePraxis((event) => { if (event.type.startsWith('effect.')) count(); });
    window.addEventListener(INBOX_DECIDED, count);
    document.addEventListener('visibilitychange', count);
    return () => { controller.abort(); clearInterval(timer); stop(); window.removeEventListener(INBOX_DECIDED, count); document.removeEventListener('visibilitychange', count); };
  }, [lens]);
  return captures.length + waiting.length + gates;
}
