// Pure domain helpers for Personal CRM: cadence freshness, birthday countdowns,
// interaction channel parsing, and follow-up advancement.
import type { LifeRecord } from '../../features/workspace/lifeStore';
import { addDays } from '../../features/workspace/planner';

export const CRM_CIRCLES = ['Family', 'Friend', 'Professional', 'Community', 'Other'] as const;
export type CrmCircle = (typeof CRM_CIRCLES)[number];

export const CRM_STATUSES = ['Active', 'Follow up', 'Waiting', 'Dormant'] as const;
export type CrmStatus = (typeof CRM_STATUSES)[number];

export const INTERACTION_CHANNELS = ['Call', 'Coffee', 'Message', 'Email', 'Dinner', 'Note'] as const;
export type InteractionChannel = (typeof INTERACTION_CHANNELS)[number];

export const CADENCE_OPTIONS = [
  { value: '', label: 'No cadence' },
  { value: '7', label: 'Weekly (7d)' },
  { value: '14', label: 'Biweekly (14d)' },
  { value: '30', label: 'Monthly (30d)' },
  { value: '60', label: 'Every 2 months (60d)' },
  { value: '90', label: 'Quarterly (90d)' },
  { value: '180', label: 'Biannual (180d)' },
] as const;

export type FreshnessState = 'overdue' | 'due-soon' | 'on-track' | 'dormant' | 'unset';

const DAY_MS = 86_400_000;

