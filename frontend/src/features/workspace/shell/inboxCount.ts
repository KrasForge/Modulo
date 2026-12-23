import { useEffect, useState } from 'react';
import { listApprovals } from '../../approvals/approvalService';
import { inboxCards } from '../../approvals/inboxCards';
import { webSocketService } from '../../../services/websocket';
import type { Lens } from '../plugins/modes';
import { useParaStore } from '../useParaStore';

const EVERY_MS = 60_000;

/** What waits in the inbox: captures, and with the standard lens the open gates. A source that fails counts nothing. */
export function useInboxCount(lens: Lens): number {
  const [para] = useParaStore();
  const [gates, setGates] = useState(0);
  useEffect(() => {
    if (lens === 'off-hours') return setGates(0);
    const controller = new AbortController();
    const count = () => {
      if (document.visibilityState === 'hidden') return;
      void Promise.allSettled([listApprovals('PENDING', 0, controller.signal), inboxCards.open(controller.signal)]).then(([approvals, cards]) => {
        if (controller.signal.aborted) return;
        setGates((approvals.status === 'fulfilled' ? approvals.value.length : 0) + (cards.status === 'fulfilled' ? cards.value.cards?.length ?? 0 : 0));
      });
    };
    count();
    const timer = window.setInterval(count, EVERY_MS);
    const stop = webSocketService.subscribePraxis((event) => { if (event.type.startsWith('effect.')) count(); });
    document.addEventListener('visibilitychange', count);
    return () => { controller.abort(); clearInterval(timer); stop(); document.removeEventListener('visibilitychange', count); };
  }, [lens]);
  return para.inbox.length + gates;
}
