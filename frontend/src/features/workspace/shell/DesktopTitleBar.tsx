import { useEffect, useState, type CSSProperties } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { desktopServices } from '@/platform';
import { cn } from '@/ui';

const DRAG_STYLE = { WebkitAppRegion: 'drag' } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export interface DesktopTitleBarProps {
  hubLabel?: string;
  screenLabel?: string;
}

/**
 * Minimal frameless Electron window title bar (`desktop/main.js` sets `frame: false`).
 * Keeps only a subtle current-view breadcrumb and native-feeling window controls;
 * Modulo mark and Search already live on the left rail.
 */
export function DesktopTitleBar({ hubLabel, screenLabel }: DesktopTitleBarProps) {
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
  const primary = hubLabel ?? screenLabel ?? '';

  return (
    <header
      aria-label="Window title bar"
      style={DRAG_STYLE}
      onDoubleClick={() => void controls.toggleMaximize()}
      className={cn(
        'hidden h-8 shrink-0 select-none items-center border-b border-border/70 bg-surface/90 text-xs text-muted-foreground md:flex',
        isMac ? 'pl-20 pr-3' : 'pl-3 pr-0',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {primary && <span className="truncate font-medium text-foreground/80">{primary}</span>}
        {hubLabel && showScreen && (
          <>
            <span className="text-border-strong" aria-hidden="true">/</span>
            <span className="truncate text-muted-foreground">{screenLabel}</span>
          </>
        )}
      </div>

      {!isMac && (
        <div style={NO_DRAG_STYLE} className="flex h-8 shrink-0 items-center">
          <button
            type="button"
            aria-label="Minimize window"
            onClick={() => void controls.minimize()}
            className="flex h-8 w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Minus className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={maximized ? 'Restore window' : 'Maximize window'}
            onClick={() => void controls.toggleMaximize()}
            className="flex h-8 w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
            className="flex h-8 w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </header>
  );
}
