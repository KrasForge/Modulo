// Exploration on papers: for a trail page that is a paper (DOI, arXiv), list what it cites and what cites
// it, and add any of them to the trail as a branch of that page.
import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Loader2, Plus } from 'lucide-react';
import { scholarServer, type ScholarPage, type ScholarWork } from '@/platform';
import { paperIdentifier } from '../../scholarly';

export function PaperLinks({ url, onAdd, disabled }: { url: string; onAdd: (work: ScholarWork) => Promise<void>; disabled?: boolean }) {
  const id = paperIdentifier(url);
  const [list, setList] = useState<{ kind: 'references' | 'citing'; page: ScholarPage }>();
  const [busy, setBusy] = useState(''); const [error, setError] = useState('');
  const [added, setAdded] = useState<Set<string>>(new Set());
  if (!id) return null;
  const load = (kind: 'references' | 'citing') => {
    setBusy(kind); setError('');
    void (kind === 'references' ? scholarServer.references(id) : scholarServer.citing(id)).then((page) => setList({ kind, page }))
      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(''));
  };
  return <div className="space-y-1.5 border-t border-border pt-2 text-xs">
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className="inline-flex items-center gap-1 rounded-md border border-input px-2 py-1 hover:bg-muted/40" disabled={!!busy} onClick={() => load('references')}>
        {busy === 'references' ? <Loader2 className="size-3 animate-spin" /> : <ArrowDownLeft className="size-3" />}What it cites</button>
      <button type="button" className="inline-flex items-center gap-1 rounded-md border border-input px-2 py-1 hover:bg-muted/40" disabled={!!busy} onClick={() => load('citing')}>
        {busy === 'citing' ? <Loader2 className="size-3 animate-spin" /> : <ArrowUpRight className="size-3" />}What cites it</button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {list && <div>
      <p className="text-muted-foreground">{list.kind === 'references' ? `${list.page.count} references` : `${list.page.count} citing works, newest first`}{list.page.works.length < list.page.count ? ` · showing ${list.page.works.length}` : ''}</p>
      <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto pr-1">{list.page.works.map((work) => {
        const key = work.doi || work.openalexId;
        return <li key={key} className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1"><a href={work.url} target="_blank" rel="noreferrer" className="line-clamp-2 hover:underline">{work.title}</a>
            <p className="text-xxs text-muted-foreground">{[work.authors[0], work.year, work.citedByCount ? `cited ${work.citedByCount}×` : '', work.isRetracted ? 'RETRACTED' : ''].filter(Boolean).join(' · ')}</p></div>
          <button type="button" aria-label={`Add ${work.title} to the trail`} title="Add to the trail, branching from this page" disabled={disabled || added.has(key) || !work.url}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:opacity-40"
            onClick={() => void onAdd(work).then(() => setAdded((current) => new Set(current).add(key)))}><Plus className="size-3.5" /></button>
        </li>;
      })}</ul>
    </div>}
  </div>;
}
