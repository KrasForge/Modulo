/** Per-asset backup health, contract `modulo.homelab.backup-health.v1`, published by the paperless-sync agent. */
export const BACKUP_HEALTH_CONTRACT = 'modulo.homelab.backup-health.v1';
/** The agent writes at least hourly; a record older than this says nothing about the backups. */
const MAX_REPORT_AGE_MS = 3 * 3_600_000;

const INTEGRITY = ['ok', 'degraded', 'failed', 'unknown'] as const;
const RESTORE = ['passed', 'failed', 'not-run', 'unknown'] as const;

export interface BackupHealth {
  assetId: string;
  owner: string;
  observedAt: string;
  lastSuccess: string;
  capacityKiB: number;
  integrity: (typeof INTEGRITY)[number];
  failureState: string;
  restore: { status: (typeof RESTORE)[number]; observedAt: string; evidenceRef: string };
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const choice = <T extends string>(value: unknown, values: readonly T[], fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback;

export function parseBackupHealth(value: unknown): BackupHealth[] {
  const raw = object(value);
  if (raw.contract !== BACKUP_HEALTH_CONTRACT || !Array.isArray(raw.assets)) return [];
  return raw.assets.map(object).filter((item) => text(item.assetId) && text(item.observedAt)).map((item) => {
    const restore = object(item.lastRestoreTest);
    return {
      assetId: text(item.assetId),
      owner: text(item.owner),
      observedAt: text(item.observedAt),
      lastSuccess: text(item.lastSuccess),
      capacityKiB: Math.max(0, Number(item.capacityKiB) || 0),
      integrity: choice(item.integrity, INTEGRITY, 'unknown'),
      failureState: text(item.failureState) || 'unknown',
      restore: { status: choice(restore.status, RESTORE, 'unknown'), observedAt: text(restore.observedAt), evidenceRef: text(restore.evidenceRef) },
    };
  });
}

export function backupHealthState(health: BackupHealth, now = Date.now()): { healthy: boolean; label: string } {
  const observed = Date.parse(health.observedAt);
  if (!Number.isFinite(observed) || now - observed > MAX_REPORT_AGE_MS) return { healthy: false, label: 'Not reporting' };
  if (health.failureState !== 'none') return { healthy: false, label: health.failureState.replace(/-/g, ' ') };
  if (health.integrity !== 'ok') return { healthy: false, label: `integrity ${health.integrity}` };
  return { healthy: true, label: 'Healthy' };
}

/** Age since the last full success, computed now rather than when the record was written. */
export function backupAge(health: BackupHealth, now = Date.now()): string {
  const last = Date.parse(health.lastSuccess);
  if (!Number.isFinite(last)) return 'never';
  const minutes = Math.max(0, Math.floor((now - last) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}
