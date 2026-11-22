import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CoreNote } from '@modulo/core';
import type { WorkspaceViewProps, NoteFenceProps } from '../plugins/types';
import { PropertyQueryResults } from '../../knowledge/PropertyQueryView';
import { queryRequest, type SavedQuery } from '../../knowledge/propertyQueryApi';
import { Markdown } from '../Markdown';
import { bodyOf, field, request, useAction } from './shared';
import { ToolPage } from './ToolPage';
import { FileStack } from 'lucide-react';
import { Button, Input, Label, Textarea, cn } from '@/ui';

export function LivingQuery({ source }: NoteFenceProps) {
  const id = source.trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <p role="alert" className="text-sm text-destructive">Choose a saved property query in Living Documents.</p>;
  return <PropertyQueryResults key={id} id={id} />;
}
export function LivingNote({ source }: NoteFenceProps) {
  const id = source.trim(); const [note, setNote] = useState<CoreNote>(); const [error, setError] = useState('');
  useEffect(() => {
    let active = true; setNote(undefined); setError('');
    if (!/^[1-9]\d*$/.test(id)) { setError('Invalid source note ID.'); return; }
    const refresh = () => { void request<CoreNote>(`/api/notes/${id}`).then(value => { if (active) { setNote(value); setError(''); } }).catch(() => { if (active) { setNote(undefined); setError('Source unavailable or access revoked.'); } }); };
    refresh(); const timer = setInterval(refresh, 15000); window.addEventListener('modulo:properties-changed', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('modulo:properties-changed', refresh); };
  }, [id]);
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!note) return <p role="status" className="text-sm text-muted-foreground">Loading source…</p>;
  return <section className="my-3 border-l-2 border-primary/50 pl-3"><Link className="text-sm font-medium text-primary hover:underline" to={`/app/notes?note=${note.id}`}>{note.title}</Link><Markdown content={bodyOf(note)} notes={[]} onSelectNote={() => {}} fences={[]} /><p className="text-xs text-muted-foreground">Live source · version {note.version ?? 'unknown'}</p></section>;
}
export default function LivingDocumentsView({ data, onOpenNote }: WorkspaceViewProps) {
  const [queries, setQueries] = useState<SavedQuery[]>([]); const [query, setQuery] = useState(''); const [source, setSource] = useState('');
  const [title, setTitle] = useState(''); const [content, setContent] = useState(''); const [loadError, setLoadError] = useState(''); const action = useAction();
  useEffect(() => { let active = true; void queryRequest<SavedQuery[]>('').then(items => { if (active) setQueries(items); }).catch(() => { if (active) setLoadError('Saved queries unavailable. Source-note embeds remain available.'); }); return () => { active = false; }; }, []);
  const append = (language: string, id: string) => setContent(previous => `${previous}${previous ? '\n\n' : ''}\`\`\`${language}\n${id}\n\`\`\`\n`);
  return <ToolPage title="Living Documents" icon={FileStack} wide description="Notes that embed live records; sources and saved queries refresh every 15 seconds while open"
    notice={<>{action.alert}{loadError && <p role="status" className="text-sm text-muted-foreground">{loadError}</p>}</>}
    actions={<Button size="sm" disabled={action.busy || !title.trim() || !content.trim()} onClick={() => void action.run(async () => { const note = await data.createNote(title.trim(), content); if (!note) throw new Error('Document could not be saved.'); onOpenNote(note.id); })}>Create living document</Button>}>
    <div className="grid gap-6 lg:grid-cols-2">
      <fieldset disabled={action.busy} className="min-w-0 space-y-3">
        <div className="grid gap-1.5"><Label htmlFor="living-title">Document title</Label><Input id="living-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Weekly project report" /></div>
        <div className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label htmlFor="living-query">Saved query</Label><div className="flex gap-2"><select id="living-query" aria-label="Saved query" className={cn(field, 'min-w-0 flex-1')} value={query} onChange={e => setQuery(e.target.value)}><option value="">Choose query</option>{queries.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select><Button size="sm" variant="outline" disabled={!query} onClick={() => append('living-query', query)}>Embed query</Button></div><Link className="text-xs text-muted-foreground hover:text-foreground" to="/app/property-queries">Manage queries</Link></div>
          <div className="grid content-start gap-1.5"><Label htmlFor="living-source">Source note</Label><div className="flex gap-2"><select id="living-source" aria-label="Source note" className={cn(field, 'min-w-0 flex-1')} value={source} onChange={e => setSource(e.target.value)}><option value="">Choose source</option>{data.notes.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select><Button size="sm" variant="outline" disabled={!source} onClick={() => append('living-note', source)}>Embed source</Button></div></div>
        </div>
        <div className="grid gap-1.5"><Label htmlFor="living-markdown">Markdown</Label><Textarea id="living-markdown" className="min-h-72 font-mono text-xs" value={content} onChange={e => setContent(e.target.value)} placeholder="Write around your embeds…" /></div>
      </fieldset>
      <section className="min-w-0 rounded-lg border border-border bg-card p-4" aria-label="Document preview">
        <p className="mb-3 text-xxs font-semibold uppercase tracking-wide text-muted-foreground">Preview</p>
        {content.trim() ? <Markdown content={content} notes={data.notes} onSelectNote={onOpenNote} fences={[{ language: 'living-note', component: LivingNote }, { language: 'living-query', component: LivingQuery }]} />
          : <p className="text-sm text-muted-foreground">Embed a saved query or a source note, then write around it. The preview shows the live content.</p>}
      </section>
    </div>
  </ToolPage>;
}
