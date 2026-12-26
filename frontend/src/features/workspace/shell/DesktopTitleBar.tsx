import { useEffect, useState, type CSSProperties } from 'react';
import { Copy, Minus, Search, Square, X } from 'lucide-react';
import { desktopServices } from '@/platform';
import { cn } from '@/ui';

const DRAG_STYLE = { WebkitAppRegion: 'drag' } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export interface DesktopTitleBarProps {
  hubLabel?: string;
  screenLabel?: string;
  onOpenSearch: () => void;
  onHome: () => void;
}

/**
 * Integrated frameless Electron window title bar (`desktop/main.js` sets `frame: false`).
 * Renders only when `windowControls` are exposed by the desktop preload script, so web
 * and mobile builds stay untouched.
 */
export function DesktopTitleBar({ hubLabel, screenLabel, onOpenSearch, onHome }: DesktopTitleBarProps) {
  const desktop = desktopServices();
  const controls = desktop?.windowControls;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return;
    let active = true;
    void controls.isMaximized().then((value) => { if (active) setMaximized(value); }).catch(() => {});
    const unsubscribe = controls.onStateChange(({ maximized: next }) => {
      if (active) setMaximized(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [controls]);

  if (!controls) return null;

  const isMac = desktop?.platform === 'darwin';
  const showScreen = Boolean(screenLabel && screenLabel !== hubLabel && screenLabel !== 'Overview');

  return (
    <header
      aria-label="Window title bar"
      style={DRAG_STYLE}
      onDoubleClick={() => void controls.toggleMaximize()}
      className={cn(
        'hidden h-9 shrink-0 select-none items-center border-b border-border/80 bg-surface/95 text-xs text-muted-foreground md:flex',
        isMac ? 'pl-20 pr-2' : 'pl-3 pr-0',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          style={NO_DRAG_STYLE}
          onClick={onHome}
          className="inline-flex items-center gap-2 rounded px-1.5 py-0.5 text-foreground/90 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span className="inline-flex size-4 items-center justify-center rounded-[4px] bg-primary/15 text-[10px] font-bold leading-none text-primary">
            M
          </span>
          <span className="font-semibold tracking-tight">Modulo</span>
        </button>
        {hubLabel && (
          <>
            <span className="text-border-strong" aria-hidden="true">/</span>
            <span className="truncate font-medium text-foreground/80">{hubLabel}</span>
          </>
        )}
        {showScreen && (
          <>
            <span className="text-border-strong" aria-hidden="true">/</span>
            <span className="truncate text-muted-foreground">{screenLabel}</span>
          </>
        )}
      </div>

      <button
        type="button"
        style={NO_DRAG_STYLE}
        onClick={onOpenSearch}
        aria-label="Search and commands"
        className="mx-3 flex h-6 w-64 max-w-[32vw] items-center gap-2 rounded-md border border-border/80 bg-surface-2/70 px-2.5 text-xxs text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <Search className="size-3 shrink-0 opacity-70" aria-hidden="true" />
        <span className="flex-1 truncate text-left">Search or jump…</span>
        <kbd className="rounded border border-border/70 bg-background/60 px-1 py-0.2 font-mono text-[10px] text-muted-foreground/90">
          {isMac ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>

      <div className="flex flex-1 items-center justify-end">
        {!isMac && (
          <div style={NO_DRAG_STYLE} className="flex h-9 items-center">
            <button
              type="button"
              aria-label="Minimize window"
              onClick={() => void controls.minimize()}
              className="flex h-9 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Minus className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={maximized ? 'Restore window' : 'Maximize window'}
              onClick={() => void controls.toggleMaximize()}
              className="flex h-9 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {maximized ? (
                <Copy className="size-3 -scale-x-100" aria-hidden="true" />
              ) : (
                <Square className="size-3" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label="Close window"
              onClick={() => void controls.close()}
              className="flex h-9 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
