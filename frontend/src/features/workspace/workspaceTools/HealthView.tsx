import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, HeartPulse, Loader2, Timer, Unlink } from 'lucide-react';
import { Button, Checkbox, cn } from '@/ui';
import { checkWatchesOnServer, scholarServer, serverNetworkServices } from '@/platform';
import { integrityDue, integrityOf, normalizeDoi } from '../scholarly';
import type { WorkspaceViewProps } from '../plugins/types';
import { useLifeCollection, useLifeCollections } from '../useLifeCollection';
import { newLifeId } from '../lifeStore';
import { daysSinceRun, dormantTopics, linkTargets, staleProcedures, workspaceHealth } from '../workspaceHealth';
import { deadEnds, stuckHandoffs } from '../flowInsights';
import { LINK_RECHECK_DAYS, duplicateSources, linksToCheck, mergeSources, needsArchive } from '../batchFourInsights';
import type { LifeRecord } from '../lifeStore';
import { takeRoute } from '../flowRoutes';
import { useFlowSend } from '../useFlowSend';
import { useToolStore } from './shared';
import { emptyDecisions, validateDecisions } from './decisions';
import { ToolPage } from './ToolPage';

const SHOWN = 15;

/** Maintenance: what is quietly rotting in the workspace, each item one click from its fix. */
export default function HealthView({ data, onOpenNote, navigateView }: WorkspaceViewProps) {
  const collections = useLifeCollections(['evidence-library', 'evidence-claims', 'bookmark-read-later', 'research-projects', 'writing-manuscripts']);
  const { flow, readLater } = useFlowSend();
  const decisions = useToolStore('decision-journal', emptyDecisions, validateDecisions);
  const [runs, persistRuns] = useLifeCollection('maintenance-runs');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 15000); return () => window.clearInterval(timer); }, []);
  const sources = useMemo(() => collections['evidence-library']?.records ?? [], [collections]);
  const claims = useMemo(() => collections['evidence-claims']?.records ?? [], [collections]);
  const bookmarks = collections['bookmark-read-later']?.records ?? [];
  const report = useMemo(() => workspaceHealth(data.notes, data.links, data.tags, sources, claims), [data.notes, data.links, data.tags, sources, claims]);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState('');
  const [, persistSources] = useLifeCollection('evidence-library');
  const [, persistBookmarks] = useLifeCollection('bookmark-read-later');
  const [, persistClaims] = useLifeCollection('evidence-claims');
  // Link status is stored on each source and bookmark, so it survives reloads and feeds evidence alerts.
  const dead = [...sources.map((record) => ({ record, collection: 'evidence-library' })), ...bookmarks.map((record) => ({ record, collection: 'bookmark-read-later' }))]
    .filter(({ record }) => record.values.linkStatus === 'dead');
  const dueLinks = [...linksToCheck(sources), ...linksToCheck(bookmarks)];
  const toArchive = needsArchive(sources, bookmarks, claims);
  const duplicates = duplicateSources(sources);
  // Reference integrity: retractions, corrections and published versions of cited preprints (OpenAlex, Crossref).
  const integrityTodo = integrityDue(sources);
  const flagged = sources.filter((source) => (source.values.integrity && source.values.integrity !== 'None') || source.values.publishedDoi);
  const checkIntegrity = async () => {
    setChecking(true); setError('');
    try {
      for (let index = 0; index < integrityTodo.length; index += 25) {
        setProgress(`integrity ${index}/${integrityTodo.length}`);
        const batch = integrityTodo.slice(index, index + 25);
        const results = await scholarServer.check(batch.map((source) => normalizeDoi(source.values.doi!)));
        const at = new Date().toISOString();
        const updates = new Map(batch.flatMap((source) => {
          const result = results.find((item) => item.doi === normalizeDoi(source.values.doi!));
          return result && !result.error ? [[source.id, { integrity: integrityOf(result), integrityCheckedAt: at, ...(result.publishedDoi ? { publishedDoi: result.publishedDoi } : {}) }] as const] : [];
        }));
        if (updates.size) stamp('evidence-library', new Map(updates));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setChecking(false); setProgress(''); }
  };
  const stamp = (collection: string, updates: Map<string, Record<string, string>>) => {
    const apply = (current: { records: LifeRecord[] }) => ({ ...current, records: current.records.map((record) => updates.has(record.id) ? { ...record, values: { ...record.values, ...updates.get(record.id) } } : record) });
    if (collection === 'evidence-library') persistSources((current) => apply(current) as typeof current); else persistBookmarks((current) => apply(current) as typeof current);
  };
  const [error, setError] = useState('');
  const targets = linkTargets(bookmarks, sources);
  const stale = staleProcedures(data.notes, now);
  const dormant = dormantTopics(collections['research-projects']?.records ?? [], now);
  const stuck = stuckHandoffs(flow.handoffs, now);
  const ends = deadEnds({ decisions: decisions.value.records, manuscripts: collections['writing-manuscripts']?.records ?? [], handoffs: flow.handoffs, now });
  // A monthly, time-boxed run: tick off each section, then finish. Runs are kept as records.
  const run = runs.records.find((item) => item.status === 'Running');
  const checked: string[] = run ? JSON.parse(run.values.checked || '[]') : [];
  const since = daysSinceRun(runs.records, now);
  const remaining = run ? Math.max(0, Math.ceil((Date.parse(run.values.startedAt) + Number(run.values.minutes || 45) * 60000 - now.getTime()) / 60000)) : 0;
  const updateRun = (values: Record<string, string>, status?: string, date?: string) => persistRuns((current) => ({ ...current, records: current.records.map((item) => item.id === run?.id ? { ...item, status: status ?? item.status, date: date ?? item.date, values: { ...item.values, ...values } } : item) }));
  const startRun = () => persistRuns((current) => ({ ...current, records: [{ id: newLifeId('record'), title: `Maintenance ${now.toISOString().slice(0, 7)}`, status: 'Running', category: 'Maintenance', recurrence: 'Once', favorite: false, tags: [], values: { startedAt: now.toISOString(), minutes: '45', checked: '[]' }, checklist: [], log: [] }, ...current.records] }));
  const toggle = (title: string) => updateRun({ checked: JSON.stringify(checked.includes(title) ? checked.filter((item) => item !== title) : [...checked, title]) });
  const finishRun = () => updateRun({ finishedAt: now.toISOString(), checkedCount: String(checked.length) }, 'Done', now.toISOString().slice(0, 10));
  const sectionProps = (title: string) => run ? { checked: checked.includes(title), onCheck: () => toggle(title) } : {};
  const SECTION_COUNT = 15;

  // Checks links in server-sized batches (25), only those unchecked for 30 days unless `all`.
  const checkLinks = async (all = false) => {
    setChecking(true); setError('');
    const due = new Set((all ? [...sources, ...bookmarks] : dueLinks).map((record) => record.id));
    const queue = targets.filter((item) => due.has(item.id));
    try {
      for (let index = 0; index < queue.length; index += 25) {
        setProgress(`${index}/${queue.length}`);
        const batch = queue.slice(index, index + 25);
        const results = await checkWatchesOnServer(batch.map((item) => ({ id: item.id, url: item.url })));
        const at = new Date().toISOString();
        for (const collection of ['evidence-library', 'bookmark-read-later']) {
          const updates = new Map(results.filter((result) => batch.find((item) => item.id === result.id)?.collection === collection)
            .map((result) => [String(result.id), { linkStatus: result.status === 'Failed' ? 'dead' : 'ok', linkCheckedAt: at, linkError: result.status === 'Failed' ? String(result.error || 'Unreachable').slice(0, 300) : '' }]));
          if (updates.size) stamp(collection, updates);
        }
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setChecking(false); setProgress(''); }
  };
  // Saves a server copy of important pages (cited sources, favourite bookmarks) into workspace files.
  const archivePages = async () => {
    setChecking(true); setError('');
    try {
      for (const [index, record] of toArchive.slice(0, 25).entries()) {
        setProgress(`archiving ${index + 1}/${Math.min(25, toArchive.length)}`);
        const copy = await serverNetworkServices.archive.capture(record.values.url) as { fileId?: string; archivedAt?: string };
        if (!copy.fileId) continue;
        stamp(sources.includes(record) ? 'evidence-library' : 'bookmark-read-later', new Map([[record.id, { archiveFileId: copy.fileId, archivedAt: copy.archivedAt ?? new Date().toISOString() }]]));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setChecking(false); setProgress(''); }
  };
  const merge = (group: LifeRecord[]) => {
    const result = mergeSources(group, claims);
    persistSources((current) => ({ ...current, records: current.records.filter((record) => !result.removed.includes(record.id)).map((record) => record.id === result.kept.id ? result.kept : record) }));
    const changed = new Map(result.claims.map((claim) => [claim.id, claim]));
    persistClaims((current) => ({ ...current, records: current.records.map((claim) => changed.get(claim.id) ?? claim) }));
  };
  const noteButton = (id: number, label: ReactNode) => <button type="button" className="text-left text-sm hover:text-primary hover:underline" onClick={() => onOpenNote(id)}>{label}</button>;
  const issues = flagged.length + dead.length + duplicates.length + stuck.length + ends.length + stale.length + dormant.length + report.brokenLinks.length + report.orphans.length + report.empty.length + report.duplicates.length + report.unusedTags.length + report.uncitableSources.length + report.unsupportedClaims.length + (dead?.length ?? 0);

  return <ToolPage title="Workspace Health" icon={HeartPulse} wide
    description={data.loading ? 'Reading the workspace…' : issues ? `${issues} things to tidy · ${data.notes.length} notes checked` : `All clear · ${data.notes.length} notes checked`}
    toolbar={run ? <div className="flex w-full flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1.5 font-medium"><Timer className="size-3.5" />{remaining > 0 ? `${remaining} min left` : 'Time is up: finish the section you are on and stop.'}</span>
        <span className="text-muted-foreground">{checked.length} of {SECTION_COUNT} sections reviewed</span>
        <Button size="sm" className="ml-auto h-7" onClick={finishRun}><CheckCircle2 />Finish run</Button>
      </div> : <div className="flex w-full flex-wrap items-center gap-3 text-xs">
        <span className={cn(since === null || since >= 30 ? 'font-medium text-warning' : 'text-muted-foreground')}>
          {since === null ? 'No maintenance run recorded yet.' : since >= 30 ? `Last run ${since} days ago: the monthly run is due.` : `Last run ${since} ${since === 1 ? 'day' : 'days'} ago; next one due in ${30 - since} days.`}
        </span>
        <Button size="sm" variant={since === null || since >= 30 ? 'primary' : 'outline'} className="ml-auto h-7" onClick={startRun}><Timer />Start 45-minute run</Button>
      </div>}
    actions={<Button size="sm" variant="outline" disabled={checking || !dueLinks.length} onClick={() => void checkLinks()}>{checking ? <Loader2 className="animate-spin" /> : <Unlink />}{checking && progress ? progress : `Check ${dueLinks.length} links`}</Button>}>
    <div className="grid gap-4 lg:grid-cols-2">
      <Check {...sectionProps('Broken [[links]]')} title="Broken [[links]]" hint="Links to note titles that do not exist. Fix the title or create the note." count={report.brokenLinks.length}>
        {report.brokenLinks.slice(0, SHOWN).map((item, index) => <li key={`${item.note.id}:${index}`}>{noteButton(item.note.id, <><span className="font-medium">{item.note.title}</span> <span className="text-muted-foreground">→ [[{item.target}]]</span></>)}</li>)}
      </Check>
      <Check {...sectionProps('Orphan notes')} title="Orphan notes" hint="No links in or out and no tags, so nothing leads back to them." count={report.orphans.length}>
        {report.orphans.slice(0, SHOWN).map((note) => <li key={note.id}>{noteButton(note.id, note.title || 'Untitled')}</li>)}
      </Check>
      <Check {...sectionProps('Empty notes')} title="Empty notes" hint="No text at all. Delete them or write something." count={report.empty.length}>
        {report.empty.slice(0, SHOWN).map((note) => <li key={note.id} className="flex items-center gap-2">{noteButton(note.id, note.title || 'Untitled')}
          <button type="button" className="ml-auto text-xs text-destructive hover:underline" onClick={() => { if (window.confirm(`Move “${note.title || 'Untitled'}” to the trash?`)) void data.deleteNote(note.id); }}>Trash</button></li>)}
      </Check>
      <Check {...sectionProps('Duplicate titles')} title="Duplicate titles" hint="Same title, so [[links]] resolve to only the first one." count={report.duplicates.length}>
        {report.duplicates.slice(0, SHOWN).map((group) => <li key={group[0].id} className="flex flex-wrap gap-x-3">{group.map((note) => <span key={note.id}>{noteButton(note.id, `${note.title} #${note.id}`)}</span>)}</li>)}
      </Check>
      <Check {...sectionProps('Sources you cannot cite')} title="Sources you cannot cite" hint="No DOI, ISBN or URL. Look them up in Sources & Citations." count={report.uncitableSources.length}>
        {report.uncitableSources.slice(0, SHOWN).map((item) => <li key={item.id}><Link className="text-sm hover:text-primary hover:underline" to={`/app/evidence-library?record=${item.id}`}>{item.title}</Link></li>)}
      </Check>
      <Check {...sectionProps('Claims without sources')} title="Claims without sources" hint="Open claims that no source supports yet." count={report.unsupportedClaims.length}>
        {report.unsupportedClaims.slice(0, SHOWN).map((item) => <li key={item.id}><Link className="text-sm hover:text-primary hover:underline" to={`/app/evidence-claims?record=${item.id}`}>{item.title}</Link></li>)}
      </Check>
      <Check {...sectionProps('Stuck handoffs')} title="Stuck handoffs" hint="Handed to a stage 4+ weeks ago and never taken. Take it now, return it to Bookmarks, or drop it." count={stuck.length}>
        {stuck.slice(0, SHOWN).map((item) => <li key={item.id} className="flex items-center gap-2 text-sm">
          <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-primary hover:underline" onClick={() => { void flow.update(item.id, { status: 'taken' }); navigateView(takeRoute(item)); }}>{item.title}</button>
          <span className="shrink-0 text-xxs text-muted-foreground">{item.from} → {item.to}</span>
          <button type="button" className="text-xs text-primary hover:underline" onClick={() => { readLater({ title: item.title, url: item.url, note: item.note }); void flow.update(item.id, { status: 'done', outcome: 'Back to Bookmarks' }); }}>Bookmarks</button>
          <button type="button" className="text-xs text-destructive hover:underline" onClick={() => void flow.update(item.id, { status: 'dropped', outcome: 'Dropped in maintenance' })}>Drop</button>
        </li>)}
      </Check>
      <Check {...sectionProps('Dead ends')} title="Dead ends" hint="Work that stopped where the flow continues: decisions never made into anything, finished pieces never encoded or practiced. Hints, not errors." count={ends.length}>
        {ends.slice(0, SHOWN).map((item) => <li key={`${item.kind}:${item.title}`} className="text-sm"><Link className="hover:text-primary hover:underline" to={`/app/${item.view}`}>{item.title}</Link> <span className="text-xs text-muted-foreground">· {item.ageDays} days · {item.hint}</span></li>)}
      </Check>
      <Check {...sectionProps('Stale procedures')} title="Stale procedures" hint="SOPs, runbooks, playbooks and checklists untouched for 6 months. Do they still match reality?" count={stale.length}>
        {stale.slice(0, SHOWN).map((note) => <li key={note.id}>{noteButton(note.id, <>{note.title} <span className="text-xs text-muted-foreground">· {note.updatedAt?.slice(0, 10)}</span></>)}</li>)}
      </Check>
      <Check {...sectionProps('Dormant research topics')} title="Dormant research topics" hint="Active Deep Research topics opened 60+ days ago. Finish, park or close them (at most 3 active)." count={dormant.length}>
        {dormant.slice(0, SHOWN).map((item) => <li key={item.id}><Link className="text-sm hover:text-primary hover:underline" to="/app/deep-research-projects">{item.title}</Link></li>)}
      </Check>
      <Check {...sectionProps('Unused tags')} title="Unused tags" hint="Tags no note carries any more." count={report.unusedTags.length}>
        {report.unusedTags.length > 0 && <li className="flex flex-wrap gap-1.5">{report.unusedTags.slice(0, 40).map((tag) => <span key={tag.id} className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">#{tag.name}</span>)}</li>}
      </Check>
      <Check {...sectionProps('Dead links')} title="Dead links" hint={`Bookmark and source URLs that did not answer. ${dueLinks.length ? `${dueLinks.length} not checked in ${LINK_RECHECK_DAYS} days.` : 'All checked recently.'}`} count={dead.length}>
        <li className="flex flex-wrap gap-2 pb-1">
          <Button size="sm" variant="outline" disabled={checking || !dueLinks.length} onClick={() => void checkLinks()}>{checking && progress && !progress.startsWith('archiving') ? `Checking ${progress}` : `Check ${dueLinks.length} due links`}</Button>
          <Button size="sm" variant="ghost" disabled={checking} onClick={() => void checkLinks(true)}>Recheck all</Button>
        </li>
        {error && <li role="alert" className="text-sm text-destructive">{error}</li>}
        {dead.map(({ record, collection }) => <li key={record.id} className="text-sm"><Link className="hover:text-primary hover:underline" to={`/app/${collection}`}>{record.title}</Link>
          <span className="text-xs text-muted-foreground"> · {record.values.linkError || 'Unreachable'}{record.values.archiveFileId ? ' · archived copy saved' : ''} · </span>
          <a className="text-xs text-primary hover:underline" href={`https://web.archive.org/web/*/${record.values.url}`} target="_blank" rel="noreferrer">look for an archived copy</a></li>)}
      </Check>
      <Check {...sectionProps('Pages to archive')} title="Pages to archive" hint="Sources your settled claims cite and favourite bookmarks without a saved copy. Archiving stores the page in your workspace files." count={toArchive.length}>
        {toArchive.length > 0 && <li className="pb-1"><Button size="sm" variant="outline" disabled={checking} onClick={() => void archivePages()}>{checking && progress.startsWith('archiving') ? progress : `Archive ${Math.min(25, toArchive.length)} pages`}</Button></li>}
        {toArchive.slice(0, 8).map((record) => <li key={record.id} className="truncate text-sm">{record.title} <span className="text-xs text-muted-foreground">· {record.values.url}</span></li>)}
      </Check>
      <Check {...sectionProps('Source integrity')} title="Source integrity" hint={`Retracted or corrected works, and preprints that have a published version. ${integrityTodo.length ? `${integrityTodo.length} sources with a DOI not checked in 30 days.` : 'All checked recently.'}`} count={flagged.length}>
        {integrityTodo.length > 0 && <li className="pb-1"><Button size="sm" variant="outline" disabled={checking} onClick={() => void checkIntegrity()}>{checking && progress.startsWith('integrity') ? `Checking ${progress.slice(10)}` : `Check ${integrityTodo.length} sources`}</Button></li>}
        {flagged.map((source) => <li key={source.id} className="text-sm"><Link className="hover:text-primary hover:underline" to="/app/evidence-library">{source.title}</Link>
          <span className={source.values.integrity === 'Retracted' ? 'text-xs text-destructive' : 'text-xs text-warning'}> · {[source.values.integrity !== 'None' && source.values.integrity, source.values.publishedDoi && `published as ${source.values.publishedDoi}`].filter(Boolean).join(' · ')}</span></li>)}
      </Check>
      <Check {...sectionProps('Duplicate sources')} title="Duplicate sources" hint="The same work saved more than once (same DOI, address, or title and year). Merging keeps the fullest record and repoints the claims that cite the others." count={duplicates.length}>
        {duplicates.slice(0, 10).map((group) => <li key={group.map((item) => item.id).join('|')} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1">{group.map((item) => item.title).join(' · ')}</span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => merge(group)}>Merge {group.length}</Button></li>)}
      </Check>
    </div>
  </ToolPage>;
}

function Check({ title, hint, count, pending, checked, onCheck, children }: { title: string; hint: string; count: number; pending?: boolean; checked?: boolean; onCheck?: () => void; children?: ReactNode }) {
  return <section aria-label={title} className={cn('rounded-lg border bg-card', checked ? 'border-success/50' : 'border-border')}>
    <h2 className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-sm font-semibold">
      {onCheck ? <label className="flex cursor-pointer items-center gap-2"><Checkbox checked={checked} onCheckedChange={onCheck} aria-label={`Reviewed ${title}`} />{title}</label> : title}
      <span className={count ? 'rounded-full bg-warning/15 px-2 text-xs tabular-nums text-warning' : 'text-xs tabular-nums text-muted-foreground'}>{pending ? '–' : count || '✓'}</span></h2>
    <ul className="space-y-1.5 px-4 py-3">{children}{!pending && count === 0 && <li className="text-sm text-muted-foreground">Nothing to fix.</li>}</ul>
    <p className="border-t border-border px-4 py-2 text-xxs text-muted-foreground">{hint}{count > SHOWN ? ` Showing ${SHOWN} of ${count}.` : ''}</p>
  </section>;
}
