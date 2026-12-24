import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Columns2, List, Waypoints } from 'lucide-react';
import { Alert, AlertDescription, Button, Spinner, cn } from '@/ui';
import { message, noCanvas } from './simulator';

export type Shown = 'list' | 'split' | 'canvas';
const FORMS = [['list', 'List', List], ['split', 'Split', Columns2], ['canvas', 'Canvas', Waypoints]] as const;

/** A canvas that fails takes nothing else with it. */
class Guard extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) { return { error: message(error) }; }
  render() {
    return this.state.error ? <Alert variant="destructive" className="m-3"><AlertDescription>The canvas failed: {this.state.error}. The list has the same content.</AlertDescription></Alert> : this.props.children;
  }
}

/**
 * The same records as a list, as a picture, or both. What was opened stays loaded, so changing between them only shows
 * and hides; the engine is loaded with the first canvas. Selection and filters belong to the caller, which gives them to both.
 */
export function ViewSwitch({ label, list, canvas, start = 'list', bar = true, fill = false, className }: {
  label: string; list: ReactNode | ((shown: Shown) => ReactNode); canvas: (show: (next: Shown) => void) => ReactNode; start?: Shown;
  /** Without the bar only the list is there, for a phone that shows one record. */
  bar?: boolean;
  /** Takes the height that is there instead of the height of its content. */
  fill?: boolean; className?: string;
}) {
  const [refused, setRefused] = useState(() => (start === 'list' ? undefined : noCanvas()));
  const [shown, setShown] = useState<Shown>(refused ? 'list' : start);
  const [opened, setOpened] = useState(shown !== 'list');
  const show = (next: Shown) => {
    if (next !== 'list' && !opened) {
      const why = noCanvas();
      setRefused(why);
      if (why) return;
      setOpened(true);
    }
    setShown(next);
  };
  // An address can ask for the canvas while the view is already there.
  const asked = useRef(start);
  useEffect(() => {
    if (asked.current !== start && start !== 'list') show(start);
    asked.current = start;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  const form = bar ? shown : 'list';
  return (
    <div className={cn('flex min-w-0 flex-col', fill && 'min-h-0 flex-1', className)} data-shown={form}>
      {bar && <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-2 py-1">
        <div role="group" aria-label={`${label}: view`} className="flex flex-wrap gap-1">
          {FORMS.map(([one, name, Icon]) => (
            <Button key={one} type="button" size="sm" variant={shown === one ? 'secondary' : 'ghost'} aria-pressed={shown === one} className="coarse:min-h-12" onClick={() => show(one)}><Icon aria-hidden="true" />{name}</Button>
          ))}
        </div>
        {refused && <p role="status" className="text-xs text-muted-foreground">There is no canvas here: {refused}. The list has the same content.</p>}
      </div>}
      <div className={cn('flex min-w-0', fill && 'min-h-0 flex-1', form === 'split' && 'flex-col lg:flex-row')}>
        <div className={cn('min-w-0 flex-1', fill && 'flex min-h-0')} style={form === 'canvas' ? { display: 'none' } : undefined}>{typeof list === 'function' ? list(form) : list}</div>
        {opened && (
          <div className={cn('min-w-0 flex-1', fill && 'flex min-h-0 flex-col')} style={form === 'list' ? { display: 'none' } : undefined}>
            <Guard><Suspense fallback={<div role="status" className="flex items-center gap-2 p-4 text-sm"><Spinner /> Loading the canvas</div>}>{canvas(show)}</Suspense></Guard>
          </div>
        )}
      </div>
    </div>
  );
}
