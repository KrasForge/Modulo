import { useEffect, useState } from 'react';

/** Something from GitHub or another slow source, asked for once per scope. */
export function useSource<T>(ask: (() => Promise<T>) | null, key: string): { value: T | null; error: string | null; again: () => void } {
  const [state, setState] = useState<{ key: string; value: T | null; error: string | null }>({ key: '', value: null, error: null });
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!ask) return undefined;
    let closed = false;
    ask().then((value) => { if (!closed) setState({ key, value, error: null }); }, (reason) => { if (!closed) setState({ key, value: null, error: reason instanceof Error ? reason.message : 'This could not be read.' }); });
    return () => { closed = true; };
    // The key says what is asked; the function is a new one on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, count]);
  return { ...(state.key === key ? state : { value: null, error: null }), again: () => setCount((n) => n + 1) };
}
