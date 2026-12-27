// Bespoke Journal & Reflection view: calm split-pane writing canvas with month-grouped
// entry timeline, mood stars, Daily & Weekly review prompts, and live PARA signals.
// Uses the encrypted `journal-reflection` store (wrapped by JournalGate).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CheckCircle2, NotebookPen, Plus, Search, Sparkles, Star, Trash2, X,
} from 'lucide-react';
import { Button, Checkbox, Input, ScrollArea, Textarea, cn, useToast } from '@/ui';
import { emptyLifeCollection, type LifeRecord } from '../../features/workspace/lifeStore';
import { useLifeCollection } from '../../features/workspace/useLifeCollection';
import { useParaStore } from '../../features/workspace/useParaStore';
import { reviewSignals } from '../../features/workspace/para';
import { JOURNAL_PLUGIN_ID, newJournalEntry, type EntryKind } from '../../features/workspace/plannerJournalModel';
import { useInHubTopBar } from '../../features/workspace/plugins/hubChrome';
import { isoDate } from '../../features/workspace/planner';

type FilterKind = 'All' | 'Daily' | 'Weekly';

function monthHeading(dateIso?: string): string {
  if (!dateIso) return 'Undated';
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return 'Undated';
  return parsed.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function prettyDate(dateIso?: string): string {
  if (!dateIso) return 'Untitled entry';
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function JournalWorkspaceView({ band }: { band?: ReactNode }) {
  const inHubTopBar = useInHubTopBar();
  const { toast } = useToast();
  const [collection, persist, ready] = useLifeCollection(JOURNAL_PLUGIN_ID);
  const [para] = useParaStore();
  const entries = useMemo(
    () => [...(collection ?? emptyLifeCollection()).records].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
    [collection],
  );
  const signals = useMemo(() => reviewSignals(para), [para]);
  const today = isoDate(new Date());

  const [filter, setFilter] = useState<FilterKind>('All');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedEntry = useMemo(
    () => entries.find((entry) => entry.id === selectedId) ?? entries[0] ?? null,
    [entries, selectedId],
  );

  const createEntry = (kind: EntryKind) => {
    const entry = newJournalEntry(today, kind, kind === 'Weekly' ? signals : []);
    if (persist((current) => ({ ...current, records: [entry, ...current.records] }))) {
      setSelectedId(entry.id);
      toast({ title: kind === 'Weekly' ? 'Started weekly review' : 'Started daily entry' });
    }
  };

  const updateEntry = (id: string, updater: (entry: LifeRecord) => LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.map((entry) => (entry.id === id ? updater(entry) : entry)),
    }));
  };

  const deleteEntry = (entry: LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.filter((item) => item.id !== entry.id),
    }));
    if (selectedId === entry.id) setSelectedId(null);
    toast({ title: 'Entry deleted' });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter === 'Daily' && entry.category === 'Weekly') return false;
      if (filter === 'Weekly' && entry.category !== 'Weekly') return false;
      if (!q) return true;
      return [entry.title, entry.date ?? '', entry.notes ?? '', Object.values(entry.values).join(' ')].join(' ').toLowerCase().includes(q);
    });
  }, [entries, filter, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, LifeRecord[]>();
    for (const entry of filtered) {
      const label = monthHeading(entry.date);
      const list = map.get(label);
      if (list) list.push(entry);
      else map.set(label, [entry]);
    }
    return [...map.entries()];
  }, [filtered]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Top Bar */}
      <header
        className={cn(
          'flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur',
          inHubTopBar && 'border-b-border/60',
        )}
      >
        {!inHubTopBar && (
          <div className="mr-1 flex items-center gap-2">
            <NotebookPen className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight">Journal</h2>
          </div>
        )}

        <div className="inline-flex items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="Journal entry kind">
          {(['All', 'Daily', 'Weekly'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={filter === kind}
              onClick={() => setFilter(kind)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                filter === kind ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {kind}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" className="h-8 gap-1.5 rounded-lg px-3 text-xs" disabled={!ready} onClick={() => createEntry('Daily')}>
            <Plus className="size-3.5" aria-hidden="true" />
            Daily entry
          </Button>
          <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg px-2.5 text-xs" disabled={!ready} onClick={() => createEntry('Weekly')}>
            <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Weekly review
          </Button>
        </div>
      </header>

      {band}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Entry Timeline */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-border/75 bg-card/35 lg:w-80">
          <div className="shrink-0 border-b border-border/60 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search journal…"
                aria-label="Search journal"
                className="h-8 rounded-lg border-border/75 bg-background/70 pl-8 text-xs shadow-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <ScrollArea className="flex-1">
            {grouped.length === 0 ? (
              <div className="px-4 py-12 text-center text-xs text-muted-foreground">
                {entries.length === 0 ? 'Start your first daily entry or weekly review above.' : 'No matching entries.'}
              </div>
            ) : (
              <div className="flex flex-col gap-4 p-2.5">
                {grouped.map(([monthLabel, monthEntries]) => (
                  <div key={monthLabel} className="flex flex-col gap-1">
                    <span className="px-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground/80">
                      {monthLabel}
                    </span>
                    {monthEntries.map((entry) => {
                      const active = selectedEntry?.id === entry.id;
                      const preview = entry.category === 'Weekly'
                        ? entry.values.wins || entry.values.nextFocus || 'Weekly review'
                        : entry.notes || entry.values.gratitude || entry.values.lesson || 'Empty entry';
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => setSelectedId(entry.id)}
                          className={cn(
                            'flex flex-col gap-1 rounded-xl px-2.5 py-2 text-left transition-colors',
                            active ? 'bg-primary/10 ring-1 ring-inset ring-primary/35' : 'hover:bg-surface-2/75',
                          )}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                              {entry.date ?? entry.title}
                            </span>
                            <div className="flex items-center gap-1">
                              {entry.category === 'Weekly' && (
                                <span className="rounded-full bg-info/15 px-1.5 py-px text-xxs font-medium text-info">Weekly</span>
                              )}
                              {entry.rating ? (
                                <span className="inline-flex items-center gap-0.5 text-xxs tabular-nums text-warning">
                                  <Star className="size-2.5 fill-current" aria-hidden="true" />
                                  {entry.rating}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <p className="line-clamp-2 text-xs text-muted-foreground">{preview}</p>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </aside>

        {/* Right Calm Writing Canvas */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          {selectedEntry ? (
            <JournalCanvas
              key={selectedEntry.id}
              entry={selectedEntry}
              signals={signals}
              onUpdate={(updater) => updateEntry(selectedEntry.id, updater)}
              onDelete={() => deleteEntry(selectedEntry)}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-muted-foreground">
                <NotebookPen className="size-6" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-base font-semibold">A quiet space to reflect</h3>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Write a daily entry for gratitude and lessons, or run a weekly review with live PARA signals.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" variant="primary" className="rounded-lg text-xs" disabled={!ready} onClick={() => createEntry('Daily')}>
                  Write today’s entry
                </Button>
                <Button size="sm" variant="outline" className="rounded-lg text-xs" disabled={!ready} onClick={() => createEntry('Weekly')}>
                  Start weekly review
                </Button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function JournalCanvas({
  entry,
  signals,
  onUpdate,
  onDelete,
}: {
  entry: LifeRecord;
  signals: string[];
  onUpdate: (updater: (current: LifeRecord) => LifeRecord) => void;
  onDelete: () => void;
}) {
  const weekly = entry.category === 'Weekly';
  const complete = entry.status === 'Complete';
  const [confirmDelete, setConfirmDelete] = useState(false);

  const setVal = (key: string, value: string) => {
    onUpdate((current) => ({ ...current, values: { ...current.values, [key]: value } }));
  };

  return (
    <ScrollArea className="flex-1">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-8">
        {/* Entry Hero Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className={cn(
                'rounded-full px-2 py-0.5 text-xxs font-medium',
                weekly ? 'bg-info/15 text-info' : 'bg-surface-2 text-muted-foreground',
              )}>
                {weekly ? 'Weekly review' : 'Daily entry'}
              </span>
              <input
                type="date"
                value={entry.date ?? ''}
                aria-label="Entry date"
                onChange={(event) => onUpdate((c) => ({ ...c, date: event.target.value || undefined }))}
                className="rounded-md bg-transparent font-mono text-xs text-muted-foreground outline-none hover:text-foreground"
              />
            </div>
            <h3 className="mt-1.5 text-2xl font-semibold tracking-tight">{prettyDate(entry.date)}</h3>
          </div>

          <div className="flex items-center gap-2">
            {/* Mood stars */}
            <div className="flex items-center rounded-lg border border-border/70 bg-surface/50 px-2 py-1" role="group" aria-label="Mood rating">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Mood ${value}`}
                  onClick={() => onUpdate((c) => ({ ...c, rating: c.rating === value ? 0 : value }))}
                  className="p-0.5 text-muted-foreground/60 hover:text-warning"
                >
                  <Star className={cn('size-4', (entry.rating ?? 0) >= value && 'fill-warning text-warning')} />
                </button>
              ))}
            </div>

            <Button
              size="sm"
              variant={complete ? 'outline' : 'primary'}
              className="h-8 gap-1.5 rounded-lg px-2.5 text-xs"
              onClick={() => onUpdate((c) => ({ ...c, status: complete ? 'Draft' : 'Complete' }))}
            >
              {complete && <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />}
              {complete ? 'Completed' : 'Mark complete'}
            </Button>
          </div>
        </div>

        {/* Prompts */}
        {weekly ? (
          <div className="flex flex-col gap-5">
            <PromptBox label="Wins & highlights" placeholder="What went well this week?" value={entry.values.wins ?? ''} onSave={(v) => setVal('wins', v)} />
            <PromptBox label="Friction & obstacles" placeholder="What slowed you down or drained energy?" value={entry.values.friction ?? ''} onSave={(v) => setVal('friction', v)} />
            <PromptBox label="Next week’s focus" placeholder="Top 1–3 outcomes for next week…" value={entry.values.nextFocus ?? ''} onSave={(v) => setVal('nextFocus', v)} />

            {signals.length > 0 && (
              <section className="rounded-xl border border-warning/35 bg-warning/[0.05] p-4">
                <h4 className="mb-2 text-xxs font-semibold uppercase tracking-wider text-warning">PARA review signals</h4>
                <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {signals.map((signal) => <li key={signal}>• {signal}</li>)}
                </ul>
              </section>
            )}

            {entry.checklist.length > 0 && (
              <section className="flex flex-col gap-2 rounded-xl border border-border/75 bg-card/60 p-4">
                <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Review checklist</h4>
                {entry.checklist.map((step) => (
                  <label key={step.id} className="flex items-center gap-2.5 rounded-lg px-2 py-1 text-sm hover:bg-surface-2/60">
                    <Checkbox
                      checked={step.done}
                      onCheckedChange={(checked) =>
                        onUpdate((c) => ({ ...c, checklist: c.checklist.map((s) => (s.id === step.id ? { ...s, done: checked === true } : s)) }))
                      }
                    />
                    <span className={step.done ? 'text-muted-foreground line-through' : ''}>{step.title}</span>
                  </label>
                ))}
              </section>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <PromptBox
              label="How was the day?"
              placeholder="Write freely about what happened, how you felt, and what mattered…"
              rows={6}
              value={entry.notes ?? ''}
              onSave={(v) => onUpdate((c) => ({ ...c, notes: v.trim() || undefined }))}
            />
            <PromptBox
              label="Gratitude"
              placeholder="Three small or big things you’re grateful for today…"
              rows={3}
              value={entry.values.gratitude ?? ''}
              onSave={(v) => setVal('gratitude', v)}
            />
            <PromptBox
              label="Lesson or insight"
              placeholder="One thing worth remembering or doing differently…"
              rows={3}
              value={entry.values.lesson ?? ''}
              onSave={(v) => setVal('lesson', v)}
            />
          </div>
        )}

        {/* Quiet footer delete */}
        <div className="flex justify-end pt-4">
          {confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={onDelete}>Delete entry</Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground hover:text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-3.5" aria-hidden="true" />
              Delete entry
            </Button>
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

function PromptBox({ label, placeholder, value, rows = 4, onSave }: { label: string; placeholder: string; value: string; rows?: number; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold tracking-tight text-foreground/90">{label}</span>
      <Textarea
        value={draft}
        rows={rows}
        placeholder={placeholder}
        className="rounded-xl border-border/70 bg-card/55 text-sm leading-relaxed focus-visible:bg-background"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== value) onSave(draft); }}
      />
    </label>
  );
}
