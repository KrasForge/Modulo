// Multilingual embeddings of the briefing's stories, from Noesis through the Modulo server, for cross-lingual
// deduplication. Vectors are kept per text for the session and only new stories are fetched; when
// Noesis does not answer the briefing falls back to word-based matching, says so, and retries later.
import { useEffect, useMemo, useState } from 'react';
import { embeddingServer } from '@/platform';
import type { Story } from './model';
import { storyText } from './dedupe';

const cache = new Map<string, Float32Array>();
const BATCH = 400;
const RETRY_MS = 10 * 60_000;
let unavailableUntil = 0;

export function useStoryEmbeddings(stories: Story[]): { vectors?: Map<string, Float32Array>; unavailable: boolean } {
  const [version, setVersion] = useState(0);
  const missing = useMemo(() => [...new Set(stories.map((story) => storyText(story).text).filter((text) => !cache.has(text)))],
    // version: re-check after a fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stories, version]);
  const key = missing.join('\u0000');
  useEffect(() => {
    if (!missing.length || Date.now() < unavailableUntil) return;
    let active = true;
    void (async () => {
      try {
        for (let index = 0; index < missing.length; index += BATCH) {
          const batch = missing.slice(index, index + BATCH);
          const vectors = await embeddingServer.embed(batch);
          unavailableUntil = 0;
          batch.forEach((text, position) => { if (vectors[position]) cache.set(text, vectors[position]); });
        }
      } catch { unavailableUntil = Date.now() + RETRY_MS; }
      if (active) setVersion((value) => value + 1);
    })();
    return () => { active = false; };
    // Fetch when the set of texts without a vector changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // A stable map per stories/fetch, so the briefing's memoised clustering is not redone every second.
  return useMemo(() => {
    const unavailable = Date.now() < unavailableUntil;
    if (!cache.size) return { unavailable };
    return { unavailable, vectors: new Map(stories.flatMap((story) => { const vector = cache.get(storyText(story).text); return vector ? [[story.key, vector] as const] : []; })) };
    // version marks a finished fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stories, version]);
}
