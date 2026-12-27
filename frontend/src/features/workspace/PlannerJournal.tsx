// The day's Journal entry in the Planner's Day sidebar (2026-11-23). Journal replaces the PARA and
// Weekly reviews: a weekly entry carries wins, friction and next focus, the review checklist, and the
// PARA signals (projects without a next action, areas needing attention, unprocessed captures…).
import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, NotebookPen, Star } from 'lucide-react';
import { Button, Checkbox, Textarea, cn } from '@/ui';
import { emptyLifeCollection, type LifeRecord } from './lifeStore';
import { reviewSignals } from './para';
import { useLifeCollection } from './useLifeCollection';
import { useParaStore } from './useParaStore';
import { dateOf } from './plannerDayUtils';
import { openJournal, useJournalKey } from './journal/useJournal';
import { JOURNAL_PLUGIN_ID, newJournalEntry, type EntryKind } from './plannerJournalModel';

/** Textarea that saves on blur, so typing never races the shared record. */
function FieldBox({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="flex flex-col gap-1 text-xxs font-medium text-muted-foreground">
      {label}
      <Textarea
        value={draft}
        rows={2}
        className="min-h-[3.25rem] resize-none rounded-lg border-border/70 bg-background/70 text-xs text-foreground focus-visible:bg-background"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== value) onSave(draft); }}
      />
    </label>
  );
}

function EntryEditor({ entry, signals, onChange }: { entry: LifeRecord; signals: string[]; onChange: (next: LifeRecord) => void }) {
  const weekly = entry.category === 'Weekly';
  const complete = entry.status === 'Complete';
  const setValue = (key: string, value: string) => onChange({ ...entry, values: { ...entry.values, [key]: value } });
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border/55 bg-surface/40 p-2.5">
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xxs font-medium text-muted-foreground">
          {weekly ? 'Weekly review' : 'Daily'}
        </span>
        <div className="ml-auto flex items-center" role="group" aria-label="Mood">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              aria-label={`Mood ${value}`}
              aria-pressed={(entry.rating ?? 0) >= value}
              onClick={() => onChange({ ...entry, rating: entry.rating === value ? 0 : value })}
              className="p-0.5 text-muted-foreground/60 transition-colors hover:text-foreground"
            >
              <Star className={cn('size-3.5', (entry.rating ?? 0) >= value && 'fill-current text-warning')} />
            </button>
          ))}
        </div>
      </div>
      {weekly ? (
        <>
          <FieldBox label="Wins" value={entry.values.wins ?? ''} onSave={(value) => setValue('wins', value)} />
          <FieldBox label="Friction" value={entry.values.friction ?? ''} onSave={(value) => setValue('friction', value)} />
          <FieldBox label="Next focus" value={entry.values.nextFocus ?? ''} onSave={(value) => setValue('nextFocus', value)} />
          {signals.length > 0 && (
            <ul className="flex flex-col gap-0.5 rounded-lg border border-warning/35 bg-warning/5 p-2 text-xxs text-muted-foreground" aria-label="Review signals">
              {signals.slice(0, 6).map((signal) => <li key={signal} className="truncate" title={signal}>{signal}</li>)}
              {signals.length > 6 && <li>+{signals.length - 6} more</li>}
            </ul>
          )}
          <div className="flex flex-col gap-1.5">
            {entry.checklist.map((item) => (
              <label key={item.id} className="flex items-start gap-2 text-xs">
                <Checkbox checked={item.done} onCheckedChange={(checked) => onChange({ ...entry, checklist: entry.checklist.map((step) => step.id === item.id ? { ...step, done: checked === true } : step) })} />
                <span className={item.done ? 'text-muted-foreground line-through' : ''}>{item.title}</span>
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <FieldBox label="How was the day?" value={entry.notes ?? ''} onSave={(value) => onChange({ ...entry, notes: value })} />
          <FieldBox label="Gratitude" value={entry.values.gratitude ?? ''} onSave={(value) => setValue('gratitude', value)} />
          <FieldBox label="Lesson or insight" value={entry.values.lesson ?? ''} onSave={(value) => setValue('lesson', value)} />
        </>
      )}
      <Button
        size="sm"
        variant={complete ? 'ghost' : 'outline'}
        className="h-7 self-start rounded-md px-2.5 text-xs"
        onClick={() => onChange({ ...entry, status: complete ? 'Draft' : 'Complete' })}
      >
        {complete && <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />}
        {complete ? 'Completed · Reopen' : 'Mark complete'}
      </Button>
    </div>
  );
}

/** Day sidebar card with the date's journal entries; a weekly review is suggested on Sundays. */
export function PlannerJournal({ date, onOpenJournal }: { date: string; onOpenJournal: () => void }) {
  const [collection, persist, ready] = useLifeCollection(JOURNAL_PLUGIN_ID);
  const open = useJournalKey() !== undefined;
  const [para] = useParaStore();
  const entries = (collection ?? emptyLifeCollection()).records.filter((record) => record.date === date);
  const signals = reviewSignals(para);
  const sunday = dateOf(date).getDay() === 0;
  const add = (kind: EntryKind) => persist((current) => ({ ...current, records: [newJournalEntry(date, kind, kind === 'Weekly' ? signals : []), ...current.records] }));
  const update = (next: LifeRecord) => persist((current) => ({ ...current, records: current.records.map((record) => record.id === next.id ? next : record) }));
  const hasDaily = entries.some((entry) => entry.category !== 'Weekly');
  const hasWeekly = entries.some((entry) => entry.category === 'Weekly');

  return (
    <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
      <div className="mb-2.5 flex items-center gap-2">
        <NotebookPen className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <h3 className="text-xs font-semibold tracking-tight text-foreground">Journal</h3>
        <Button size="sm" variant="ghost" className="ml-auto h-6 px-1.5 text-xxs text-muted-foreground hover:text-foreground" onClick={onOpenJournal}>
          All <ArrowRight className="size-3" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-col gap-2.5">
        {entries.map((entry) => <EntryEditor key={entry.id} entry={entry} signals={signals} onChange={update} />)}
        {!open && (
          <Button size="sm" variant="outline" className="h-7 self-start rounded-lg text-xs" onClick={openJournal}>
            Unlock journal
          </Button>
        )}
        {open && (!hasDaily || !hasWeekly) && (
          <div className="flex flex-wrap gap-1.5">
            {!hasDaily && <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" disabled={!ready} onClick={() => add('Daily')}>Write entry</Button>}
            {!hasWeekly && <Button size="sm" variant={sunday ? 'primary' : 'ghost'} className="h-7 rounded-lg text-xs" disabled={!ready} onClick={() => add('Weekly')}>Weekly review</Button>}
          </div>
        )}
      </div>
    </section>
  );
}
