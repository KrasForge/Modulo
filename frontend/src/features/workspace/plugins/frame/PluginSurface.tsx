import { useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Button, Spinner } from '@/ui';
import { FrameAccess } from './frameAccess';
import { LiveFrame, parking } from './liveFrame';
import type { Surface } from './broker';

const PING_MS = 4000, PATIENCE_MS = 8000;

/** Shows one part of a plugin in a sandboxed frame of its own. `fit` makes it as high as its content. */
export function PluginSurface({ surface, title, props, fit = false, onImmersive }: {
  surface: Surface; title: string; props: Record<string, unknown>; fit?: boolean; onImmersive?: (on: boolean) => void;
}) {
  const access = useContext(FrameAccess);
  if (!access) throw new Error('Plugins need a frame host.');
  const { plugin, kind, id } = surface;
  const [attempt, again] = useReducer((n: number) => n + 1, 0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [stuck, setStuck] = useState(false);
  const [stopped, setStopped] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const live = useRef<LiveFrame | undefined>(undefined);
  const key = useMemo(() => JSON.stringify([access.sessionKey, plugin, kind, id]), [access.sessionKey, plugin, kind, id]);
  const immersive = useRef(onImmersive);
  immersive.current = onImmersive;

  useLayoutEffect(() => {
    if (stopped) return;
    const target = slot.current as HTMLDivElement & { moveBefore?: (node: Node, before: Node | null) => void };
    const kept = fit ? undefined : parking.take(key);
    const frame = kept ?? new LiveFrame(access, { plugin, kind, id }, title);
    if (kept) target.moveBefore!(frame.element, null); else target.append(frame.element);
    live.current = frame;
    frame.onChange = () => { immersive.current?.(frame.immersive); redraw(); };
    frame.onChange();
    return () => {
      immersive.current?.(false);
      live.current = undefined;
      if (fit) frame.end(); else parking.put(key, frame);
    };
    // The title may change while it is shown; that starts nothing anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access, key, attempt, stopped, fit]);
  useLayoutEffect(() => { live.current?.update(props); });

  // A frame that is busy forever cannot answer. In a process of its own it does not hold up this page.
  useEffect(() => {
    if (stopped) return;
    let late: ReturnType<typeof setTimeout> | undefined;
    const ping = () => {
      const channel = live.current?.channel;
      if (!channel || late) return;
      late = setTimeout(() => setStuck(true), PATIENCE_MS);
      channel.call('ping').then(() => { clearTimeout(late); late = undefined; setStuck(false); }, () => { clearTimeout(late); late = undefined; });
    };
    const timer = setInterval(ping, PING_MS);
    return () => { clearInterval(timer); clearTimeout(late); };
  }, [attempt, stopped, key]);

  const restart = () => { live.current?.end(); live.current = undefined; setStuck(false); setStopped(false); again(); };
  const stop = () => { live.current?.end(); setStuck(false); setStopped(true); };
  const failure = live.current?.failure;
  const lost = !stopped && !failure && !!live.current?.lost;
  const loading = !stopped && !failure && !lost && !live.current?.ready;
  return <div className={fit ? 'relative w-full' : 'relative flex min-h-0 min-w-0 flex-1'} style={fit ? { height: live.current?.height ?? 48 } : undefined} data-plugin-slot={id} aria-busy={loading}>
    <div ref={slot} className="size-full min-w-0 flex-1" hidden={stopped || lost || !!failure} />
    {loading && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><Spinner className="size-5 text-muted-foreground" /></div>}
    {(stuck || stopped || lost || failure) && <div role="alert" className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-background p-3 text-sm">
      <span className="min-w-0 flex-1">{failure ? `${title} could not start: ${failure}` : stopped ? `${title} was stopped.` : lost ? `${title} ended unexpectedly.` : `${title} does not respond.`}</span>
      {stuck && !lost && !failure && <Button size="sm" variant="outline" onClick={stop}>Stop it</Button>}
      <Button size="sm" onClick={restart}>Start again</Button>
    </div>}
  </div>;
}
