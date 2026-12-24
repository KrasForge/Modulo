// Internalization: a personal curriculum. Self-designed learning tracks of ordered units, each with an
// outcome, resources (links, Sources, Bookmarks, notes), key questions that become flashcards, an
// optional Skill Tree link, and a reflection when done. Exported as a syllabus note.
import { currentSearch } from '../../services/address';
import { useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, Check, ChevronDown, ChevronRight, Compass, FileText, GraduationCap, Layers, Plus, Trash2 } from 'lucide-react';
import { createCoreAPI, type CoreNote } from '@modulo/core';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { exploreRoute } from './explore';
import {
  TRACK_STATUSES, UNIT_STATUSES, moveUnit, newTrack, newUnit, nextUp, questionsOf, resourcesOf, syllabusMarkdown, trackProgress, tracksOf, unitFlashcards, unitsOf,
  type Resource, type ResourceKind,
} from './personalCurriculum';

const STATUS_CLASS: Record<string, string> = { Done: 'text-success', 'In progress': 'text-info', Skipped: 'text-muted-foreground', Paused: 'text-muted-foreground' };
const pct = (value: number) => `${Math.round(value * 100)}%`;

export function PersonalCurriculumView({ navigateView }: WorkspaceViewProps) {
  const [data, persist] = useLifeCollection('personal-curriculum');
  const tracks = tracksOf(data.records);
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(currentSearch()).get('track') ?? '');
  const track = tracks.find((item) => item.id === selectedId) ?? tracks.find((item) => item.status === 'Active') ?? tracks[0];
  const [newTitle, setNewTitle] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const upcoming = nextUp(data.records);

  const patch = (id: string, update: Partial<LifeRecord> & { values?: Record<string, string> }) =>
    persist((current) => ({ ...current, records: current.records.map((record) => (record.id === id ? { ...record, ...update, values: { ...record.values, ...(update.values ?? {}) } } : record)) }));
  const addTrack = () => {
    if (!newTitle.trim()) return;
    const created = newTrack(newTitle, newGoal);
    persist((current) => ({ ...current, records: [created, ...current.records] }));
    setSelectedId(created.id); setNewTitle(''); setNewGoal('');
  };

  return <ToolPage title="Personal curriculum" icon={GraduationCap} wide
    description={tracks.length ? `${tracks.filter((item) => item.status === 'Active').length} active tracks · ${data.records.filter((record) => record.category === 'Unit' && record.status === 'Done').length} units done` : 'Design your own learning tracks'}>
    {upcoming.length > 0 && <section aria-label="Next up" className="mb-4 flex flex-wrap gap-2">
      {upcoming.slice(0, 4).map(({ track: owner, unit }) => <button key={unit.id} type="button" onClick={() => setSelectedId(owner.id)}
        className="min-w-0 max-w-xs rounded-lg border border-border bg-card px-3 py-2 text-left text-sm hover:bg-muted/40">
        <p className="text-xxs uppercase tracking-wide text-muted-foreground">{unit.status === 'In progress' ? 'Continue' : 'Next'} · {owner.title.slice(0, 40)}</p>
        <p className="truncate font-medium">{unit.title}</p>
      </button>)}
    </section>}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <aside className="space-y-3">
        {tracks.length > 0 && <ul aria-label="Tracks" className="divide-y divide-border overflow-hidden rounded-lg border border-border">{tracks.map((item) => {
          const progress = trackProgress(item, data.records);
          return <li key={item.id}><button type="button" onClick={() => setSelectedId(item.id)} className={cn('w-full space-y-1 px-3 py-2 text-left', item.id === track?.id ? 'bg-muted' : 'hover:bg-muted/40')}>
            <p className="text-sm font-medium">{item.title}</p>
            <div className="h-1.5 rounded bg-muted" aria-hidden="true"><div className="h-full rounded bg-primary/70" style={{ width: pct(progress.share) }} /></div>
            <p className="text-xxs text-muted-foreground"><span className={STATUS_CLASS[item.status]}>{item.status}</span> · {progress.done}/{progress.total} units{progress.overdue ? <span className="text-warning"> · past target</span> : ''}</p>
          </button></li>;
        })}</ul>}
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(event) => { event.preventDefault(); addTrack(); }}>
          <h3 className="text-xs font-semibold">New track</h3>
          <Input aria-label="Track title" value={newTitle} onChange={(event) => setNewTitle(event.target.value)} placeholder="e.g. Bayesian statistics" className="h-8" />
          <Textarea aria-label="Goal" rows={2} value={newGoal} onChange={(event) => setNewGoal(event.target.value)} placeholder="What you want to be able to do at the end" />
          <Button size="sm" disabled={!newTitle.trim()}><Plus />Add track</Button>
        </form>
      </aside>
      <div className="min-w-0">
        {!track ? <ToolEmpty icon={GraduationCap} title="No tracks yet">A track is something you want to learn on your own terms: a goal, then units in the order you will work through them, each with resources and the questions you should be able to answer afterwards.</ToolEmpty>
          : <TrackDetail key={track.id} track={track} records={data.records} patch={patch} persist={persist} navigateView={navigateView} onDeleted={() => setSelectedId('')} />}
      </div>
    </div>
  </ToolPage>;
}

