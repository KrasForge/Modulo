import { useState } from 'react';
import { CalendarCheck2, Check, X } from 'lucide-react';
import { Button, Input, cn } from '@/ui';

/** A block's time on one day; click to change it for that day only. */
export function DayBlockTimeEditor({ start, end, synced, onSave, className }: {
  start: string; end: string; synced?: boolean; onSave: (start: string, end: string) => Promise<void> | void; className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draftStart, setDraftStart] = useState(start);
  const [draftEnd, setDraftEnd] = useState(end);
  const [saving, setSaving] = useState(false);
  if (!editing) {
    return (
      <button type="button" className={cn('inline-flex items-center gap-1 rounded px-1 font-mono text-xs text-muted-foreground hover:bg-muted hover:text-foreground', className)}
        aria-label={`Change time ${start} to ${end} for this day`} title={synced ? 'Also in the calendar. Click to change for this day.' : 'Click to change for this day.'}
        onClick={() => { setDraftStart(start); setDraftEnd(end); setEditing(true); }}>
        {start}–{end}{synced && <CalendarCheck2 className="size-3" aria-label="In the calendar" />}
      </button>
    );
  }
  const save = async () => {
    if (!/^\d{2}:\d{2}$/.test(draftStart) || !/^\d{2}:\d{2}$/.test(draftEnd) || draftStart === draftEnd) return;
    setSaving(true);
    try { await onSave(draftStart, draftEnd); setEditing(false); } finally { setSaving(false); }
  };
  return (
    <span className="inline-flex items-center gap-1">
      <Input type="time" aria-label="Starts" value={draftStart} onChange={(event) => setDraftStart(event.target.value)} className="h-7 w-[6.5rem] px-1.5 font-mono text-xs" />
      <span className="text-xs text-muted-foreground">to</span>
      <Input type="time" aria-label="Ends" value={draftEnd} onChange={(event) => setDraftEnd(event.target.value)} className="h-7 w-[6.5rem] px-1.5 font-mono text-xs"
        onKeyDown={(event) => { if (event.key === 'Enter') void save(); if (event.key === 'Escape') setEditing(false); }} />
      <Button size="icon-sm" variant="ghost" aria-label="Save time" disabled={saving} onClick={() => void save()}><Check className="size-3.5" /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => setEditing(false)}><X className="size-3.5" /></Button>
    </span>
  );
}
