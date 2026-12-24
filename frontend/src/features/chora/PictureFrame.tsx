import { useId, useState, type ReactNode } from 'react';
import { Table2 } from 'lucide-react';
import { Button, cn } from '@/ui';

/** What all pictures share: controls above, the canvas, a sentence on what is selected, and the same data as a table. */
export function PictureFrame({ label, controls, canvas, status, table, error, fallback, fill = false }: {
  label: string; controls: ReactNode; canvas: ReactNode; status: ReactNode; table: () => ReactNode; error?: string; fallback?: ReactNode; fill?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = open || !!error;
  return (
    <section aria-label={label} className={cn('bg-background', fill ? 'flex min-h-0 flex-1 flex-col' : 'rounded-md border border-border')}>
      <div className="flex flex-wrap items-center gap-1 border-b border-border p-1.5">
        {!error && controls}
        <Button className="ml-auto" size="sm" variant="outline" aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!open)}><Table2 aria-hidden /> Table</Button>
      </div>
      {error
        ? <div className="p-3 text-sm">{fallback}<p role="status" className="mt-2">This browser cannot draw the picture ({error}). The table has the same data.</p></div>
        : canvas}
      <div role="status" aria-live="polite" className="min-h-9 border-t border-border px-3 py-2 text-sm">{status}</div>
      <div id={id} hidden={!shown} className="max-h-80 shrink-0 overflow-auto border-t border-border" tabIndex={shown ? 0 : -1} role="region" aria-label={`${label}, table`}>{shown && table()}</div>
    </section>
  );
}
