import { useSyncExternalStore } from 'react';

/** Whether a media query matches now. `fallback` is the answer where there is no `matchMedia`. */
export function useMediaQuery(query: string, fallback = false): boolean {
  return useSyncExternalStore((changed) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener('change', changed);
    return () => list?.removeEventListener('change', changed);
  }, () => window.matchMedia?.(query).matches ?? fallback);
}
