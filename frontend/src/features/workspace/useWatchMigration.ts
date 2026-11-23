// Moves page watches off bookmarks into Watched pages (once, idempotent), wherever either view opens.
import { useEffect } from 'react';
import { useLifeCollection } from './useLifeCollection';
import { READ_LATER_PLUGIN_ID } from './foundationTools';
import { WATCHED_PAGES, isWatched, stripCopiedWatches, watchCopies } from './bookmarkWatch';

export function useWatchMigration() {
  const [bookmarks, persistBookmarks] = useLifeCollection(READ_LATER_PLUGIN_ID);
  const [watched, persistWatched] = useLifeCollection(WATCHED_PAGES);
  const pending = bookmarks.records.filter(isWatched).map((record) => record.id).join('|');
  const copies = watched.records.map((record) => record.values.sourceBookmarkId).filter(Boolean).join('|');
  useEffect(() => {
    if (!pending) return;
    // Step 1: copy watches that have no watched-page record yet.
    persistWatched((current) => { const add = watchCopies(bookmarks.records, current.records); return add.length ? { ...current, records: [...add, ...current.records] } : current; });
    // Re-run when bookmarks or copies change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  useEffect(() => {
    if (!copies) return;
    // Step 2: once copied, take the watch off the bookmark (and drop watch-only bookmarks).
    persistBookmarks((current) => { const result = stripCopiedWatches(current.records, watched.records); return result.changed ? { ...current, records: result.records } : current; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copies, pending]);
}