type Persist = ReturnType<typeof useLifeCollection>[1];
interface DetailProps { track: LifeRecord; records: LifeRecord[]; patch: (id: string, update: Partial<LifeRecord> & { values?: Record<string, string> }) => void; persist: Persist; navigateView: (view: string) => void; onDeleted: () => void }

function TrackDetail({ track, records, patch, persist, navigateView, onDeleted }: DetailProps) {
  const units = unitsOf(records, track.id);
  const progress = trackProgress(track, records);
  const [unitTitle, setUnitTitle] = useState('');
  const [open, setOpen] = useState<string | undefined>(progress.next?.id);
  const [note, setNote] = useState<{ id: number; title: string }>();
  const [error, setError] = useState('');
  const addUnit = () => {
    if (!unitTitle.trim()) return;
    const created = newUnit(track.id, unitTitle, units.length + 1);
    persist((current) => ({ ...current, records: [...current.records, created] }));
    setUnitTitle(''); setOpen(created.id);
  };
  return <section aria-label={track.title} className="space-y-4">
    <div className="space-y-2 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{track.title}</h2>
          <p className="text-xs text-muted-foreground">{progress.done} of {progress.total} units{progress.hours ? ` · ${progress.hoursDone} of ${progress.hours} h` : ''}{progress.skipped ? ` · ${progress.skipped} skipped` : ''}</p>
        </div>
        <Select value={track.status} onValueChange={(status) => patch(track.id, { status })}><SelectTrigger aria-label="Track status" className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{TRACK_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent></Select>
        <Button size="icon-sm" variant="ghost" aria-label="Delete track" onClick={() => { if (window.confirm(`Delete “${track.title}” and its ${units.length} units?`)) { persist((current) => ({ ...current, records: current.records.filter((record) => record.id !== track.id && record.values.trackId !== track.id) })); onDeleted(); } }}><Trash2 /></Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <Textarea aria-label="Track goal" rows={2} defaultValue={track.values.goal} placeholder="Goal: what you want to be able to do" onBlur={(event) => event.target.value !== (track.values.goal ?? '') && patch(track.id, { values: { goal: event.target.value } })} />
        <div className="grid gap-1"><Label className="text-xs">Target date</Label><Input aria-label="Target date" type="date" value={track.date ?? ''} onChange={(event) => patch(track.id, { date: event.target.value || undefined })} className={cn('h-8 text-xs', progress.overdue && 'text-warning')} /></div>
      </div>
      <div className="h-2 rounded bg-muted" aria-hidden="true"><div className="h-full rounded bg-primary/70" style={{ width: pct(progress.share) }} /></div>
      <div className="flex flex-wrap items-center gap-2">
        {note ? <Button size="sm" variant="ghost" onClick={() => navigateView(`notes?note=${note.id}`)}><FileText />Open “{note.title.slice(0, 40)}”</Button>
          : <Button size="sm" variant="outline" disabled={!units.length} onClick={() => void createCoreAPI().createNote(`Syllabus: ${track.title}`.slice(0, 200), syllabusMarkdown(track, records), ['curriculum'])
            .then((created) => setNote({ id: created.id, title: created.title })).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}><FileText />Write syllabus note</Button>}
        <Button size="sm" variant="ghost" onClick={() => navigateView('skill-tree')}><Layers />Skill Tree</Button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>

    <ol className="space-y-2">{units.map((unit, index) => <UnitRow key={unit.id} track={track} unit={unit} index={index} count={units.length} expanded={open === unit.id}
      onToggle={() => setOpen(open === unit.id ? undefined : unit.id)} patch={patch} persist={persist} navigateView={navigateView} />)}</ol>
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); addUnit(); }}>
      <Input aria-label="New unit" value={unitTitle} onChange={(event) => setUnitTitle(event.target.value)} placeholder={units.length ? 'Next unit' : 'First unit, e.g. Probability refresher'} className="h-8" />
      <Button size="sm" className="h-8" disabled={!unitTitle.trim()}><Plus />Add unit</Button>
    </form>
  </section>;
}

interface UnitProps { track: LifeRecord; unit: LifeRecord; index: number; count: number; expanded: boolean; onToggle: () => void; patch: DetailProps['patch']; persist: Persist; navigateView: (view: string) => void }

