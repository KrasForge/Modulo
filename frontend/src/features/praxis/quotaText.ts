import type { QuotaPark } from './praxisApi';

/** "2h14m", or "3d 4h" for a weekly window. */
export function timeUntil(epochSec: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.ceil((epochSec * 1000 - now) / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
}

const POOLS: Record<string, string> = { claude_max: 'Claude Max', ultra_gemini: 'Ultra', ultra_partner: 'Ultra Partner', local_llama: 'Local Llama' };

/** "Paused • Resumes 14:30 CET (Ultra 5h reset)". The day is named when it is not today. */
export function parkedLabel(park: QuotaPark, now = new Date()): string {
  const wake = new Date(park.parked_until_epoch_sec * 1000);
  const today = wake.toDateString() === now.toDateString();
  const time = new Intl.DateTimeFormat('en-GB', { ...(today ? {} : { weekday: 'short' as const }), hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(wake);
  return `Paused • Resumes ${time} (${POOLS[park.pool_id] ?? park.pool_id} ${park.window} reset)`;
}
