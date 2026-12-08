// What each topic watchlist found in the intake Modulo still keeps (archived feed items stay 14 days).
import { matchedTerms, type Story, type Watchlist } from './model';

export const ACTIVITY_DAYS = 14;
export interface Mention { story: Story; /** Keywords found in it. */ terms: string[]; time: number; isNew: boolean }
export interface Topic { watch: Watchlist; mentions: Mention[]; fresh: number; termHits: Record<string, number>; /** Mentions per day, oldest first, today last. */ days: number[] }

export const storyTime = (story: Story) => Math.max(0, ...story.signals.map((signal) => Date.parse(signal.date) || Date.parse(signal.ingestedAt ?? '') || 0));
const dayStart = (time: number) => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };
/** Whole local days between a time and now (0 = today); rounding absorbs daylight-saving changes. */
export const daysAgo = (time: number, now: number) => Math.round((dayStart(now) - dayStart(time)) / 86_400_000);

export function topicActivity(watch: Watchlist, stories: Story[], seen: Set<string>, now = Date.now()): Topic {
  const termHits: Record<string, number> = Object.fromEntries(watch.terms.map((term) => [term, 0]));
  const days = Array.from({ length: ACTIVITY_DAYS }, () => 0);
  const mentions: Mention[] = [];
  for (const story of stories) {
    const terms = [...new Set(story.signals.flatMap((signal) => matchedTerms(watch, signal)))];
    if (!terms.length) continue;
    for (const term of terms) termHits[term] += 1;
    const time = storyTime(story);
    const age = time ? Math.max(0, daysAgo(time, now)) : ACTIVITY_DAYS;
    if (age < ACTIVITY_DAYS) days[ACTIVITY_DAYS - 1 - age] += 1;
    mentions.push({ story, terms, time, isNew: watch.enabled && !seen.has(story.key) });
  }
  mentions.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.time - a.time);
  return { watch, mentions, fresh: mentions.filter((mention) => mention.isNew).length, termHits, days };
}

/** Seen marks after adding some; marks for stories that left the intake are dropped once it has loaded. */
export function addSeen(previous: string[] | undefined, keys: string[], stories: Story[]): string[] {
  const live = new Set(stories.map((story) => story.key));
  return [...new Set([...(previous ?? []).filter((key) => !live.size || live.has(key)), ...keys])];
}
