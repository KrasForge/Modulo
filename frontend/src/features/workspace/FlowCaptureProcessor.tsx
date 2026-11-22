// Files the browser extension's captures: Read later → Bookmarks, Save source → Sources & Citations.
// Runs while the Knowledge hub is open; each capture record is removed once filed.
import { useEffect } from 'react';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { useHandoffs } from './useHandoffs';

const record = (title: string, category: string, values: Record<string, string>): LifeRecord =>
  ({ id: newLifeId('record'), title, status: 'Inbox', category, recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [] });

export function FlowCaptureProcessor() {
  const { captures, removeCapture } = useHandoffs();
  const [, persistBookmarks] = useLifeCollection('bookmark-read-later');
  const [, persistSources] = useLifeCollection('evidence-library');
  const pending = captures.map((capture) => capture.id).join('|');
  useEffect(() => {
    for (const capture of captures) {
      const filed = capture.intent === 'read-later'
        ? persistBookmarks((current) => current.records.some((item) => item.values.url === capture.url) ? current
          : { ...current, records: [record(capture.title, 'Article', { url: capture.url, whySaved: capture.note || capture.selection || '' }), ...current.records] })
        : persistSources((current) => current.records.some((item) => item.values.url === capture.url) ? current
          : { ...current, records: [record(capture.title, 'Web', { url: capture.url, quotation: capture.selection || '' }), ...current.records] });
      if (filed) void removeCapture(capture.id);
    }
    // Run once per new set of captures; the persist functions change identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  return null;
}
