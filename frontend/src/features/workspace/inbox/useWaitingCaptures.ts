import { useEffect, useReducer, useRef } from 'react';
import { usePlugins } from '../plugins/pluginsContext';
import { PARA_WORKSPACE_NAMESPACE } from '../useParaStore';
import { captureQueue, CAPTURES_EVENT, type WaitingCapture } from './captureQueue';
import { captureSteps } from './sendCaptures';

/** What this device still has to send. */
export function useWaitingCaptures(): WaitingCapture[] {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { window.addEventListener(CAPTURES_EVENT, draw); return () => window.removeEventListener(CAPTURES_EVENT, draw); }, []);
  return captureQueue().waiting;
}

const EVERY_MS = 60_000;

/** Sends the captures of this device: at the start, after each new one, when a connection is back, and once a minute. */
export function useSendCaptures(arrived: () => void): void {
  const { workspaceState, stateSessionKey } = usePlugins();
  const latest = useRef({ workspaceState, arrived });
  latest.current = { workspaceState, arrived };
  useEffect(() => {
    const queue = captureQueue();
    let closed = false;
    const steps = captureSteps(() => latest.current.workspaceState(PARA_WORKSPACE_NAMESPACE));
    const send = () => {
      if (closed || navigator.onLine === false || !queue.waiting.some((one) => !one.refused)) return;
      void queue.send(steps).then((count) => { if (count && !closed) latest.current.arrived(); }, () => undefined);
    };
    let known = 0;
    const changed = () => {
      // Only a new capture or a retry starts sending; its own progress does not.
      const open = queue.waiting.filter((one) => !one.refused).length;
      if (open > known) send();
      known = open;
    };
    window.addEventListener(CAPTURES_EVENT, changed);
    window.addEventListener('online', send);
    document.addEventListener('visibilitychange', send);
    const timer = window.setInterval(send, EVERY_MS);
    void queue.load().catch(() => undefined);
    return () => {
      closed = true;
      window.removeEventListener(CAPTURES_EVENT, changed);
      window.removeEventListener('online', send);
      document.removeEventListener('visibilitychange', send);
      clearInterval(timer);
    };
  }, [stateSessionKey]);
}
