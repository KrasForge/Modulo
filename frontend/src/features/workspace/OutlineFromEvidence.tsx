// Creation: draft a manuscript outline from Deep Research material (claims and reading annotations).
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, FileText, Loader2, Sparkles } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { Button, Checkbox, Combobox, cn } from '@/ui';
import type { LifePluginConfig } from './lifeConfigs';
import { useLifeCollection, useLifeCollections } from './useLifeCollection';
import { outlineMarkdown } from './evidenceOutline';

export function OutlineFromEvidence({ config }: { config: LifePluginConfig }) {
  const manuscriptSelectId = useId();
  const [manuscripts, persist] = useLifeCollection(config.id);
  const evidence = useLifeCollections(['evidence-claims', 'reading-annotations', 'evidence-library']);
  const claims = evidence['evidence-claims']?.records ?? [];
  const annotations = evidence['reading-annotations']?.records ?? [];
  const sources = evidence['evidence-library']?.records ?? [];
  const [open, setOpen] = useState(false);
  const [manuscriptId, setManuscriptId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ id: number; title: string }>();
  const [error, setError] = useState('');
  const api = useMemo(() => createCoreAPI(), []);
  const manuscript = manuscripts.records.find((item) => item.id === manuscriptId) ?? manuscripts.records[0];
  const toggle = (id: string) => setPicked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const create = async () => {
    if (!manuscript) return;
    setBusy(true); setError('');
    try {
      const outline = outlineMarkdown(manuscript, claims.filter((item) => picked.has(item.id)), annotations.filter((item) => picked.has(item.id)), sources);
      const note = await api.createNote(outline.title, outline.content, ['outline']);
      persist((current) => ({ ...current, records: current.records.map((item) => item.id === manuscript.id ? { ...item, values: { ...item.values, outlineNoteId: String(note.id) } } : item) }));
      setResult({ id: note.id, title: note.title }); setPicked(new Set());
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  if (!manuscripts.records.length || (!claims.length && !annotations.length)) return null;

  return <section aria-label="Draft from evidence" className="shrink-0 border-b border-border bg-muted/10 px-4 py-2.5">
    <button type="button" className="flex w-full items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)} aria-expanded={open}>
      <Sparkles className="size-4" />Draft an outline from {claims.length} claims and {annotations.length} annotations<ChevronDown className={cn('ml-auto size-3.5 transition-transform', open && 'rotate-180')} />
    </button>
    {open && <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={manuscriptSelectId}>Manuscript</label>
        <Combobox
          id={manuscriptSelectId}
          aria-label="Manuscript"
          className="h-8 min-w-56 text-sm"
          value={manuscript?.id ?? ''}
          onValueChange={setManuscriptId}
          options={manuscripts.records.map((item) => ({ value: item.id, label: item.title }))}
        />
        {manuscript?.values.outlineNoteId && <Link className="text-xs text-primary hover:underline" to={`/app/notes?note=${manuscript.values.outlineNoteId}`}>Open its last outline</Link>}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Pick title="Claims" items={claims.map((item) => ({ id: item.id, label: item.title, meta: [item.status, item.values.confidence].filter(Boolean).join(' · ') }))} picked={picked} toggle={toggle} />
        <Pick title="Annotations" items={annotations.map((item) => ({ id: item.id, label: item.values.excerpt || item.title, meta: [item.values.workTitle, item.values.locator].filter(Boolean).join(', ') }))} picked={picked} toggle={toggle} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !picked.size || !manuscript} onClick={() => void create()}>{busy ? <Loader2 className="animate-spin" /> : <FileText />}Create outline note</Button>
        <span className="text-xs text-muted-foreground">One section per claim with its evidence, then quotes, then references.</span>
        {result && <Link className="text-sm text-primary hover:underline" to={`/app/notes?note=${result.id}`}>Open “{result.title}”</Link>}
        {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
      </div>
    </div>}
  </section>;
}

function Pick({ title, items, picked, toggle }: { title: string; items: { id: string; label: string; meta: string }[]; picked: Set<string>; toggle: (id: string) => void }) {
  return <fieldset className="rounded-md border border-border bg-background p-2">
    <legend className="px-1 text-xs font-semibold">{title}</legend>
    <ul className="max-h-48 space-y-1 overflow-y-auto">{items.map((item) => <li key={item.id}>
      <label className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/40">
        <Checkbox checked={picked.has(item.id)} onCheckedChange={() => toggle(item.id)} className="mt-0.5" />
        <span className="min-w-0"><span className="line-clamp-2">{item.label}</span>{item.meta && <span className="block text-xxs text-muted-foreground">{item.meta}</span>}</span>
      </label>
    </li>)}</ul>
  </fieldset>;
}
