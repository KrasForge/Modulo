import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ageText, tableAges, type TableAge } from './ages';

const SHOWS: Record<string, { view: TableAge['view']; label: string }> = { finance: { view: 'finance', label: 'Bank statement from Metron' }, 'fitness-food': { view: 'training', label: 'Training load from Metron' } };

/** Above the views of a part of Life: how old is what Metron has for it. Nothing at all without Metron. */
export function MetronAge({ part }: { part?: string }) {
  const [ages, setAges] = useState<TableAge[] | null>(null);
  const shows = part ? SHOWS[part] : undefined, wanted = shows !== undefined;
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    tableAges(controller.signal).then(setAges, () => { if (!controller.signal.aborted) setAges(null); });
    return () => controller.abort();
  }, [wanted]);
  const age = shows && ages?.find((one) => one.view === shows.view);
  if (!age) return null;
  const { text, warn } = ageText(age);
  return <p role="status" className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/20 px-4 py-1 text-xs text-muted-foreground">
    {warn && <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden="true" />}<span className="font-medium text-foreground/80">{shows.label}</span><span className="min-w-0">{text}</span>
  </p>;
}
