import type { ReactNode } from 'react';
import { cn } from '@/ui';

/** The layout of a tab in Software Engineering and in Homelab & Oikos Ops: a canvas, and an inspector of 22rem beside it. */
export function WorkbenchView({ title, toolbar, strip, notice, children, inspector, wide = false }: { title: string; toolbar?: ReactNode; strip?: ReactNode; notice?: ReactNode; children: ReactNode; inspector?: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {toolbar && <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">{toolbar}</div>}
      {strip}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={cn('mx-auto grid w-full gap-5 p-4 lg:p-6', wide ? 'max-w-none' : 'max-w-6xl', Boolean(inspector) && 'xl:grid-cols-[minmax(0,1fr)_22rem]')}>
          <div className="flex min-w-0 flex-col gap-4">
            <h2 className="sr-only">{title}</h2>
            {notice}
            {children}
          </div>
          {inspector && <aside aria-label="Details" className="flex min-w-0 flex-col gap-4">{inspector}</aside>}
        </div>
      </div>
    </div>
  );
}

/** What a tab says when its source did not answer. It never shows an example instead. */
export function NoSource({ children }: { children: ReactNode }) {
  return <p className="px-3 py-4 text-xs text-muted-foreground">{children}</p>;
}
