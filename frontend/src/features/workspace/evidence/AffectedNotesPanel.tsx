import { useEffect, useState } from 'react';
import type { NotePanelProps } from '../plugins/types';
import { describeChange, evidenceApi, type AffectedNote } from './evidence';

/** All notes whose evidence changed, whichever note is open. Nothing is shown while there are none. */
export function AffectedNotesPanel({ note, onSelectNote }: NotePanelProps) {
  const [notes, setNotes] = useState<AffectedNote[]>([]);
  useEffect(() => {
    let current = true;
    const load = () => evidenceApi.affected().then((found) => { if (current) setNotes(found); }, () => undefined);
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => { current = false; clearInterval(timer); };
  }, [note.id]);
  if (!notes.length) return null;
  return (
    <section aria-label="Evidence changed" className="rounded-md border border-warning/50 bg-warning/10 p-3 text-xs">
      <h3 className="mb-2 font-semibold">Evidence changed</h3>
      <ul className="space-y-2">
        {notes.map((one) => (
          <li key={`${one.noteId}:${one.claim}:${one.area}`}>
            {one.noteId === note.id ? <span className="font-medium">This note</span>
              : <button type="button" className="font-medium text-primary-hover underline" onClick={() => onSelectNote?.(one.noteId)}>{one.title || 'Untitled Note'}</button>}
            <p className="text-muted-foreground">“{one.claim}” {describeChange(one.change)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
