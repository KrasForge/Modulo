// Change watching for bookmarks (formerly the separate Web Watch tool). A watched bookmark keeps its
// read-queue status; the watch lives in its values: watchState is Active, Changed, Paused or Failed.
import type { WatchResult, WatchState } from '@/platform';
import type { LifeRecord } from './lifeStore';

export type WatchStatus = 'Active' | 'Changed' | 'Paused' | 'Failed';
type Update = Partial<Omit<WatchResult, 'addedLines' | 'removedLines'>> & { id: string; status: string; addedLines?: string[]; removedLines?: string[]; lastSnapshot?: string };

export const watchStatus = (record: LifeRecord): WatchStatus | undefined => (record.values.watchState || undefined) as WatchStatus | undefined;
export const isWatched = (record: LifeRecord) => Boolean(record.values.watchState && record.values.url);

export function parseWatchLines(value?: string): string[] {
  try { const parsed: unknown = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.filter((line): line is string => typeof line === 'string') : []; } catch { return []; }
}

/** Start, pause, resume or stop watching a bookmark. Stopping drops the watch history. */
export function setWatch(record: LifeRecord, next: 'start' | 'pause' | 'resume' | 'seen' | 'stop', frequencyMinutes = 60): LifeRecord {
  if (next === 'stop') {
    const values = Object.fromEntries(Object.entries(record.values).filter(([key]) => !WATCH_KEYS.includes(key)));
    return { ...record, values };
  }
  const watchState: WatchStatus = next === 'pause' ? 'Paused' : 'Active';
  const extra: Record<string, string> = next === 'start' ? { frequencyMinutes: record.values.frequencyMinutes || String(frequencyMinutes), lastHash: '', materiality: 'Unknown', addedLines: '[]', removedLines: '[]' } : {};
  return { ...record, values: { ...record.values, ...extra, watchState } };
}

const WATCH_KEYS = ['watchState', 'frequencyMinutes', 'selector', 'lastHash', 'previousHash', 'lastChecked', 'lastChanged', 'changeSummary', 'materiality', 'addedLines', 'removedLines', 'sourceUrl', 'lastSnapshot', 'error'];

/** Store check results on the matching bookmarks without touching their read-queue status. */
export function applyWatchUpdates(records: LifeRecord[], updates: Update[]): LifeRecord[] {
  return records.map((item) => {
    const update = updates.find((value) => value.id === item.id);
    if (!update) return item;
    const v = item.values;
    return { ...item, values: { ...v,
      watchState: update.status,
      lastHash: update.lastHash ?? v.lastHash ?? '', previousHash: update.previousHash ?? v.previousHash ?? '',
      lastChecked: update.lastChecked ?? v.lastChecked ?? '', lastChanged: update.lastChanged ?? v.lastChanged ?? '',
      changeSummary: update.changeSummary ?? v.changeSummary ?? '', materiality: update.materiality ?? v.materiality ?? 'Unknown',
      addedLines: update.addedLines === undefined ? v.addedLines ?? '' : JSON.stringify(update.addedLines),
      removedLines: update.removedLines === undefined ? v.removedLines ?? '' : JSON.stringify(update.removedLines),
      sourceUrl: update.sourceUrl ?? v.sourceUrl ?? '', lastSnapshot: update.lastSnapshot ?? v.lastSnapshot ?? '',
      error: update.error ?? (update.status === 'Changed' ? '' : v.error ?? ''),
    } };
  });
}

/** Server check requests for active watches, at most 25 per call. */
export function serverChecks(records: LifeRecord[], ids?: string[]): WatchState[] {
  return records.filter((item) => isWatched(item) && watchStatus(item) !== 'Paused' && (!ids || ids.includes(item.id))).slice(0, 25)
    .map((item) => ({ id: item.id, url: item.values.url, selector: item.values.selector || undefined, lastHash: item.values.lastHash || undefined, lastSnapshot: item.values.lastSnapshot || undefined }));
}

/** Watch list handed to the desktop app, which checks on its own schedule. */
export function desktopWatches(records: LifeRecord[]) {
  return records.filter(isWatched).map((item) => ({
    id: item.id, title: item.title, url: item.values.url, selector: item.values.selector, frequencyMinutes: Number(item.values.frequencyMinutes || 60),
    lastHash: item.values.lastHash, previousHash: item.values.previousHash, lastChecked: item.values.lastChecked, lastChanged: item.values.lastChanged,
    changeSummary: item.values.changeSummary, materiality: item.values.materiality as 'Unknown' | 'Minor' | 'Material' | undefined,
    addedLines: parseWatchLines(item.values.addedLines), removedLines: parseWatchLines(item.values.removedLines), sourceUrl: item.values.sourceUrl,
    status: item.values.watchState,
  }));
}
