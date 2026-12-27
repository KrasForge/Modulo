// Creation: the citations in a draft. Which Sources its [@keys] resolve to (and which don't), the claims
// that rest on each cited source, a bibliography export, and a pre-submission integrity check.
import { useMemo, useState } from 'react';
import { BookMarked, Download, Loader2, ShieldCheck } from 'lucide-react';
import { scholarServer, type ScholarCheck } from '@/platform';
import { Button, cn } from '@/ui';
import type { NotePanelProps } from './plugins/types';
import { useOptionalPlugins } from './plugins/pluginsContext';
import { useLifeCollection } from './useLifeCollection';
import type { LifeRecord } from './lifeStore';
import { claimSources } from './evidenceOutline';
import { citedKeys, normalizeDoi, toBibtex, toCslJson } from './scholarly';

const save = (name: string, body: string, type: string) => {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export function CitationsNotePanel(props: NotePanelProps) {
  const keys = useMemo(() => citedKeys(props.note.markdownContent ?? props.note.content ?? ''), [props.note.content, props.note.markdownContent]);
  const plugins = useOptionalPlugins();
  if (!plugins) return null;
  if (!keys.length) {
    return (
      <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">No citations yet</p>
        <p className="mt-1 leading-relaxed">
          Reference sources using <code className="rounded bg-surface-2 px-1 py-0.5 font-mono">[@key]</code> to resolve bibliography entries, export BibTeX/CSL JSON, and run integrity checks.
        </p>
      </div>
    );
  }
  return <Citations {...props} keys={keys} />;
}

interface Problem { source: LifeRecord; kind: 'retracted' | 'notice' | 'preprint' | 'offline' | 'no-doi'; detail: string }

function Citations({ note, keys }: NotePanelProps & { keys: string[] }) {
  const [sources, persistSources] = useLifeCollection('evidence-library');
  const [claims] = useLifeCollection('evidence-claims');
  const [problems, setProblems] = useState<Problem[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const byKey = new Map(sources.records.flatMap((source) => [source.values.citationKey, source.id].filter(Boolean).map((key) => [key!.toLowerCase(), source] as const)));
  const cited = [...new Set(keys.map((key) => byKey.get(key.toLowerCase())).filter((source): source is LifeRecord => Boolean(source)))];
  const unknown = keys.filter((key) => !byKey.has(key.toLowerCase()));
  const restingOn = (source: LifeRecord) => claims.records.filter((claim) => claimSources(claim, [source]).length > 0);
  const slug = note.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'draft';

  const check = async () => {
    setBusy(true); setError('');
    try {
      const withDoi = cited.filter((source) => normalizeDoi(source.values.doi ?? ''));
      const results: ScholarCheck[] = [];
      for (let index = 0; index < withDoi.length; index += 25) results.push(...await scholarServer.check(withDoi.slice(index, index + 25).map((source) => normalizeDoi(source.values.doi!))));
      const found: Problem[] = [];
      const updates = new Map<string, Record<string, string>>();
      for (const source of cited) {
        const result = results.find((item) => item.doi === normalizeDoi(source.values.doi ?? ''));
        if (!normalizeDoi(source.values.doi ?? '')) found.push({ source, kind: 'no-doi', detail: 'No DOI: integrity cannot be checked.' });
        if (source.values.linkStatus === 'dead') found.push({ source, kind: 'offline', detail: 'Its link did not answer at the last check.' });
        if (!result || result.error) continue;
        const notices = result.notices ?? [];
        const integrity = result.retracted ? 'Retracted' : notices.some((notice) => /concern/i.test(notice.type)) ? 'Expression of concern' : notices.some((notice) => /withdraw/i.test(notice.type)) ? 'Withdrawn' : notices.length ? 'Correction' : 'None';
        if (result.retracted) found.push({ source, kind: 'retracted', detail: `Retracted${notices[0] ? ` (${notices[0].date}, notice ${notices[0].doi})` : ''}.` });
        else if (notices.length) found.push({ source, kind: 'notice', detail: notices.map((notice) => `${notice.type} ${notice.date}`).join('; ') });
        if (result.publishedDoi) found.push({ source, kind: 'preprint', detail: `Cited as a preprint; published as ${result.publishedDoi}.` });
        updates.set(source.id, { integrity, integrityCheckedAt: new Date().toISOString(), ...(result.publishedDoi ? { publishedDoi: result.publishedDoi } : {}) });
      }
      if (updates.size) persistSources((current) => ({ ...current, records: current.records.map((source) => updates.has(source.id) ? { ...source, values: { ...source.values, ...updates.get(source.id) } } : source) }));
      setProblems(found);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };

  return <div className="space-y-2 text-xs">
    <div className="flex items-center gap-1.5 font-medium"><BookMarked className="size-3.5" aria-hidden="true" />{cited.length} cited {cited.length === 1 ? 'source' : 'sources'}{unknown.length ? <span className="text-warning"> · {unknown.length} unknown {unknown.length === 1 ? 'key' : 'keys'}</span> : null}</div>
    {unknown.length > 0 && <p className="text-warning">Not in Sources: {unknown.map((key) => `@${key}`).join(', ')}. Add them in Deep Research → Literature.</p>}
    <ul className="space-y-1.5">{cited.map((source) => {
      const resting = restingOn(source);
      return <li key={source.id}>
        <p><span className="font-mono text-xxs text-muted-foreground">@{source.values.citationKey || source.id}</span> {source.title}{source.values.integrity && source.values.integrity !== 'None' && <span className="ml-1 text-destructive">· {source.values.integrity}</span>}</p>
        {resting.length > 0 && <p className="text-xxs text-muted-foreground">Supports: {resting.map((claim) => <span key={claim.id} className={cn(['Refuted', 'Contested'].includes(claim.status) && 'text-warning')}>{claim.title.slice(0, 60)} ({claim.status.toLowerCase()}); </span>)}</p>}
      </li>;
    })}</ul>
    <div className="flex flex-wrap gap-1.5 pt-1">
      <Button size="sm" variant="outline" className="h-7" disabled={!cited.length} onClick={() => save(`${slug}.bib`, toBibtex(cited), 'application/x-bibtex')}><Download />BibTeX</Button>
      <Button size="sm" variant="outline" className="h-7" disabled={!cited.length} onClick={() => save(`${slug}.json`, JSON.stringify(toCslJson(cited), null, 2), 'application/json')}><Download />CSL JSON</Button>
      <Button size="sm" className="h-7" disabled={busy || !cited.length} onClick={() => void check()}>{busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}Pre-submission check</Button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {problems && <div role="status" className="space-y-1">
      {!problems.length ? <p className="text-success">No retractions, corrections, unpublished preprints or dead links among the cited sources.</p>
        : problems.map((problem, index) => <p key={index} className={problem.kind === 'retracted' ? 'text-destructive' : problem.kind === 'no-doi' ? 'text-muted-foreground' : 'text-warning'}><span className="font-medium">{problem.source.title.slice(0, 70)}</span> · {problem.detail}</p>)}
      <p className="text-xxs text-muted-foreground">Results are stored on each source (integrity notice), so evidence alerts on claims pick them up.</p>
    </div>}
  </div>;
}
