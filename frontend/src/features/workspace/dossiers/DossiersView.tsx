import { lazy, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, FileCheck2, GraduationCap, Upload } from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, EmptyState, Input, Label, Spinner, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/ui';
import { boundTo } from '../drills/drillSources';
import { evidenceApi, type Citation } from '../evidence/evidence';
import { Quote } from '../evidence/EvidenceCard';
import { FLASHCARDS_PLUGIN_ID } from '../foundationTools';
import { newLearningRecord } from '../learningTools';
import { useLearningCollection } from '../useLearningCollection';
import { spanOf } from '../shell/omnibar';
import { ConfirmDelete } from '../viewkit';
import { dayKey } from '../noteDates';
import { dossiersApi, newestOf, type Dossier, type DossierKind, type DossierList, type MetronTable } from './dossiersApi';
import { ViewSwitch } from '../../chora/ViewSwitch';
import { citationGraph, passageText, sectionsOf, type DossierPassage, type DossierSection } from './passages';
import { UnansweredList } from './UnansweredList';

const KINDS: Record<DossierKind, string> = {
  'noesis-report-export-v1': 'Noesis report', 'noesis.evidence-bundle-v1': 'Noesis evidence', 'metron.wap-receipt-v1': 'Metron run receipt',
  'modulo.metron-table-v1': 'Metron table', 'logos.receipt-v1': 'Logos proof receipt',
};
const LinkCanvas = lazy(() => import('../../chora/LinkCanvas'));
const TONE = { good: 'text-success', bad: 'text-destructive', open: 'text-warning' } as const;
const day = (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }));
const said = (error: unknown) => (error instanceof Error ? error.message : 'It did not work. Try again.');

function LearnForm({ dossier, passage, onDone }: { dossier: Dossier; passage: DossierPassage; onDone: (message: string) => void }) {
  const { commit, error } = useLearningCollection(FLASHCARDS_PLUGIN_ID);
  const [question, setQuestion] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    const text = passageText(passage);
    const card = { ...newLearningRecord('New', 'Concept'), title: question.trim().slice(0, 200), date: dayKey(new Date()), values: {
      front: question.trim(), back: passage.text, deck: dossier.title.slice(0, 200), source: `dossier:${dossier.sha256}:${passage.id}`,
      dossierKind: dossier.kind, dossierSeries: dossier.series, dossierTitle: dossier.title, ...boundTo(text), intervalDays: '0', reps: '0', lapses: '0',
    } };
    if (commit((current) => ({ ...current, records: [card, ...current.records] }))) onDone('The card is in the review queue.');
  };
  return <form className="mt-2 space-y-2" onSubmit={save}>
    <Label className="block space-y-1 text-xs">Question for this passage<Textarea autoFocus required rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} /></Label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex gap-2"><Button type="submit" size="sm" className="coarse:min-h-12" disabled={!question.trim()}>Add card</Button>
      <Button type="button" size="sm" variant="ghost" className="coarse:min-h-12" onClick={() => onDone('')}>Cancel</Button></div>
  </form>;
}

