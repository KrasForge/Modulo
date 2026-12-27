// Creation: sentences in a draft that state facts without a citation, link or footnote.
import { useMemo } from 'react';
import { CheckCircle2, Quote } from 'lucide-react';
import type { NotePanelProps } from './plugins/types';
import { unsupportedSentences } from './batchThreeInsights';

export function SourceCheckNotePanel({ note }: NotePanelProps) {
  const flagged = useMemo(() => unsupportedSentences(note.markdownContent ?? note.content ?? ''), [note.content, note.markdownContent]);
  if (!flagged.length) {
    return (
      <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5 font-medium text-success">
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          All clear
        </div>
        <p className="mt-1 leading-relaxed">No unsupported factual claims were flagged in this note.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-1.5 font-medium">
        <Quote className="size-3.5 text-warning" aria-hidden="true" />
        {flagged.length} {flagged.length === 1 ? 'claim has' : 'claims have'} no source
      </div>
      <p className="text-muted-foreground">Cite it (<code className="rounded bg-surface-2 px-1 py-0.5 font-mono">[@key]</code>, a link or a footnote), soften it, or cut it before publishing.</p>
      <ul className="space-y-2">
        {flagged.slice(0, 20).map((item, index) => (
          <li key={index} className="rounded-md border border-border/70 bg-surface/50 p-2">
            <p className="text-foreground">“{item.sentence}”</p>
            <p className="mt-1 text-xxs text-muted-foreground">{item.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
