import { useCallback, useEffect, useRef, useState } from 'react';
import { webSocketService } from '../../../services/websocket';

const EVERY_MS = 15_000;

/** Asks again now and then while the page is seen, and when a run reports something. An answer that failed keeps the last one. */
export function useLive<T>(ask: () => Promise<T>): { value: T | null; error: string; again: () => Promise<void> } {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(ask);
  latest.current = ask;
  const shown = useRef(false);
  const again = useCallback(async () => {
    try {
      const found = await latest.current();
      if (shown.current) { setValue(found); setError(''); }
    } catch (reason) {
      if (shown.current) setError(reason instanceof Error ? reason.message : 'Not available right now.');
    }
  }, []);
  useEffect(() => {
    shown.current = true;
    void again();
    const look = () => { if (document.visibilityState !== 'hidden') void again(); };
    const timer = window.setInterval(look, EVERY_MS);
    const stop = webSocketService.subscribePraxis((event) => { if (/^(process|graph)\./.test(event.type)) look(); });
    document.addEventListener('visibilitychange', look);
    return () => { shown.current = false; clearInterval(timer); stop(); document.removeEventListener('visibilitychange', look); };
  }, [again]);
  return { value, error, again };
}
