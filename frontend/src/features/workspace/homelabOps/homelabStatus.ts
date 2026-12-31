import { useCallback, useEffect, useState } from 'react';
import { authenticatedRequest } from '../../../services/authenticatedRequest';

/** What the host writes once a minute (Oikos, hosts/netcup-v1/homelab-status.py). A part that it could not read is null. */
export interface Pressure { avg10: number; avg60: number; avg300: number }
export interface HomelabSlice {
  name: string; present: boolean; memory_bytes?: number; memory_low_bytes?: number | null; memory_max_bytes?: number | null;
  oom_kills?: number; cpu_pressure?: Pressure; memory_pressure?: Pressure;
}
export interface HeavySolver { holder: string | null; waiting: number; samples_24h: number; held_24h: number; waited_24h: number; longest_queue_24h: number }
export interface HomelabService { name: string; state: string; detail?: string; restarts?: number; since?: string | null; memory_bytes?: number | null }
export interface Generation { number: number; at: string; digest: string; current: boolean; booted: boolean }
export interface PinnedInput { name: string; source: string; revision: string; at: string }
export interface Mesh { kind: string; online: boolean; peers: number; direct: number; networks: { name: string; status: string }[] }
export interface OpenPort { protocol: string; port: number; process: string | null; reachable: boolean }
export interface TetragonPolicy { name: string; enabled: boolean; enforces: boolean; events: Record<string, number>; hooks: string[] }
export interface CustodyDirectory { name: string; mode: string; owner: string; closed: boolean; is_directory: boolean }
export interface BaseBackup { id: string; at: string; complete: boolean; bytes: number }
export interface Backups { segments: number; newest_segment_at: string | null; bases: BaseBackup[]; bytes: number; growth: [string, number][]; last_pull_at: string | null }
export interface DrillReceipt {
  id: string; at: string; ok: boolean; error?: string; seconds: number; sha256: string; base?: string; base_sha256?: string;
  restored_to?: string | null; databases?: Record<string, { tables: number; bytes: number }>;
}
export interface HomelabStatus {
  schema: string; collected_at: string; host: string; kernel: string; up_seconds: number;
  slices: HomelabSlice[] | null; heavy_solver: HeavySolver | null; services: HomelabService[] | null; failed_units: string[] | null;
  generations: Generation[] | null; inputs: PinnedInput[] | null; mesh: Mesh | null; open_ports: OpenPort[] | null;
  tetragon: { version: string | null; policies: TetragonPolicy[] } | null; custody: CustodyDirectory[] | null;
  telemetry: { days: number; spans: number; violations: number } | null; backups: Backups | null;
  drills: { running: boolean; asked: boolean; receipts: DrillReceipt[] } | null;
}

const PROBLEMS: Record<string, string> = {
  homelab_not_connected: 'This server does not report its state to Modulo.',
  homelab_status_unreadable: 'The state of the server could not be read.',
  drill_request_failed: 'The server did not take the request for a drill.',
};

async function problem(answer: Response): Promise<string> {
  if (answer.status === 401 || answer.status === 403) return 'Only administrators can see the state of the server.';
  const said = await answer.json().catch(() => ({})) as { code?: string };
  return PROBLEMS[said.code ?? ''] ?? `The server answered with ${answer.status}.`;
}

export interface Homelab { status: HomelabStatus | null; error: string | null; drilling: boolean; stale: boolean; refresh: () => Promise<void>; askForDrill: () => Promise<void> }

const STALE_MS = 5 * 60_000;
export const isStale = (status: HomelabStatus, now = Date.now()) => now - Date.parse(status.collected_at) > STALE_MS;

export function useHomelab(): Homelab {
  const [status, setStatus] = useState<HomelabStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The host writes once a minute. Until its next report, only this knows that a drill was asked for.
  const [askedAfter, setAskedAfter] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const answer = await authenticatedRequest('/api/host/homelab', { headers: { Accept: 'application/json' } });
      if (!answer.ok) { setError(await problem(answer)); return; }
      setStatus(await answer.json() as HomelabStatus);
      setError(null);
    } catch {
      setError('Modulo cannot be reached right now.');
    }
  }, []);
  const drilling = Boolean(status?.drills?.running || status?.drills?.asked || (askedAfter !== null && status?.collected_at === askedAfter));
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, drilling ? 10_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [refresh, drilling]);
  const askForDrill = useCallback(async () => {
    const answer = await authenticatedRequest('/api/host/homelab/backup-drill', { method: 'POST' });
    if (!answer.ok) throw new Error(await problem(answer));
    setAskedAfter(status?.collected_at ?? null);
  }, [status?.collected_at]);
  return { status, error, drilling, stale: status !== null && isStale(status), refresh, askForDrill };
}

export function bytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let size = value, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(unit > 2 ? 1 : 0)} ${units[unit]}`;
}

export function ago(at: string | null | undefined, now = Date.now()): string {
  if (!at) return 'never';
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
}
