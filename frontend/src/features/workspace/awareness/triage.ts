// Daily Briefing lanes from the server's pre-triage (backend FeedTriage.java): radar (tier 1: slow-feed
// essays, events in several feeds, matches for active research), headlines (tier 2) and the digest
// (fast-feed overflow). Newsletters and watched-page changes are few and deliberate, so they are radar.
import type { DedupedStory } from './dedupe';
import type { Signal, Story } from './model';

export type Lane = 'radar' | 'headlines' | 'digest';

export function storyLane(story: Story): Lane {
  if (story.signals.some((signal) => signal.source !== 'Feeds' || signal.tier === '1')) return 'radar';
  if ((story as DedupedStory).extraSources?.length) return 'radar';
  const feeds = story.signals.filter((signal) => signal.source === 'Feeds');
  return feeds.length > 0 && feeds.every((signal) => signal.digest) ? 'digest' : 'headlines';
}

/** Why a story is on the radar, in a few words. */
export function storyReason(story: Story): string | undefined {
  const deduped = story as DedupedStory;
  const sources = new Set(story.signals.map((signal) => signal.origin ?? signal.source)).size;
  if (sources > 1 && (deduped.extraSources?.length || story.signals.some((signal) => signal.clusterId))) return `${sources} sources`;
  if (story.signals.some((signal) => signal.source === 'Newsletters')) return 'Newsletter';
  if (story.signals.some((signal) => signal.source === 'Page change')) return 'Page changed';
  return story.signals.find((signal) => signal.tier === '1' && signal.triageReason)?.triageReason;
}

/** Radar order: research matches, then events by number of sources, then the rest (stable, newest first). */
export function radarRank(story: Story): number {
  const reason = storyReason(story) ?? '';
  if (reason.startsWith('Matches')) return 100;
  const sources = /^(\d+) sources$/.exec(reason);
  return sources ? 10 + Number(sources[1]) : reason === 'Newsletter' || reason === 'Page changed' ? 5 : 0;
}

/** Reviewed marks for stories still in the briefing; marks for stories that left it are dropped. */
export function pruneReviewed(reviewed: Record<string, string>, liveKeys: Set<string>): Record<string, string> {
  return Object.fromEntries(Object.entries(reviewed).filter(([key]) => liveKeys.has(key)));
}

/** "5m ago", "3h ago", or the date. */
export function ago(value: string) {
  const time = Date.parse(value); if (!time) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`; if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const DAY_MS = 24 * 60 * 60 * 1000;
const signalTime = (signal: Signal) => Date.parse(signal.ingestedAt ?? '') || Date.parse(signal.date) || 0;

/** Start of the briefing day: 24 hours before the newest feed item Modulo synced (0 when unknown). */
export function briefingCutoff(stories: Story[]): number {
  let newest = 0;
  for (const story of stories) for (const signal of story.signals) {
    if (signal.source === 'Feeds') newest = Math.max(newest, signalTime(signal));
  }
  return newest ? newest - DAY_MS : 0;
}

/** In today's briefing: synced in the latest day's batch. Newsletters, page changes and undated items always are. */
export function isCurrent(story: Story, cutoff: number): boolean {
  return !cutoff || story.signals.some((signal) => signal.source !== 'Feeds' || !signalTime(signal) || signalTime(signal) >= cutoff);
}
