import { useEffect, useRef, useState } from 'react';
import { authenticatedRequest } from '../../services/authenticatedRequest';
import { KIND_LABELS, type InboxCard } from './inboxCards';

const WIDTH = 1280, HEIGHT = 900, NEXT_MS = 400;
const KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const field = 'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

/** The browser of the worker waits for a person, for a captcha (ADR-0023). Its page comes as pictures; clicks and keys go back. */
export function CareerTakeoverCard({ card, onDecided }: { card: InboxCard; onDecided: (text: string, conflict?: boolean) => void }) {
  const run = typeof card.payload.runId === 'string' ? card.payload.runId : '';
  const path = `/api/career/takeovers/${encodeURIComponent(run)}`;
  const [open, setOpen] = useState(false);
  const [picture, setPicture] = useState('');
  const [error, setError] = useState('');
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = '';
    const next = async () => {
      try {
        const response = await authenticatedRequest(`${path}/frame`, { signal: stop.signal });
        if (response.status === 404 || response.status === 410) { onDecided(`${card.title}: the browser no longer waits.`); return; }
        if (!response.ok) throw new Error();
        const url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'image/jpeg' }));
        if (stop.signal.aborted) { URL.revokeObjectURL(url); return; }
        if (shown) URL.revokeObjectURL(shown);
        shown = url;
        setPicture(url);
        setError('');
      } catch {
        if (stop.signal.aborted) return;
        setError('The browser cannot be reached. Trying again…');
      }
      timer = setTimeout(() => void next(), NEXT_MS);
    };
    void next();
    return () => { stop.abort(); clearTimeout(timer); if (shown) URL.revokeObjectURL(shown); };
  }, [open, path]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One after the other, so that typed letters arrive in their order. */
  const send = (input: Record<string, unknown>) => {
    const sent = queue.current.then(async () => {
      const response = await authenticatedRequest(`${path}/input`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error('This did not reach the browser.');
    });
    queue.current = sent.catch((reason: Error) => setError(reason.message));
    return sent;
  };

  return (
    <li className="py-4" data-testid="career-takeover-card">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{KIND_LABELS[card.kind]}</p>
      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 text-sm">{card.summary}</p>}
      {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
      {!open ? <button type="button" className={`${field} mt-2`} onClick={() => setOpen(true)}>Open the browser</button> : <>
        <p className="mt-2 text-sm text-muted-foreground">Click into the picture and type. The application itself cannot be sent from here. To leave the picture with the keyboard, press Shift+Tab.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={field} onClick={() => void send({ kind: 'done' }).then(() => onDecided(`${card.title}: the browser goes on.`), () => undefined)}>Done, continue</button>
          <button type="button" className={field} onClick={() => setOpen(false)}>Close</button>
        </div>
        {!picture ? <p role="status">Loading…</p> : (
          // A picture of another page, which takes the pointer and the keyboard like that page.
          <img src={picture} alt="The page in the browser" role="application" tabIndex={0} className="mt-2 w-full max-w-[1280px] rounded border border-border"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              event.currentTarget.focus();
              void send({ kind: 'click', x: ((event.clientX - box.left) * WIDTH) / box.width, y: ((event.clientY - box.top) * HEIGHT) / box.height }).catch(() => undefined);
            }}
            onWheel={(event) => void send({ kind: 'wheel', y: event.deltaY }).catch(() => undefined)}
            onKeyDown={(event) => {
              if (event.ctrlKey || event.metaKey || (event.shiftKey && event.key === 'Tab') || (event.key.length !== 1 && !KEYS.has(event.key))) return;
              event.preventDefault();
              void send({ kind: 'key', key: event.key }).catch(() => undefined);
            }} />
        )}
      </>}
    </li>
  );
}