function Document({ dossier, newest, passage: linked, onOpen, onBack, onRemove }: {
  dossier: Dossier; newest: Dossier | undefined; passage: string | null; onOpen: (sha256: string) => void; onBack: () => void; onRemove: () => void;
}) {
  const [sections, setSections] = useState<DossierSection[] | null>(null);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const [learning, setLearning] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [passage, setPassage] = useState(linked);
  useEffect(() => { setPassage(linked); }, [linked, dossier.sha256]);
  const citations = useMemo(() => (sections ? citationGraph(sections) : undefined), [sections]);
  useEffect(() => {
    let current = true;
    setSections(null); setError(''); setLearning(null);
    dossiersApi.body(dossier.sha256).then((body) => { if (current) setSections(sectionsOf(dossier.kind, body)); }, (cause) => { if (current) setError(said(cause)); });
    return () => { current = false; };
  }, [dossier.sha256, dossier.kind]);
  useEffect(() => {
    if (sections && passage) root.current?.querySelector('[data-passage]')?.scrollIntoView?.({ block: 'center' });
  }, [sections, passage]);
  const passages = <div className="space-y-5">{sections?.map((section, n) => <section key={`${n}:${section.title}`} aria-label={section.title}><h3 className="mb-1 text-sm font-semibold">{section.title}</h3>
      <ul className="divide-y divide-border">{section.passages.map((one) => <li key={one.id} {...(one.id === passage ? { 'data-passage': '', 'aria-current': true as const } : {})} className="py-2 data-[passage]:rounded data-[passage]:bg-warning/20 data-[passage]:px-2">
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1 text-sm">
          <p className={`whitespace-pre-wrap break-words ${one.tone ? TONE[one.tone] : ''}`}>{one.text}</p>
          {one.detail && <p className="break-words text-xs text-muted-foreground">{one.detail}</p>}</div>
          <Button size="icon-sm" variant="ghost" className="coarse:size-12" aria-label={`Learn: ${one.text.slice(0, 80)}`} title="Make a drill card" aria-expanded={learning === one.id} onClick={() => { setMessage(''); setLearning(learning === one.id ? null : one.id); }}><GraduationCap /></Button></div>
        {learning === one.id && <LearnForm dossier={dossier} passage={one} onDone={(text) => { setLearning(null); setMessage(text); }} />}
      </li>)}</ul></section>)}</div>;
  return <article ref={root} className="space-y-5">
    <Button variant="ghost" size="sm" className="coarse:min-h-12" onClick={onBack}><ArrowLeft />All documents</Button>
    <header className="space-y-1"><h2 className="break-words text-lg font-semibold">{dossier.title}</h2>
      <p className="text-xs text-muted-foreground">{KINDS[dossier.kind]}{dossier.revision !== null && ` · revision ${dossier.revision}`}{dossier.madeAt && ` · ${day(dossier.madeAt)}`}</p>
      <p className="break-all font-mono text-xxs text-muted-foreground" title="SHA-256 of the document">{dossier.sha256}</p>
      <p className="text-xs text-muted-foreground">{dossier.integrity === 'digest' ? 'Its digest is right: nothing in it was changed. That is no signature.' : 'Not checked: only whoever has the key of Metron can check its seal.'}</p></header>
    {newest && newest.sha256 !== dossier.sha256 && <Alert><AlertDescription className="flex flex-wrap items-center gap-2">There is a newer version{newest.revision !== null && `, revision ${newest.revision}`}.
      <Button size="sm" variant="outline" className="coarse:min-h-12" onClick={() => onOpen(newest.sha256)}>Open it</Button></AlertDescription></Alert>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="text-sm text-success">{message}</p>}
    {!sections && !error && <Spinner className="size-5 text-muted-foreground" />}
    {citations ? <ViewSwitch label="Passages" list={passages} canvas={() => <LinkCanvas label="Citations" graph={citations} selected={passage} onSelect={setPassage} />} /> : passages}
    <ConfirmDelete itemName={dossier.title} itemLabel="document" onDelete={onRemove} className="coarse:size-12" consequence="It is removed from Modulo only. Cards made from it stay, without their source." />
  </article>;
}

/** A passage of a document that Noesis cited, from its address. */
function Span({ address, onBack }: { address: string; onBack: () => void }) {
  const [found, setFound] = useState<Citation | null>(null), [error, setError] = useState('');
  useEffect(() => {
    const span = spanOf(address);
    let current = true;
    setFound(null); setError(span ? '' : 'This is no address of a passage.');
    if (span) evidenceApi.span(span.publication, span.start, span.end).then((one) => { if (current) setFound(one); }, (cause) => { if (current) setError(said(cause)); });
    return () => { current = false; };
  }, [address]);
  return <article className="space-y-4"><Button variant="ghost" size="sm" className="coarse:min-h-12" onClick={onBack}><ArrowLeft />All documents</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {found ? <ul><Quote one={found} /></ul> : !error && <Spinner className="size-5 text-muted-foreground" />}</article>;
}

/** What Modulo can fetch by itself, for the account that is set up as reviewer. */
function Fetch({ sources, onKept }: { sources: DossierList['sources']; onKept: (dossier: Dossier) => void }) {
  const [namespace, setNamespace] = useState('public'), [reportId, setReportId] = useState('');
  const [tables, setTables] = useState<MetronTable[] | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await work(); } catch (cause) { setError(said(cause)); } finally { setBusy(false); }
  };
  if (!sources.noesis && !sources.metron) return null;
  return <details className="rounded-lg border border-border px-4 py-2 text-sm"><summary className="cursor-pointer coarse:min-h-12 coarse:content-center">Fetch from Noesis or Metron</summary>
    <div className="space-y-4 py-3">
      {sources.noesis && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => onKept(await dossiersApi.report(namespace.trim(), reportId.trim()))); }}>
        <Label className="space-y-1 text-xs">Namespace<Input required value={namespace} onChange={(event) => setNamespace(event.target.value)} className="w-40 coarse:h-12" /></Label>
        <Label className="min-w-48 flex-1 space-y-1 text-xs">Report in Noesis<Input required value={reportId} placeholder="report:…" onChange={(event) => setReportId(event.target.value)} className="coarse:h-12" /></Label>
        <Button type="submit" variant="outline" className="coarse:min-h-12" disabled={busy || !reportId.trim()}>Fetch report</Button></form>}
      {sources.metron && (!tables ? <Button variant="outline" className="coarse:min-h-12" disabled={busy} onClick={() => void run(async () => setTables(await dossiersApi.tables()))}>Show tables of Metron</Button>
        : <ul aria-label="Tables of Metron" className="divide-y divide-border">{tables.map((table) => <li key={table.asset} className="flex min-h-12 flex-wrap items-center gap-2 py-1">
          <span className="min-w-0 flex-1"><span className="font-medium">{table.title || table.asset}</span><span className="block text-xs text-muted-foreground">{table.asset} · {table.current ? `${table.current.rows} rows, ${day(table.current.recorded_at)}` : 'nothing published'}</span></span>
          <Button size="sm" variant="outline" className="coarse:min-h-12" disabled={busy} onClick={() => void run(async () => onKept(await dossiersApi.table(table.asset)))}>Keep contract and origin</Button></li>)}</ul>)}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div></details>;
}

