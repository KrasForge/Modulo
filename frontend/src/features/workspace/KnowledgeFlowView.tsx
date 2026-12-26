import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  Brain,
  Check,
  Compass,
  FileText,
  FlaskConical,
  HelpCircle,
  Home,
  Newspaper,
  Plus,
  Search,
} from 'lucide-react';
import { Badge, Button, Input, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId } from './lifeStore';
import { dueCards } from './researchInsights';
import { useHandoffs } from './useHandoffs';
import { STAGE_ENTRY, type Stage } from './knowledgeFlow';

const QUICK_STAGES: readonly { stage: Stage; label: string }[] = [
  { stage: 'Awareness', label: 'Awareness' },
  { stage: 'Exploration', label: 'Exploration' },
  { stage: 'Deep Research', label: 'Deep Research' },
  { stage: 'Problem-Solving', label: 'Problem-Solving' },
  { stage: 'Decision Support', label: 'Decisions' },
  { stage: 'Creation', label: 'Creation' },
];

function relativeTime(iso: string | undefined): string {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Knowledge Home: live dashboard for the Knowledge hub showing recent notes,
 * active research projects, open curiosity questions, due flashcards, read-later
 * count, and a 1-line quick capture for questions or URLs.
 */
export function KnowledgeFlowView({ data, onNewNote, onOpenNote, navigateView }: WorkspaceViewProps) {
  const [projects] = useLifeCollection('research-projects');
  const [questions, persistQuestions] = useLifeCollection('curiosity-backlog');
  const [flashcards] = useLifeCollection('flashcards-spaced-repetition');
  const [annotations] = useLifeCollection('reading-annotations');
  const [readLater, persistReadLater] = useLifeCollection('bookmark-read-later');
  const flow = useHandoffs();

  const [noteQuery, setNoteQuery] = useState('');
  const [capture, setCapture] = useState('');
  const [capturedNotice, setCapturedNotice] = useState('');

  const notes = useMemo(() => data?.notes ?? [], [data?.notes]);
  const recentNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    return [...notes]
      .filter((note) => {
        if (!q) return true;
        const tagText = (note.tags ?? []).map((t) => (typeof t === 'string' ? t : t.name)).join(' ');
        return `${note.title ?? ''} ${tagText}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (b.updatedAt ?? b.createdAt ?? '').localeCompare(a.updatedAt ?? a.createdAt ?? ''))
      .slice(0, 10);
  }, [notes, noteQuery]);

  const activeProjects = useMemo(
    () => projects.records.filter((r) => !['Completed', 'Done', 'Archived'].includes(r.status)),
    [projects.records],
  );
  const openQuestions = useMemo(
    () => questions.records.filter((r) => r.status !== 'Explored' && r.status !== 'Archived'),
    [questions.records],
  );
  const dueFlashcards = useMemo(
    () => dueCards(flashcards.records, undefined, annotations.records),
    [flashcards.records, annotations.records],
  );
  const unreadBookmarks = useMemo(
    () => readLater.records.filter((r) => !['Done', 'Read', 'Archived'].includes(r.status)),
    [readLater.records],
  );
  const waitingHandoffs = useMemo(
    () => flow.handoffs.filter((h) => h.status === 'waiting'),
    [flow.handoffs],
  );

  const handleCapture = (event: FormEvent) => {
    event.preventDefault();
    const raw = capture.trim();
    if (!raw) return;
    if (/^https?:\/\//i.test(raw)) {
      let title = raw;
      try { title = new URL(raw).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
      persistReadLater((current) => ({
        ...current,
        records: [
          {
            id: newLifeId('record'),
            title,
            status: 'Queued',
            category: 'Article',
            recurrence: 'Once',
            favorite: false,
            tags: [],
            checklist: [],
            log: [],
            values: { url: raw },
          },
          ...current.records,
        ],
      }));
      setCapturedNotice('Saved URL to Read Later.');
    } else {
      persistQuestions((current) => ({
        ...current,
        records: [
          {
            id: newLifeId('record'),
            title: raw.slice(0, 400),
            status: 'Open',
            category: 'Question',
            recurrence: 'Once',
            favorite: false,
            tags: [],
            checklist: [],
            log: [],
            values: {},
          },
          ...current.records,
        ],
      }));
      setCapturedNotice('Added to Open Questions.');
    }
    setCapture('');
  };

  const resolveQuestion = (id: string) => {
    persistQuestions((current) => ({
      ...current,
      records: current.records.map((item) => (item.id === id ? { ...item, status: 'Explored' } : item)),
    }));
  };

  const openNoteInEditor = (id: number) => {
    onOpenNote?.(id);
    navigateView('notes');
  };

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 px-5 py-6 sm:px-8">
        {/* Header & Primary Actions */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Home className="size-4 text-primary" aria-hidden="true" />
              Knowledge Home
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {notes.length} notes · {activeProjects.length} active research · {openQuestions.length} open questions · {dueFlashcards.length} due cards
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onNewNote?.();
                navigateView('notes');
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New note
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('daily-briefing')}>
              <Newspaper className="size-3.5" aria-hidden="true" />
              Briefing
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => navigateView('information-intake')}>
              <Compass className="size-3.5" aria-hidden="true" />
              Explore
            </Button>
          </div>
        </header>

        {/* Quick Question / URL Capture */}
        <form onSubmit={handleCapture} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Capture a question or paste a URL to read later"
            value={capture}
            onChange={(e) => {
              setCapture(e.target.value);
              if (capturedNotice) setCapturedNotice('');
            }}
            placeholder="Capture a curiosity question, or paste https://… to save to Read Later"
            className="h-9 min-w-60 flex-1 bg-card text-sm"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={!capture.trim()}>
            Save
          </Button>
          {capturedNotice && <span className="text-xs text-success">{capturedNotice}</span>}
        </form>

        {/* 4 Live Summary Tiles */}
        <section aria-label="Knowledge snapshot" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => navigateView('deep-research-projects')}
            className="flex flex-col gap-1 rounded-lg border border-border bg-card/70 p-3.5 text-left transition-colors hover:border-primary/50 hover:bg-card"
          >
            <span className="flex items-center justify-between text-xxs font-medium uppercase tracking-wider text-muted-foreground">
              Research
              <FlaskConical className="size-3.5 text-primary" aria-hidden="true" />
            </span>
            <span className="text-2xl font-semibold tabular-nums">{activeProjects.length}</span>
            <span className="text-xxs text-muted-foreground">active projects</span>
          </button>

          <button
            type="button"
            onClick={() => navigateView('exploration-questions')}
            className="flex flex-col gap-1 rounded-lg border border-border bg-card/70 p-3.5 text-left transition-colors hover:border-primary/50 hover:bg-card"
          >
            <span className="flex items-center justify-between text-xxs font-medium uppercase tracking-wider text-muted-foreground">
              Questions
              <HelpCircle className="size-3.5 text-primary" aria-hidden="true" />
            </span>
            <span className="text-2xl font-semibold tabular-nums">{openQuestions.length}</span>
            <span className="text-xxs text-muted-foreground">to explore</span>
          </button>

          <button
            type="button"
            onClick={() => navigateView('flashcards-spaced-repetition')}
            className="flex flex-col gap-1 rounded-lg border border-border bg-card/70 p-3.5 text-left transition-colors hover:border-primary/50 hover:bg-card"
          >
            <span className="flex items-center justify-between text-xxs font-medium uppercase tracking-wider text-muted-foreground">
              Flashcards
              <Brain className="size-3.5 text-primary" aria-hidden="true" />
            </span>
            <span className={cn('text-2xl font-semibold tabular-nums', dueFlashcards.length > 0 && 'text-primary')}>
              {dueFlashcards.length}
            </span>
            <span className="text-xxs text-muted-foreground">due for review</span>
          </button>

          <button
            type="button"
            onClick={() => navigateView('bookmark-read-later')}
            className="flex flex-col gap-1 rounded-lg border border-border bg-card/70 p-3.5 text-left transition-colors hover:border-primary/50 hover:bg-card"
          >
            <span className="flex items-center justify-between text-xxs font-medium uppercase tracking-wider text-muted-foreground">
              Read Later
              <Bookmark className="size-3.5 text-primary" aria-hidden="true" />
            </span>
            <span className="text-2xl font-semibold tabular-nums">{unreadBookmarks.length}</span>
            <span className="text-xxs text-muted-foreground">saved items</span>
          </button>
        </section>

        {/* Main 2-Column Workspace */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
          {/* Left: Recent Notes */}
          <section aria-label="Recent notes" className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Recent Notes</h2>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    aria-label="Filter recent notes"
                    value={noteQuery}
                    onChange={(e) => setNoteQuery(e.target.value)}
                    placeholder="Filter notes…"
                    className="h-7 w-44 pl-8 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => navigateView('notes')}
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  All notes
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </button>
              </div>
            </div>

            {recentNotes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                {noteQuery ? 'No matching notes.' : 'No notes yet. Click “New note” to start writing.'}
              </div>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {recentNotes.map((note) => {
                  const tagNames = (note.tags ?? []).map((t) => (typeof t === 'string' ? t : t.name)).slice(0, 3);
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        onClick={() => openNoteInEditor(note.id)}
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
                      >
                        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">{note.title || 'Untitled note'}</p>
                          {tagNames.length > 0 && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {tagNames.map((tag) => (
                                <span key={tag} className="text-xxs text-muted-foreground">#{tag}</span>
                              ))}
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">
                          {relativeTime(note.updatedAt ?? note.createdAt)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Right: Active Research, Open Questions, Pending Handoffs & Stage Jumps */}
          <aside className="space-y-5">
            <section aria-label="Active research" className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Active Research</h2>
                <button
                  type="button"
                  onClick={() => navigateView('deep-research-projects')}
                  className="text-xs text-primary hover:underline"
                >
                  Open
                </button>
              </div>
              {activeProjects.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3.5 text-xs text-muted-foreground">
                  No active research projects.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {activeProjects.slice(0, 5).map((proj) => (
                    <li key={proj.id}>
                      <button
                        type="button"
                        onClick={() => navigateView('deep-research-projects')}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs transition-colors hover:border-primary/40"
                      >
                        <span className="truncate font-medium text-foreground">{proj.title}</span>
                        <Badge variant="outline" className="shrink-0 text-xxs">{proj.status}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Open questions" className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Open Questions</h2>
                <button
                  type="button"
                  onClick={() => navigateView('exploration-questions')}
                  className="text-xs text-primary hover:underline"
                >
                  All ({openQuestions.length})
                </button>
              </div>
              {openQuestions.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3.5 text-xs text-muted-foreground">
                  Capture a question above to build your curiosity backlog.
                </p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                  {openQuestions.slice(0, 5).map((q) => (
                    <li key={q.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                      <span className="min-w-0 flex-1 truncate text-foreground">{q.title}</span>
                      <button
                        type="button"
                        aria-label={`Mark "${q.title}" explored`}
                        onClick={() => resolveQuestion(q.id)}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-success"
                      >
                        <Check className="size-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {waitingHandoffs.length > 0 && (
              <section aria-label="Pending handoffs" className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Waiting Handoffs ({waitingHandoffs.length})
                </h2>
                <ul className="space-y-1.5">
                  {waitingHandoffs.slice(0, 4).map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => navigateView(STAGE_ENTRY[item.to])}
                        className="flex w-full flex-col gap-0.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-left text-xs transition-colors hover:bg-primary/10"
                      >
                        <span className="truncate font-medium text-foreground">{item.title}</span>
                        <span className="text-xxs text-muted-foreground">{item.from} → {item.to}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-label="Intake stages" className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Jump to Intake Stage</h2>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_STAGES.map(({ stage, label }) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => navigateView(STAGE_ENTRY[stage])}
                    className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