export function parseIsoDay(iso?: string): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function diffDays(fromIso: string, toIso: string): number {
  const from = parseIsoDay(fromIso);
  const to = parseIsoDay(toIso);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

/** Monogram initials for a person's name (1-2 uppercase characters). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Last contact date derived from explicit value or latest interaction log entry. */
export function lastContactOf(record: LifeRecord): string | undefined {
  const explicit = record.values.lastContact;
  const latestLog = record.log.reduce<string | undefined>((best, entry) => {
    if (!entry.date) return best;
    return !best || entry.date > best ? entry.date : best;
  }, undefined);
  if (explicit && latestLog) return explicit >= latestLog ? explicit : latestLog;
  return explicit || latestLog;
}

export function cadenceDaysOf(record: LifeRecord): number | null {
  const raw = Number(record.values.cadenceDays);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

/**
 * Evaluates relationship freshness relative to `today` using both explicit
 * next follow-up dates (`record.date`) and keep-in-touch cadence (`cadenceDays`).
 */
export function relationshipFreshness(
  record: LifeRecord,
  today: string,
): { state: FreshnessState; daysSinceContact: number | null; daysUntilFollowUp: number | null; label: string } {
  const last = lastContactOf(record);
  const daysSinceContact = last ? diffDays(last, today) : null;
  const daysUntilFollowUp = record.date ? diffDays(today, record.date) : null;
  const cadence = cadenceDaysOf(record);

  if (record.status === 'Dormant') {
    return { state: 'dormant', daysSinceContact, daysUntilFollowUp, label: 'Dormant' };
  }

  if (daysUntilFollowUp !== null) {
    if (daysUntilFollowUp < 0) {
      return {
        state: 'overdue',
        daysSinceContact,
        daysUntilFollowUp,
        label: `${Math.abs(daysUntilFollowUp)}d overdue`,
      };
    }
    if (daysUntilFollowUp === 0) {
      return { state: 'due-soon', daysSinceContact, daysUntilFollowUp, label: 'Due today' };
    }
    if (daysUntilFollowUp <= 5) {
      return { state: 'due-soon', daysSinceContact, daysUntilFollowUp, label: `In ${daysUntilFollowUp}d` };
    }
  }

  if (cadence !== null) {
    if (daysSinceContact === null) {
      return { state: 'overdue', daysSinceContact, daysUntilFollowUp, label: 'Never contacted' };
    }
    const over = daysSinceContact - cadence;
    if (over > 0) {
      return { state: 'overdue', daysSinceContact, daysUntilFollowUp, label: `${over}d past cadence` };
    }
    if (over >= -5) {
      return { state: 'due-soon', daysSinceContact, daysUntilFollowUp, label: over === 0 ? 'Cadence due' : `Due in ${Math.abs(over)}d` };
    }
    return { state: 'on-track', daysSinceContact, daysUntilFollowUp, label: formatRelativeDays(daysSinceContact) };
  }

  if (record.status === 'Follow up') {
    return { state: 'due-soon', daysSinceContact, daysUntilFollowUp, label: 'Follow up' };
  }

  if (daysSinceContact !== null) {
    return { state: 'on-track', daysSinceContact, daysUntilFollowUp, label: formatRelativeDays(daysSinceContact) };
  }

  if (daysUntilFollowUp !== null) {
    return { state: 'on-track', daysSinceContact, daysUntilFollowUp, label: `In ${daysUntilFollowUp}d` };
  }

  return { state: 'unset', daysSinceContact, daysUntilFollowUp, label: 'No cadence' };
}

export function formatRelativeDays(days: number): string {
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export interface UpcomingBirthday {
  daysUntil: number;
  nextDate: string;
  turningAge: number | null;
  shortDate: string;
}

/** Computes days until a person's next birthday from `today`. */
export function nextBirthdayOf(birthdayIso: string | undefined, todayIso: string): UpcomingBirthday | null {
  const bday = parseIsoDay(birthdayIso);
  const today = parseIsoDay(todayIso);
  if (!bday || !today) return null;

  const year = today.getFullYear();
  let candidate = new Date(year, bday.getMonth(), bday.getDate());
  if (candidate.getTime() < today.getTime()) {
    candidate = new Date(year + 1, bday.getMonth(), bday.getDate());
  }
  const daysUntil = Math.round((candidate.getTime() - today.getTime()) / DAY_MS);
  const birthYear = bday.getFullYear();
  const turningAge = birthYear >= 1900 && birthYear <= year ? candidate.getFullYear() - birthYear : null;
  const nextDate = `${candidate.getFullYear()}-${String(candidate.getMonth() + 1).padStart(2, '0')}-${String(candidate.getDate()).padStart(2, '0')}`;
  const shortDate = candidate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return { daysUntil, nextDate, turningAge, shortDate };
}

/** Encodes a channel prefix into a `LifeLogEntry.title` while staying plain-text readable. */
export function formatInteractionTitle(channel: InteractionChannel, summary: string): string {
  const clean = summary.trim();
  if (!clean) return `[${channel}] Caught up`;
  return `[${channel}] ${clean}`;
}

/** Parses `[Channel] summary` or legacy plain-text interaction logs. */
export function parseInteractionTitle(raw: string): { channel: InteractionChannel; summary: string } {
  const match = raw.match(/^\[(Call|Coffee|Message|Email|Dinner|Note)\]\s*(.*)$/i);
  if (match) {
    const channel = (INTERACTION_CHANNELS.find((c) => c.toLowerCase() === match[1].toLowerCase()) ?? 'Note') as InteractionChannel;
    return { channel, summary: match[2] || 'Caught up' };
  }
  return { channel: 'Note', summary: raw };
}

/** Computes the next follow-up date when marking a person as caught up today. */
export function nextFollowUpAfterContact(record: LifeRecord, today: string): string | undefined {
  const cadence = cadenceDaysOf(record);
  if (cadence) return addDays(today, cadence);
  if (record.date && record.date <= today) return undefined;
  return record.date;
}

/** Urgency score (lower = more urgent) for sorting contacts by reconnect priority. */
export function reconnectUrgency(record: LifeRecord, today: string): number {
  const info = relationshipFreshness(record, today);
  if (info.state === 'dormant') return 10_000;
  if (info.state === 'overdue') {
    const over = info.daysUntilFollowUp !== null && info.daysUntilFollowUp < 0
      ? Math.abs(info.daysUntilFollowUp)
      : (info.daysSinceContact ?? 999);
    return -1000 - over;
  }
  if (info.state === 'due-soon') return info.daysUntilFollowUp ?? 0;
  if (info.state === 'on-track') return 100 + (info.daysUntilFollowUp ?? 90) - (info.daysSinceContact ?? 0) * 0.1;
  return 500;
}