function UnitRow({ track, unit, index, count, expanded, onToggle, patch, persist, navigateView }: UnitProps) {
  const [skills] = useLifeCollection('skill-tree');
  const [cards, persistCards] = useLifeCollection('flashcards-spaced-repetition');
  const resources = resourcesOf(unit);
  const questions = questionsOf(unit);
  const fresh = unitFlashcards(track, unit, cards.records);
  const carded = cards.records.filter((card) => card.values.source === `curriculum:${unit.id}`).length;
  const setResources = (next: Resource[]) => patch(unit.id, { values: { resources: JSON.stringify(next) } });
  const text = (key: string, label: string, placeholder: string, rows = 2) => <div className="grid gap-1"><Label className="text-xs">{label}</Label>
    <Textarea aria-label={label} rows={rows} defaultValue={unit.values[key]} placeholder={placeholder} onBlur={(event) => event.target.value !== (unit.values[key] ?? '') && patch(unit.id, { values: { [key]: event.target.value } })} /></div>;
  return <li className={cn('rounded-lg border bg-card', unit.status === 'In progress' ? 'border-primary/50' : 'border-border')}>
    <div className="flex items-center gap-2 px-3 py-2">
      <button type="button" aria-expanded={expanded} aria-label={expanded ? 'Collapse unit' : 'Expand unit'} onClick={onToggle} className="text-muted-foreground">{expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button>
      <span className="w-5 text-xs tabular-nums text-muted-foreground">{index + 1}.</span>
      <button type="button" onClick={onToggle} className={cn('min-w-0 flex-1 truncate text-left text-sm font-medium', unit.status === 'Skipped' && 'line-through text-muted-foreground')}>{unit.title}</button>
      {resources.length > 0 && <span className="text-xxs text-muted-foreground">{resources.filter((item) => item.done).length}/{resources.length} resources</span>}
      <Select value={unit.status} onValueChange={(status) => patch(unit.id, { status, values: status === 'Done' ? { doneAt: new Date().toISOString().slice(0, 10) } : {} })}>
        <SelectTrigger aria-label={`Status of ${unit.title}`} className={cn('h-7 w-32 text-xs', STATUS_CLASS[unit.status])}><SelectValue /></SelectTrigger>
        <SelectContent>{UNIT_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent></Select>
      <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={index === 0} onClick={() => persist((current) => ({ ...current, records: moveUnit(current.records, unit.id, -1) }))}><ArrowUp /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={index === count - 1} onClick={() => persist((current) => ({ ...current, records: moveUnit(current.records, unit.id, 1) }))}><ArrowDown /></Button>
    </div>
    {expanded && <div className="space-y-3 border-t border-border px-3 py-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_9rem]">
        {text('outcome', 'Outcome', 'After this unit I can…', 1)}
        <div className="grid gap-1"><Label className="text-xs">Hours</Label><Input aria-label="Hours" type="number" min={0} defaultValue={unit.values.hours} onBlur={(event) => event.target.value !== (unit.values.hours ?? '') && patch(unit.id, { values: { hours: event.target.value } })} className="h-8 text-xs" /></div>
        <div className="grid gap-1"><Label className="text-xs">Target</Label><Input aria-label="Unit target date" type="date" value={unit.date ?? ''} onChange={(event) => patch(unit.id, { date: event.target.value || undefined })} className="h-8 text-xs" /></div>
      </div>
      <Resources resources={resources} onChange={setResources} navigateView={navigateView} />
      {text('questions', 'Key questions', 'One per line: what you should be able to answer afterwards', 3)}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={!fresh.length} onClick={() => persistCards((current) => ({ ...current, records: [...fresh, ...current.records] }))}><BookOpen />{fresh.length ? `Make ${fresh.length} flashcard${fresh.length === 1 ? '' : 's'}` : questions.length ? 'All questions carded' : 'Add questions to make flashcards'}</Button>
        {carded > 0 && <span className="text-xs text-muted-foreground">{carded} in deck “{track.title.slice(0, 30)}”</span>}
        <Button size="sm" variant="ghost" onClick={() => navigateView(exploreRoute(`${track.title}: ${unit.title}`.slice(0, 200)))}><Compass />Explore this</Button>
        <div className="ml-auto w-56"><Select value={unit.values.skillId || 'none'} onValueChange={(skillId) => patch(unit.id, { values: { skillId: skillId === 'none' ? '' : skillId } })}>
          <SelectTrigger aria-label="Skill" className="h-8 text-xs"><SelectValue placeholder="Skill" /></SelectTrigger>
          <SelectContent><SelectItem value="none">No skill linked</SelectItem>{skills.records.slice(0, 200).map((skill) => <SelectItem key={skill.id} value={skill.id}>{skill.title.slice(0, 60)}</SelectItem>)}</SelectContent></Select></div>
      </div>
      {(unit.status === 'Done' || unit.values.reflection) && text('reflection', 'Reflection', 'What stuck, what didn’t, what to revisit')}
      <div className="flex justify-end"><Button size="sm" variant="ghost" className="text-destructive" onClick={() => persist((current) => ({ ...current, records: current.records.filter((record) => record.id !== unit.id) }))}><Trash2 />Delete unit</Button></div>
    </div>}
  </li>;
}

const KIND_LABEL: Record<Exclude<ResourceKind, 'media'>, string> = { link: 'Link', source: 'Source', bookmark: 'Bookmark', note: 'Note' };
function Resources({ resources, onChange, navigateView }: { resources: Resource[]; onChange: (next: Resource[]) => void; navigateView: (view: string) => void }) {
  const [sources] = useLifeCollection('evidence-library');
  const [bookmarks] = useLifeCollection('bookmark-read-later');
  const [kind, setKind] = useState<Exclude<ResourceKind, 'media'>>('link');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState<CoreNote[]>([]);
  const add = (item: Omit<Resource, 'id'>) => { onChange([...resources, { ...item, id: newLifeId('check') }]); setValue(''); setLabel(''); setNotes([]); };
  const pool = kind === 'source' ? sources.records : kind === 'bookmark' ? bookmarks.records : [];
  const matches = value.trim().length < 2 ? [] : pool.filter((record) => record.title.toLowerCase().includes(value.trim().toLowerCase())).slice(0, 6);
  const open = (item: Resource) => item.kind === 'link' ? window.open(item.value, '_blank', 'noopener') : navigateView(item.kind === 'note' ? `notes?note=${item.value}` : item.kind === 'source' ? 'evidence-library' : 'bookmark-read-later');
  return <div className="space-y-1.5">
    <Label className="text-xs">Resources</Label>
    {resources.length > 0 && <ul className="space-y-1">{resources.map((item) => <li key={item.id} className="flex items-center gap-2 text-xs">
      <button type="button" role="checkbox" aria-checked={Boolean(item.done)} aria-label={`Done: ${item.label}`} onClick={() => onChange(resources.map((entry) => entry.id === item.id ? { ...entry, done: !entry.done } : entry))}
        className={cn('flex size-4 shrink-0 items-center justify-center rounded border', item.done ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>{item.done && <Check className="size-3" />}</button>
      <button type="button" className={cn('min-w-0 flex-1 truncate text-left hover:underline', item.done && 'text-muted-foreground')} onClick={() => open(item)}>{item.label}</button>
      <span className="text-muted-foreground">{item.kind}</span>
      <button type="button" aria-label={`Remove ${item.label}`} className="text-muted-foreground hover:text-destructive" onClick={() => onChange(resources.filter((entry) => entry.id !== item.id))}><Trash2 className="size-3" /></button>
    </li>)}</ul>}
    <div className="flex flex-wrap items-center gap-1.5">
      {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((item) => <Button key={item} size="sm" variant={kind === item ? 'secondary' : 'ghost'} className="h-6 text-xxs" onClick={() => { setKind(item); setValue(''); setNotes([]); }}>{KIND_LABEL[item]}</Button>)}
    </div>
    {kind === 'link' ? <div className="flex gap-1.5">
      <Input aria-label="Resource link" value={value} onChange={(event) => setValue(event.target.value)} placeholder="https://…" className="h-8 text-xs" />
      <Input aria-label="Resource title" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Title (optional)" className="h-8 text-xs" />
      <Button size="sm" className="h-8" disabled={!/^https?:\/\//i.test(value.trim())} onClick={() => add({ kind, value: value.trim(), label: label.trim() || value.trim() })}><Plus />Add</Button>
    </div> : <div className="space-y-1">
      <div className="flex gap-1.5"><Input aria-label={`Find a ${kind}`} value={value} onChange={(event) => setValue(event.target.value)} placeholder={`Find a ${kind} by title`} className="h-8 text-xs" />
        {kind === 'note' && <Button size="sm" className="h-8" disabled={value.trim().length < 2} onClick={() => void createCoreAPI().searchNotes(value.trim()).then((found) => setNotes(found.slice(0, 6))).catch(() => setNotes([]))}>Find</Button>}</div>
      {(kind === 'note' ? notes.map((note) => ({ id: String(note.id), title: note.title })) : matches.map((record) => ({ id: record.id, title: record.title }))).map((item) =>
        <button key={item.id} type="button" className="block text-left text-xs hover:underline" onClick={() => add({ kind, value: item.id, label: item.title.slice(0, 200) })}><Plus className="mr-1 inline size-3" />{item.title.slice(0, 100)}</button>)}
    </div>}
  </div>;
}
