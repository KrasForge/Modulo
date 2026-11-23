// The day's Journal entry in the Planner's Day sidebar (2026-11-23). Journal replaces the PARA and
// Weekly reviews: a weekly entry carries wins, friction and next focus, the review checklist, and the
// PARA signals (projects without a next action, areas needing attention, unprocessed captures…).
import { useEffect, useState } from 'react';
import { ArrowRight, NotebookPen, Star } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Checkbox, Textarea, cn } from '@/ui';
import { JOURNAL_CONFIG } from './lifeConfigs';
import { emptyLifeCollection, newLifeId, type LifeRecord } from './lifeStore';
import { REVIEW_CHECKLIST, reviewSignals } from './para';
import { useLifeCollection } from './useLifeCollection';
import { useParaStore } from './useParaStore';
import { dateOf } from './plannerDayUtils';

export const JOURNAL_PLUGIN_ID = JOURNAL_CONFIG.id;
type EntryKind = 'Daily' | 'Weekly';

export function newJournalEntry(date: string, kind: EntryKind, signals: string[] = []): LifeRecord {
  return {
    id: newLifeId('record'),
    title: kind === 'Weekly' ? `Weekly review ${date}` : `Journal ${date}`,
    status: 'Draft', category: kind, date, recurrence: 'Once', favorite: false, tags: [], values: {}, log: [],
    checklist: kind === 'Weekly' ? REVIEW_CHECKLIST.map((title) => ({ id: newLifeId('check'), title, done: false })) : [],
    ...(kind === 'Weekly' && signals.length ? { notes: `Signals when the review started:\n${signals.map((signal) => `- ${signal}`).join('\n')}` } : {}),
  };
}

/** Textarea that saves on blur, so typing never races the shared record. */
function FieldBox({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">{label}
      <Textarea value={draft} rows={2} className="text-sm" onChange={(event) => setDraft(event.target.value)} onBlur={() => { if (draft !== value) onSave(draft); }} />
    </label>
  );
}

function EntryEditor({ entry, signals, onChange }: { entry: LifeRecord; signals: string[]; onChange: (next: LifeRecord) => void }) {
  const weekly = entry.category === 'Weekly';
  const setValue = (key: string, value: string) => onChange({ ...entry, values: { ...entry.values, [key]: value } });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Badge variant="outline">{weekly ? 'Weekly review' : 'Daily'}</Badge>
        <div className="ml-auto flex" role="group" aria-label="Mood">
          {[1, 2, 3, 4, 5].map((value) => (
            <button key={value} type="button" aria-label={`Mood ${value}`} aria-pressed={(entry.rating ?? 0) >= value}
              onClick={() => onChange({ ...entry, rating: entry.rating === value ? 0 : value })}
              className="p-0.5 text-muted-foreground hover:text-foreground">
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
            <ul className="flex flex-col gap-0.5 rounded-md border border-warning/40 p-2 text-xxs text-muted-foreground" aria-label="Review signals">
              {signals.slice(0, 8).map((signal) => <li key={signal} className="truncate" title={signal}>{signal}</li>)}
              {signals.length > 8 && <li>+{signals.length - 8} more</li>}
            </ul>
          )}
          <div className="flex flex-col gap-1">
            {entry.checklist.map((item) => (
              <label key={item.id} className="flex items-start gap-1.5 text-xs">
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
      <Button size="sm" variant={entry.status === 'Complete' ? 'ghost' : 'outline'} className="self-start" onClick={() => onChange({ ...entry, status: entry.status === 'Complete' ? 'Draft' : 'Complete' })}>
        {entry.status === 'Complete' ? 'Reopen' : 'Mark complete'}
      </Button>
    </div>
  );
}

/** Day sidebar card with the date's journal entries; a weekly review is suggested on Sundays. */
export function PlannerJournal({ date, onOpenJournal }: { date: string; onOpenJournal: () => void }) {
  const [collection, persist, ready] = useLifeCollection(JOURNAL_PLUGIN_ID);
  const [para] = useParaStore();
  const entries = (collection ?? emptyLifeCollection()).records.filter((record) => record.date === date);
  const signals = reviewSignals(para);
  const sunday = dateOf(date).getDay() === 0;
  const add = (kind: EntryKind) => persist((current) => ({ ...current, records: [newJournalEntry(date, kind, kind === 'Weekly' ? signals : []), ...current.records] }));
  const update = (next: LifeRecord) => persist((current) => ({ ...current, records: current.records.map((record) => record.id === next.id ? next : record) }));
  const hasDaily = entries.some((entry) => entry.category !== 'Weekly');
  const hasWeekly = entries.some((entry) => entry.category === 'Weekly');
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 p-4 pb-2">
        <NotebookPen className="size-4 text-muted-foreground" aria-hidden="true" />
        <CardTitle className="text-sm">Journal</CardTitle>
        <Button size="sm" variant="ghost" className="ml-auto h-6 px-1 text-xs" onClick={onOpenJournal}>All <ArrowRight aria-hidden="true" /></Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-4 pt-0">
        {entries.map((entry) => <EntryEditor key={entry.id} entry={entry} signals={signals} onChange={update} />)}
        <div className="flex flex-wrap gap-1">
          {!hasDaily && <Button size="sm" variant="outline" disabled={!ready} onClick={() => add('Daily')}>Write entry</Button>}
          {!hasWeekly && <Button size="sm" variant={sunday ? 'primary' : 'ghost'} disabled={!ready} onClick={() => add('Weekly')}>Weekly review</Button>}
        </div>
      </CardContent>
    </Card>
  );
}
