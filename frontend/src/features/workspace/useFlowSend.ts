// Sending something along a Knowledge flow arrow, including the immediate effect some arrows have
// (Research this also files the page in Sources; Read later is a Bookmark, not a handoff).
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { useHandoffs } from './useHandoffs';
import type { HandoffKind, Stage } from './knowledgeFlow';

export interface FlowItem { title: string; url?: string; note?: string; selection?: string; ref?: string; kind?: HandoffKind; topic?: string }

const record = (title: string, category: string, values: Record<string, string>): LifeRecord =>
  ({ id: newLifeId('record'), title, status: 'Inbox', category, recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [] });

export function useFlowSend() {
  const flow = useHandoffs();
  const [, persistSources] = useLifeCollection('evidence-library');
  const [, persistBookmarks] = useLifeCollection('bookmark-read-later');
  const send = async (from: Stage, to: Stage, item: FlowItem, origin: string) => {
    if (from === 'Awareness' && to === 'Deep Research' && item.url) {
      persistSources((current) => current.records.some((source) => source.values.url === item.url) ? current
        : { ...current, records: [record(item.title, 'Web', { url: item.url!, quotation: item.selection ?? '' }), ...current.records] });
    }
    return flow.add({ from, to, kind: item.kind ?? (item.url ? 'page' : 'topic'), title: item.title, url: item.url, note: item.note, selection: item.selection, ref: item.ref, topic: item.topic, origin });
  };
  const readLater = (item: FlowItem) => persistBookmarks((current) => current.records.some((bookmark) => item.url && bookmark.values.url === item.url) ? current
    : { ...current, records: [record(item.title, 'Article', { url: item.url ?? '', whySaved: item.note ?? item.selection ?? '' }), ...current.records] });
  return { ready: flow.ready, send, readLater, flow };
}
