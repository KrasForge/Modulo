import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/ui';
import { useInHubTopBar } from '../plugins/hubChrome';

/**
 * Frame for the workspace tools: a compact header bar (icon, title, one-line description, actions),
 * an optional toolbar row for tabs and filters, and a scrolling body.
 */
export function ToolPage({ title, description, icon: Icon, actions, toolbar, children, notice, wide }: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
  notice?: ReactNode;
  /** Use the full width instead of a reading column. */
  wide?: boolean;
}) {
  const inHubTopBar = useInHubTopBar();
  if (inHubTopBar) {
    return (
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className={cn('mx-auto space-y-4 p-4 sm:p-6', wide ? 'max-w-7xl' : 'max-w-4xl')}>
            {(description || actions || toolbar) ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <h1 className="sr-only">{title}</h1>
                    {description && <p className="text-xs text-muted-foreground">{description}</p>}
                  </div>
                  {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                </div>
                {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
              </div>
            ) : (
              <h1 className="sr-only">{title}</h1>
            )}
            {notice}
            {children}
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">{title}</h1>
          {description && <p className="truncate text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {toolbar && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">{toolbar}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto space-y-4 p-4 sm:p-6', wide ? 'max-w-7xl' : 'max-w-4xl')}>
          {notice}
          {children}
        </div>
      </div>
    </main>
  );
}

/** Centered empty state for tool bodies. */
export function ToolEmpty({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      {Icon && <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon className="size-5" aria-hidden="true" /></span>}
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      {children && <p className="mt-1 max-w-md text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Tab-like filter buttons with counts, used in tool toolbars. */
export function FilterTabs<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (value: T) => void; options: { value: T; label: string; count?: number }[]; label: string;
}) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}
          className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors', value === option.value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {option.label}{option.count != null && <span className="ml-1.5 tabular-nums text-muted-foreground">{option.count}</span>}
        </button>
      ))}
    </nav>
  );
}
