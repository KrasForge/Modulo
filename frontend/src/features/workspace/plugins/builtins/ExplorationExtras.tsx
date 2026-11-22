// Exploration companions: a backlog of questions worth exploring later, and a wrap-up that turns a
// session's trail into a recap note and files pages into Bookmarks or Sources.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkPlus, Check, Compass, FileText, Library, Trash2 } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { Button, Input, cn } from '@/ui';
import { newLifeId, type LifeRecord } from '../../lifeStore';
import { useLifeCollection } from '../../useLifeCollection';
import { recapMarkdown, type RecapVisit } from './explorationRecap';

const BACKLOG_ID = 'curiosity-backlog';
const record = (title: string, status: string, category: string, values: Record<string, string>): LifeRecord =>
  ({ id: newLifeId('record'), title, status, category, recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [] });

/** Questions to explore later. "Explore" fills the Exploration form and marks the question explored. */
export function CuriosityBacklog({ draft, onExplore }: { draft: string; onExplore: (question: string) => void }) {
  const [data, persist] = useLifeCollection(BACKLOG_ID);
  const [text, setText] = useState('');
  const [showDone, setShowDone] = useState(false);
  const open = data.records.filter((item) => item.status !== 'Explored');
  const shown = showDone ? data.records : open;
  const add = (question: string) => { if (!question.trim()) return; persist((current) => ({ ...current, records: [record(question.trim(), 'Open', 'Question', { addedAt: new Date().toISOString() }), ...current.records] })); setText(''); };
  const mark = (id: string, status: string) => persist((current) => ({ ...current, records: current.records.map((item) => item.id === id ? { ...item, status } : item) }));
  return <section aria-label="Questions to explore" className="space-y-2 rounded-lg border border-border bg-card p-4">
    <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Questions to explore <span className="font-normal text-muted-foreground">· {open.length}</span></h2>
      {data.records.length > open.length && <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide explored' : 'Show explored'}</button>}</div>
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); add(text); }}>
      <Input aria-label="New question" value={text} onChange={(event) => setText(event.target.value)} placeholder="Something you want to look into someday…" className="h-8" />
      <Button size="sm" variant="outline" disabled={!text.trim()}>Add</Button>
      {draft.trim() && !text && <Button type="button" size="sm" variant="ghost" onClick={() => add(draft)}>Save current for later</Button>}
    </form>
    {shown.length > 0 && <ul className="divide-y divide-border">{shown.map((item) => <li key={item.id} className={cn('flex items-center gap-2 py-1.5', item.status === 'Explored' && 'text-muted-foreground')}>
      <span className="min-w-0 flex-1 text-sm">{item.title}</span>
      {item.status !== 'Explored' && <Button size="sm" variant="ghost" className="h-7" onClick={() => { onExplore(item.title); mark(item.id, 'Explored'); }}><Compass />Explore</Button>}
      {item.status === 'Explored' && <Check className="size-3.5" aria-label="Explored" />}
      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${item.title}`} onClick={() => persist((current) => ({ ...current, records: current.records.filter((entry) => entry.id !== item.id) }))}><Trash2 /></Button>
    </li>)}</ul>}
  </section>;
}

/** Wrap-up for an Exploration: recap note plus one-click filing of trail pages. */
export function ExplorationRecap({ intent, visits, minutes }: { intent: string; visits: RecapVisit[]; minutes: number }) {
  const [, persistBookmarks] = useLifeCollection('bookmark-read-later');
  const [, persistSources] = useLifeCollection('evidence-library');
  const [filed, setFiled] = useState<Record<string, string>>({});
  const [note, setNote] = useState<{ id: number; title: string }>();
  const [error, setError] = useState('');
  const api = useMemo(() => createCoreAPI(), []);
  const file = (visit: RecapVisit, where: 'bookmark' | 'source') => {
    const ok = where === 'bookmark'
      ? persistBookmarks((current) => ({ ...current, records: [record(visit.title, 'Inbox', 'Web page', { url: visit.url, whySaved: visit.note ?? `Found while exploring: ${intent}` }), ...current.records] }))
      : persistSources((current) => ({ ...current, records: [record(visit.title, 'Inbox', 'Web', { url: visit.url }), ...current.records] }));
    if (ok) setFiled((current) => ({ ...current, [visit.source_id]: where === 'bookmark' ? 'Bookmarked' : 'Added to Sources' }));
  };
  const writeRecap = async () => {
    setError('');
    try { const markdown = recapMarkdown(intent, visits, minutes, new Date()); const created = await api.createNote(markdown.title, markdown.content, ['exploration']); setNote({ id: created.id, title: created.title }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  if (!visits.length) return null;
  return <section aria-label="Wrap up" className="space-y-3 rounded-lg border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-semibold">Wrap up</h3><p className="text-xs text-muted-foreground">Keep what was worth it: file pages, then write a recap note of the trail.</p></div>
      {note ? <Link className="text-sm text-primary hover:underline" to={`/app/notes?note=${note.id}`}>Open “{note.title}”</Link>
        : <Button size="sm" onClick={() => void writeRecap()}><FileText />Write recap note</Button>}
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <ul className="divide-y divide-border">{visits.map((visit) => <li key={visit.source_id} className="flex items-center gap-2 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate">{visit.title}</span>
      {filed[visit.source_id] ? <span className="text-xs text-success">{filed[visit.source_id]}</span> : <>
        <Button size="sm" variant="ghost" className="h-7" onClick={() => file(visit, 'bookmark')}><BookmarkPlus />Bookmark</Button>
        <Button size="sm" variant="ghost" className="h-7" onClick={() => file(visit, 'source')}><Library />Source</Button>
      </>}
    </li>)}</ul>
  </section>;
}
