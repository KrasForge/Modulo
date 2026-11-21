// Helpers of the Planner's day view: block colours, date labels and the current time.
import { useEffect, useState } from 'react';
import type { DayBlockDefinition } from './dayBlocks';

/** Category colours of the day blocks (dot, rail and the "now" accent). */
export const BLOCK_TONE: Record<DayBlockDefinition['color'], { dot: string; soft: string }> = {
  gray: { dot: 'bg-zinc-400', soft: 'bg-zinc-500/10' },
  orange: { dot: 'bg-orange-400', soft: 'bg-orange-500/10' },
  blue: { dot: 'bg-blue-500', soft: 'bg-blue-500/10' },
  green: { dot: 'bg-green-500', soft: 'bg-green-500/10' },
  purple: { dot: 'bg-purple-500', soft: 'bg-purple-500/10' },
  yellow: { dot: 'bg-yellow-400', soft: 'bg-yellow-500/10' },
  pink: { dot: 'bg-pink-400', soft: 'bg-pink-500/10' },
};

export const dateOf = (iso: string) => new Date(`${iso}T00:00:00`);

export function formatDay(iso: string, style: 'long' | 'short' = 'long'): string {
  return dateOf(iso).toLocaleDateString('en-GB', style === 'long'
    ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** The current local time as "HH:MM", refreshed every minute. */
export function useNowTime(): string {
  const read = () => { const now = new Date(); return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`; };
  const [time, setTime] = useState(read);
  useEffect(() => { const timer = window.setInterval(() => setTime(read()), 60_000); return () => window.clearInterval(timer); }, []);
  return time;
}

/** Does "HH:MM" fall in [start, end)? Ranges past midnight (Sleep) wrap. */
export function timeInRange(time: string, start: string, end: string): boolean {
  return start < end ? time >= start && time < end : time >= start || time < end;
}

