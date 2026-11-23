// Syncs every active feed subscription into Feeds & Reading Inbox, four feeds at a time, and records
// per feed when it last worked, how many items it had, and the error if it failed.
import { useState } from 'react';
import { networkServices } from '@/platform';
import { useLifeCollection } from './useLifeCollection';
import { FEEDS_READING_PLUGIN_ID } from './selfHostedTools';
import { SUBSCRIPTIONS, eachLimited, itemsFromFeed, mergeInbox } from './feedSubscriptions';
import type { LifeRecord } from './lifeStore';

export function useFeedSync() {
  const [subscriptions, persistSubscriptions] = useLifeCollection(SUBSCRIPTIONS);
  const [, persistInbox] = useLifeCollection(FEEDS_READING_PLUGIN_ID);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const active = subscriptions.records.filter((record) => record.status === 'Active');
  const sync = async (only?: LifeRecord[]): Promise<string> => {
    const targets = only ?? active;
    if (!targets.length) return 'No active feeds to sync.';
    const services = networkServices();
    const incoming: LifeRecord[] = [];
    const results = new Map<string, Record<string, string>>();
    let done = 0;
    setProgress({ done, total: targets.length });
    await eachLimited(targets, 4, async (subscription) => {
      const at = new Date().toISOString();
      try {
        const items = await services.feeds.sync({ kind: 'RSS', url: subscription.values.feedUrl ?? '' });
        const records = itemsFromFeed(subscription, items, at);
        incoming.push(...records);
        results.set(subscription.id, { lastSyncAt: at, lastCount: String(items.length), lastError: '' });
      } catch (cause) {
        results.set(subscription.id, { lastSyncAt: at, lastError: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300) });
      } finally { done += 1; setProgress({ done, total: targets.length }); }
    });
    let summary = { added: 0, dropped: 0 };
    persistInbox((current) => { const merged = mergeInbox(current.records, incoming); summary = merged; return { ...current, records: merged.records }; });
    persistSubscriptions((current) => ({ ...current, records: current.records.map((record) => results.has(record.id) ? { ...record, values: { ...record.values, ...results.get(record.id) } } : record) }));
    setProgress(undefined);
    const failed = [...results.values()].filter((value) => value.lastError).length;
    return `${targets.length - failed} of ${targets.length} feeds synced · ${summary.added} new items${summary.dropped ? ` · ${summary.dropped} old items cleared` : ''}${failed ? ` · ${failed} failed (see Feeds)` : ''}.`;
  };
  return { subscriptions: subscriptions.records, active, sync, progress, busy: Boolean(progress) };
}
