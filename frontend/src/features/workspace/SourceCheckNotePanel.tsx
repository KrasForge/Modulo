// Creation: sentences in a draft that state facts without a citation, link or footnote.
import { useMemo } from 'react';
import { Quote } from 'lucide-react';
import type { NotePanelProps } from './plugins/types';
import { unsupportedSentences } from './batchThreeInsights';

export function SourceCheckNotePanel({ note }: NotePanelProps) {
  const flagged = useMemo(() => unsupportedSentences(note.content ?? ''), [note.content]);
  if (!flagged.length) return null;
  return <details className="rounded-md border border-border p-2 text-xs">
    <summary className="flex cursor-pointer items-center gap-1.5 font-medium"><Quote className="size-3.5 text-warning" aria-hidden="true" />{flagged.length} {flagged.length === 1 ? 'claim has' : 'claims have'} no source</summary>
    <p className="mt-1 text-muted-foreground">Cite it ([@key], a link or a footnote), soften it, or cut it before publishing.</p>
    <ul className="mt-1.5 space-y-1.5">{flagged.slice(0, 20).map((item, index) => <li key={index}><p>“{item.sentence}”</p><p className="text-xxs text-muted-foreground">{item.reason}</p></li>)}</ul>
  </details>;
}
