// Watchlists with "flag automatically" hand new matching stories to Exploration, once per story.
import { useEffect } from 'react';
import { useOptionalPlugins } from './plugins/pluginsContext';
import { useToolStore } from './workspaceTools/shared';
import { EMPTY_WATCHLISTS, groupStories, storiesToAutoFlag, validateWatchlists } from './awareness/model';
import { useAwarenessSignals } from './awareness/useAwareness';
import { useHandoffs } from './useHandoffs';

export function AwarenessAutoFlag() {
  const plugins = useOptionalPlugins();
  if (!plugins?.isEnabled('topic-watchlists')) return null;
  return <AutoFlag />;
}

function AutoFlag() {
  const watchlists = useToolStore('topic-watchlists', EMPTY_WATCHLISTS, validateWatchlists);
  const { signals } = useAwarenessSignals();
  const flow = useHandoffs();
  const refs = new Set(flow.handoffs.map((handoff) => handoff.ref).filter((ref): ref is string => Boolean(ref)));
  const pending = flow.ready && watchlists.ready ? storiesToAutoFlag(groupStories(signals), watchlists.value.items, refs) : [];
  const key = pending.map(({ story }) => story.key).join('|');
  useEffect(() => {
    for (const { story, watch } of pending.slice(0, 20)) {
      void flow.add({ from: 'Awareness', to: 'Exploration', kind: 'story', title: story.title, url: story.signals[0].url || undefined,
        note: story.signals[0].body.slice(0, 600), ref: `story:${story.key}`, topic: watch.name, origin: 'watchlist (auto)' }).catch(() => undefined);
    }
    // Flag each new set once; flow.add changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
