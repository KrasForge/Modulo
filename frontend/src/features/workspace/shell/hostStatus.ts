import { useEffect, useState } from 'react';
import { authenticatedRequest } from '../../../services/authenticatedRequest';

/** Load of the machine Modulo runs on (backend: com.modulo.health.HostController). */
export interface HostStatus {
  profile: string;
  processors: number;
  /** Average number of processes that want to run, over one minute; null where the system does not tell. */
  load: number | null;
  memoryTotalBytes: number;
  memoryAvailableBytes: number;
}

const isHost = (value: HostStatus | null): value is HostStatus =>
  typeof value?.profile === 'string' && typeof value.processors === 'number' && typeof value.memoryTotalBytes === 'number'
  && typeof value.memoryAvailableBytes === 'number' && (value.load === null || typeof value.load === 'number');

const EVERY_MS = 60_000;
export type HostTone = 'calm' | 'busy' | 'full';

/** Memory is what runs out first on a small host, then processors. */
export function hostTone(host: HostStatus): HostTone {
  const free = host.memoryTotalBytes > 0 ? host.memoryAvailableBytes / host.memoryTotalBytes : 1;
  const load = host.load === null || host.processors < 1 ? 0 : host.load / host.processors;
  if (free < 0.1 || load > 1.5) return 'full';
  return free < 0.25 || load > 0.8 ? 'busy' : 'calm';
}

const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
export const describeHost = (host: HostStatus): string =>
  `${gib(host.memoryAvailableBytes)} of ${gib(host.memoryTotalBytes)} memory free${host.load === null ? '' : `, load ${host.load.toFixed(1)} on ${host.processors} processors`}`;

/** Asks once a minute while the page is visible. Null until the first answer and after a failure. */
export function useHostStatus(): HostStatus | null {
  const [status, setStatus] = useState<HostStatus | null>(null);
  useEffect(() => {
    let closed = false;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      authenticatedRequest('/api/host').then((answer) => (answer.ok ? answer.json() as Promise<HostStatus> : null))
        .then((next) => { if (!closed) setStatus(isHost(next) ? next : null); }, () => { if (!closed) setStatus(null); });
    };
    ask();
    const timer = window.setInterval(ask, EVERY_MS);
    document.addEventListener('visibilitychange', ask);
    return () => { closed = true; clearInterval(timer); document.removeEventListener('visibilitychange', ask); };
  }, []);
  return status;
}

export const TONES: Record<HostTone, string> = { calm: 'bg-success', busy: 'bg-warning', full: 'bg-destructive' };
