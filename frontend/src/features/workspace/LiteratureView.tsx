// Literature (Deep Research): add papers by DOI, arXiv ID or link; search OpenAlex for a research topic;
// screen the hits (include / exclude with a reason / maybe); included papers become Sources on the topic;
// the PRISMA flow is counted per topic and can be written to a note.
import { currentSearch } from '../../services/address';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { BookOpenCheck, Check, ExternalLink, FileText, HelpCircle, Library, Loader2, Plus, Search, X } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { scholarServer, type ScholarPage, type ScholarWork } from '@/platform';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { EXCLUSION_REASONS, findByDoi, prismaCounts, prismaMarkdown, sourceFromWork } from './scholarly';

const TYPES = [['any', 'Any type'], ['article', 'Articles'], ['review', 'Reviews'], ['preprint', 'Preprints'], ['book', 'Books'], ['book-chapter', 'Chapters'], ['dissertation', 'Theses']] as const;
const record = (title: string, status: string, category: string, values: Record<string, string>): LifeRecord =>
  ({ id: newLifeId('record'), title: title.slice(0, 1000), status, category, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values });

export function LiteratureView({ navigateView }: WorkspaceViewProps) {
  const [projects] = useLifeCollection('research-projects');
  const [sources, persistSources] = useLifeCollection('evidence-library');
  const [searches, persistSearches] = useLifeCollection('literature-searches');
  const [screening, persistScreening] = useLifeCollection('literature-screening');
  const topics = projects.records.filter((topic) => topic.status !== 'Done');
  const [topicId, setTopicId] = useState(() => new URLSearchParams(currentSearch()).get('topic') ?? '');
  const topic = topics.find((item) => item.id === topicId);
  const [identifier, setIdentifier] = useState('');
  const [preview, setPreview] = useState<ScholarWork>();
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [type, setType] = useState('any');
  const [results, setResults] = useState<ScholarPage & { query: string }>();
  const [busy, setBusy] = useState(''); const [error, setError] = useState('');
  const [note, setNote] = useState<{ id: number; title: string }>();
  const decided = useMemo(() => new Map(screening.records.filter((item) => item.values.topicId === topicId).map((item) => [item.values.key, item])), [screening.records, topicId]);
  const prisma = topicId ? prismaCounts(topicId, searches.records, screening.records) : undefined;

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label); setError('');
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(''); }
  };
  const keyOf = (work: ScholarWork) => work.doi || work.openalexId;
  const addSource = (work: ScholarWork, extra: Record<string, string> = {}) => {
    const existing = work.doi ? findByDoi(sources.records, work.doi) : undefined;
    if (existing) {
      if (topicId && !existing.values.researchProjectId) persistSources((current) => ({ ...current, records: current.records.map((item) => item.id === existing.id ? { ...item, values: { ...item.values, researchProjectId: topicId } } : item) }));
      return existing;
    }
    const source = sourceFromWork(work, sources.records, { ...(topicId ? { researchProjectId: topicId } : {}), ...extra });
    persistSources((current) => ({ ...current, records: [source, ...current.records] }));
    return source;
  };
  const decide = (work: ScholarWork, status: 'Included' | 'Excluded' | 'Maybe', reason = '') => {
    if (!topicId || !results) return;
    const key = keyOf(work);
    if (status === 'Included') addSource(work, { screenedFor: results.query });
    persistScreening((current) => ({ ...current, records: [record(work.title, status, 'Screening', { topicId, key, doi: work.doi, openalexId: work.openalexId, reason, query: results.query, year: work.year ? String(work.year) : '', decidedAt: new Date().toISOString() }),
      ...current.records.filter((item) => !(item.values.topicId === topicId && item.values.key === key))] }));
  };
  const search = (page = 1) => run('search', async () => {
    const result = await scholarServer.search(query, { from: Number(from) || undefined, to: Number(to) || undefined, type: type === 'any' ? undefined : type, page });
    setResults({ ...result, query });
    if (page === 1 && topicId) persistSearches((current) => ({ ...current, records: [record(query, 'Run', 'OpenAlex', { topicId, from, to, type: type === 'any' ? '' : type, count: String(result.count), ranAt: new Date().toISOString() }), ...current.records] }));
  });

  return <ToolPage title="Literature" icon={BookOpenCheck} wide
    description="Find, screen and file papers for a research topic. Lookups go to OpenAlex and Crossref without your identity."
    actions={<Select value={topicId || 'none'} onValueChange={(value) => { setTopicId(value === 'none' ? '' : value); setResults(undefined); }}>
      <SelectTrigger aria-label="Research topic" className="h-8 w-64"><SelectValue placeholder="Research topic" /></SelectTrigger>
      <SelectContent><SelectItem value="none">No topic (just add papers)</SelectItem>{topics.map((item) => <SelectItem key={item.id} value={item.id}>{item.title.slice(0, 60)}</SelectItem>)}</SelectContent>
    </Select>}>
    {error && <p role="alert" className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-4">
        <section aria-label="Add a paper" className="space-y-2 rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">Add a paper</h2>
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void run('lookup', async () => setPreview(await scholarServer.work(identifier))); }}>
            <Input aria-label="DOI, arXiv ID or paper link" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="10.1038/…, arXiv:2101.00001 or a paper link" className="h-8" />
            <Button size="sm" disabled={!identifier.trim() || !!busy}>{busy === 'lookup' ? <Loader2 className="animate-spin" /> : <Search />}Look up</Button>
          </form>
          {preview && <WorkRow work={preview} inSources={!!(preview.doi && findByDoi(sources.records, preview.doi))}
            actions={<Button size="sm" onClick={() => { addSource(preview); setPreview(undefined); setIdentifier(''); }}><Plus />Add to Sources{topic ? ` · ${topic.title.slice(0, 30)}` : ''}</Button>} />}
        </section>

        <section aria-label="Search the literature" className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="flex items-baseline justify-between gap-2"><h2 className="text-sm font-semibold">Search and screen</h2>
            {!topicId && <span className="text-xs text-warning">Pick a research topic to record searches and screening.</span>}</div>
          <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_5rem_9rem_auto]" onSubmit={(event) => { event.preventDefault(); void search(1); }}>
            <Input aria-label="Search query" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. urban heat island mitigation street trees" className="h-8" />
            <Input aria-label="From year" inputMode="numeric" value={from} onChange={(event) => setFrom(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="From" className="h-8" />
            <Input aria-label="To year" inputMode="numeric" value={to} onChange={(event) => setTo(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="To" className="h-8" />
            <Select value={type} onValueChange={setType}><SelectTrigger aria-label="Work type" className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>{TYPES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
            <Button size="sm" disabled={!query.trim() || !!busy}>{busy === 'search' ? <Loader2 className="animate-spin" /> : <Search />}Search</Button>
          </form>
          {results && <>
            <p className="text-xs text-muted-foreground">{results.count.toLocaleString()} records for “{results.query}” · page {results.page} of {Math.max(1, Math.ceil(Math.min(results.count, 1000) / 25))}</p>
            <ul className="divide-y divide-border">{results.works.map((work) => {
              const decision = decided.get(keyOf(work));
              return <li key={keyOf(work)} className={cn('py-2', decision?.status === 'Excluded' && 'opacity-60')}>
                <WorkRow work={work} inSources={!!(work.doi && findByDoi(sources.records, work.doi))} decision={decision}
                  actions={topicId ? <div className="flex flex-wrap items-center gap-1">
                    <Button size="sm" variant={decision?.status === 'Included' ? 'secondary' : 'outline'} className="h-7" onClick={() => decide(work, 'Included')}><Check />Include</Button>
                    <Button size="sm" variant={decision?.status === 'Maybe' ? 'secondary' : 'ghost'} className="h-7" onClick={() => decide(work, 'Maybe')}><HelpCircle />Maybe</Button>
                    <Select value={decision?.status === 'Excluded' ? decision.values.reason || 'Other' : ''} onValueChange={(reason) => decide(work, 'Excluded', reason)}>
                      <SelectTrigger aria-label={`Exclude ${work.title}`} className="h-7 w-36 text-xs"><X className="size-3.5" /><SelectValue placeholder="Exclude…" /></SelectTrigger>
                      <SelectContent>{EXCLUSION_REASONS.map((reason) => <SelectItem key={reason} value={reason}>{reason}</SelectItem>)}</SelectContent>
                    </Select>
                  </div> : <Button size="sm" variant="outline" className="h-7" onClick={() => addSource(work)}><Plus />Add to Sources</Button>} />
              </li>;
            })}</ul>
            <div className="flex justify-between">
              <Button size="sm" variant="ghost" disabled={results.page <= 1 || !!busy} onClick={() => void search(results.page - 1)}>Previous</Button>
              <Button size="sm" variant="ghost" disabled={results.page * 25 >= Math.min(results.count, 1000) || !!busy} onClick={() => void search(results.page + 1)}>Next</Button>
            </div>
          </>}
        </section>
      </div>

      <aside className="space-y-3 text-sm">
        {topic && prisma ? <section aria-label="PRISMA flow" className="space-y-2 rounded-lg border border-border bg-card p-3">
          <h3 className="text-xs font-semibold">Screening flow · {topic.title.slice(0, 40)}</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-xs">
            <dt>Identified ({prisma.searches} searches)</dt><dd className="text-right tabular-nums">{prisma.identified.toLocaleString()}</dd>
            <dt>Screened</dt><dd className="text-right tabular-nums">{prisma.screened}</dd>
            <dt className="text-destructive">Excluded</dt><dd className="text-right tabular-nums">{prisma.excluded}</dd>
            {prisma.reasons.map(([reason, count]) => <Fragment key={reason}><dt className="pl-3 text-muted-foreground">{reason}</dt><dd className="text-right tabular-nums text-muted-foreground">{count}</dd></Fragment>)}
            <dt className="text-warning">Undecided</dt><dd className="text-right tabular-nums">{prisma.maybe}</dd>
            <dt className="font-medium text-success">Included</dt><dd className="text-right font-medium tabular-nums">{prisma.included}</dd>
          </dl>
          {note ? <Button size="sm" variant="ghost" className="h-7" onClick={() => navigateView(`notes?note=${note.id}`)}><FileText />Open “{note.title.slice(0, 30)}”</Button>
            : <Button size="sm" variant="outline" className="h-7" disabled={!prisma.searches} onClick={() => void run('note', async () => {
              const created = await createCoreAPI().createNote(`Literature search: ${topic.title}`, prismaMarkdown(topic.title, prisma, searches.records.filter((item) => item.values.topicId === topicId)), ['literature']);
              setNote({ id: created.id, title: created.title });
            })}><FileText />Write search report</Button>}
          <Button size="sm" variant="ghost" className="h-7" onClick={() => navigateView('deep-research-projects')}><Library />Back to the topic</Button>
        </section> : <p className="text-xs text-muted-foreground">Choose a research topic to screen search results into it and count the flow (identified → screened → included).</p>}
        <p className="text-xxs text-muted-foreground">Included papers are added to Sources on the topic, with DOI, authors, venue, citation key and any retraction flagged. Excluded ones keep their reason.</p>
      </aside>
    </div>
  </ToolPage>;
}

export function WorkRow({ work, inSources, decision, actions }: { work: ScholarWork; inSources?: boolean; decision?: LifeRecord; actions?: ReactNode }) {
  return <div className="space-y-1">
    <div className="flex items-start gap-2">
      <a href={work.url || `https://doi.org/${work.doi}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 text-sm font-medium leading-snug hover:underline">{work.title || work.doi}</a>
      {work.openAccessUrl && <a href={work.openAccessUrl} target="_blank" rel="noreferrer" aria-label="Open access copy" title="Open access copy" className="text-muted-foreground hover:text-foreground"><ExternalLink className="size-3.5" /></a>}
    </div>
    <p className="text-xs text-muted-foreground">{[work.authors.slice(0, 3).join(', ') + (work.authors.length > 3 ? ' et al.' : ''), work.year, work.venue, work.citedByCount ? `cited ${work.citedByCount}×` : ''].filter(Boolean).join(' · ')}</p>
    <div className="flex flex-wrap items-center gap-1.5 text-xxs">
      {work.isRetracted && <span className="rounded bg-destructive/15 px-1.5 py-0.5 font-medium text-destructive">Retracted</span>}
      {work.isPreprint && <span className="rounded bg-warning/15 px-1.5 py-0.5 text-warning">Preprint{work.publishedDoi ? ` · published as ${work.publishedDoi}` : ''}</span>}
      {inSources && <span className="rounded bg-success/15 px-1.5 py-0.5 text-success">In Sources</span>}
      {decision && <span className="rounded bg-muted px-1.5 py-0.5">{decision.status}{decision.values.reason ? `: ${decision.values.reason}` : ''}</span>}
    </div>
    {work.abstract && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Abstract</summary><p className="mt-1 whitespace-pre-wrap">{work.abstract}</p></details>}
    {actions}
  </div>;
}