export function DossiersView({ navigate, query }: { navigate: (path: string) => void; query: URLSearchParams }) {
  const [list, setList] = useState<DossierList | null>(null);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const load = () => dossiersApi.list().then((found) => { setList(found); setError(''); }, (cause) => setError(said(cause)));
  useEffect(() => { void load(); }, []);
  const open = (sha256: string) => navigate(`dossiers?dossier=${sha256}`);
  const kept = async (dossier: Dossier) => { await load(); open(dossier.sha256); };
  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError('');
    try { await kept(await dossiersApi.keep(await chosen.text())); } catch (cause) { setError(said(cause)); }
  };
  const span = query.get('span'), wanted = query.get('dossier'), shown = list?.items.find((one) => one.sha256 === wanted);
  return <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8"><div className="mx-auto max-w-3xl space-y-5">
    <header className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1"><h1 className="text-xl font-semibold">Dossiers &amp; Receipts</h1>
      <p className="mt-1 text-sm text-muted-foreground">Reports of Noesis, tables of Metron and proofs of Logos, kept as they were issued.</p></div>
      <input ref={file} type="file" accept="application/json,.json" className="hidden" aria-label="Document to add" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
      <Button variant="outline" className="min-h-12" onClick={() => file.current?.click()}><Upload />Add a file</Button></header>
    {error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">{error}<Button size="sm" variant="outline" className="coarse:min-h-12" onClick={() => void load()}>Reload</Button></AlertDescription></Alert>}
    {span ? <Span address={span} onBack={() => navigate('dossiers')} /> : wanted && list ? shown ? <Document dossier={shown} newest={newestOf(list.items, shown.kind, shown.series)} passage={query.get('passage')} onOpen={open} onBack={() => navigate('dossiers')}
      onRemove={() => void dossiersApi.remove(shown.sha256).then(async () => { navigate('dossiers'); await load(); }, (cause) => setError(said(cause)))} />
      : <Alert><AlertDescription className="flex flex-wrap items-center gap-2">This document is not here any more.<Button size="sm" variant="outline" className="coarse:min-h-12" onClick={() => navigate('dossiers')}>All documents</Button></AlertDescription></Alert>
      : <Tabs defaultValue={query.get('tab') === 'unanswered' ? 'unanswered' : 'documents'}>
        <TabsList className="coarse:h-14"><TabsTrigger value="documents" className="coarse:min-h-12">Documents</TabsTrigger><TabsTrigger value="unanswered" className="coarse:min-h-12">Unanswered</TabsTrigger></TabsList>
        <TabsContent value="documents" className="space-y-4 pt-3">
          {list && <Fetch sources={list.sources} onKept={(dossier) => void kept(dossier)} />}
          {!list ? !error && <Spinner className="size-5 text-muted-foreground" />
            : !list.items.length ? <EmptyState icon={<FileCheck2 className="size-5" />} title="No documents yet" description="Add a report exported from Noesis, an evidence bundle, a receipt of Metron or Logos. Each passage can become a drill card." />
              : <ul className="divide-y divide-border">{list.items.map((one) => <li key={one.sha256}><button type="button" onClick={() => open(one.sha256)} className="flex min-h-12 w-full items-center gap-3 py-2 text-left">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{one.title}</span><span className="block text-xs text-muted-foreground">{KINDS[one.kind]}{one.revision !== null && ` · revision ${one.revision}`} · {day(one.madeAt ?? one.createdAt)}</span></span>
                {one.integrity === 'unchecked' && <Badge variant="outline">Not checked</Badge>}</button></li>)}</ul>}
        </TabsContent>
        <TabsContent value="unanswered" className="pt-3"><UnansweredList navigate={navigate} /></TabsContent>
      </Tabs>}
  </div></main>;
}
