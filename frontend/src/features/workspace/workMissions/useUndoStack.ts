/**
 * Universal 10-second `Ctrl/Cmd+Z` Undo Stack (`UI-INV-05`, PR #165).
 * Every reversible Work & Missions mutation pushes a labeled snapshot that can
 * be cleanly reverted within a 10-second toast window or via `Ctrl/Cmd+Z`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export interface UndoEntry<T> {
  id: string;
  label: string;
  snapshot: T;
  expiresAt: number;
}

const UNDO_WINDOW_MS = 10_000;
const MAX_UNDO_DEPTH = 25;

export function useUndoStack<T>(onRestore: (snapshot: T) => void) {
  const [entries, setEntries] = useState<UndoEntry<T>[]>([]);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const pushUndo = useCallback((label: string, snapshot: T) => {
    const now = Date.now();
    const entry: UndoEntry<T> = {
      id: `undo-${now}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      snapshot,
      expiresAt: now + UNDO_WINDOW_MS,
    };
    setEntries((prev) => [...prev.filter((e) => e.expiresAt > now), entry].slice(-MAX_UNDO_DEPTH));
  }, []);

  const undoLast = useCallback((): string | null => {
    const now = Date.now();
    let restoredLabel: string | null = null;
    setEntries((prev) => {
      const valid = prev.filter((e) => e.expiresAt > now);
      if (valid.length === 0) return [];
      const top = valid[valid.length - 1];
      restoredLabel = top.label;
      onRestoreRef.current(top.snapshot);
      return valid.slice(0, -1);
    });
    return restoredLabel;
  }, []);

  const dismissTop = useCallback(() => {
    setEntries((prev) => prev.slice(0, -1));
  }, []);

  // Automatically expire entries after 10 seconds
  useEffect(() => {
    if (entries.length === 0) return;
    const nextExpiry = Math.min(...entries.map((e) => e.expiresAt));
    const delay = Math.max(100, nextExpiry - Date.now() + 50);
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setEntries((prev) => prev.filter((e) => e.expiresAt > now));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [entries]);

  const topEntry = entries.length > 0 ? entries[entries.length - 1] : null;
  return { topEntry, depth: entries.length, pushUndo, undoLast, dismissTop };
}
