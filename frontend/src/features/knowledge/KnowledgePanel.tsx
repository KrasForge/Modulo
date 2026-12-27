import { useEffect, useRef, useState } from 'react';
import { authenticatedRequest } from '../../services/authenticatedRequest';
import { Badge, Button, Input } from '@/ui';
import type { BitemporalKgData } from '../chora/bitemporalKg';
import { ChoraCanvas } from '../chora/ChoraCanvas';
import { useAskesisDraftQueue } from './askesisInternalize';
import { IntakeSessionPill } from './IntakeSessionPill';
import { KbWikiSyncPanel } from './KbWikiSyncPanel';
import type { ExistingWikiNote, WikiSyncInboxProposalCard, WikiSyncPlan } from './kbWikiSync';
import { KnowledgeProvider, type Preferences } from './KnowledgeProvider';

interface Hit { noteId: number; title: string; excerpt: string; score: number; lexicalScore: number; vectorScore: number; provider: string; model: string }
interface Answer { answer: string; answered: boolean; notice: string; citations: { noteId: number; title: string; excerpt: string }[] }
interface Suggestion { id: string; targetNoteId: number; explanation: string; status: string }

async function request<T>(path: string, signal: AbortSignal, body?: unknown, method = 'POST'): Promise<T> {
  const response = await authenticatedRequest(`/api/knowledge/${path}`, {
    signal, ...(body === undefined ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`Knowledge request failed (${response.status}). Your notes are still available.`);
  return response.json();
}

export function KnowledgePanel({
  noteId,
  onSelect,
  onLinksChanged,
  onParkToContext,
  wikiNotes,
  pendingWikiSync,
  onApproveWikiSync,
  onRejectWikiSync,
  bitemporalKg,
  embedded = false,
}: {
  noteId?: number;
  onSelect: (id: number) => void;
  onLinksChanged: () => Promise<void>;
  onParkToContext?: () => void;
  wikiNotes?: readonly ExistingWikiNote[];
  pendingWikiSync?: WikiSyncPlan | null;
  onApproveWikiSync?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  onRejectWikiSync?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  bitemporalKg?: BitemporalKgData | null;
  embedded?: boolean;
}) {
  const [open, setOpen] = useState(embedded);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [answer, setAnswer] = useState<Answer>();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [preferences, setPreferences] = useState<Preferences>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const askesisDrafts = useAskesisDraftQueue();
  const active = useRef<AbortController>();
  useEffect(() => {
    setHits([]); setAnswer(undefined); setSuggestions([]); setError(''); setNotice('');
    return () => active.current?.abort();
  }, [noteId]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request<Preferences>('preferences', controller.signal).then(setPreferences).catch(e => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [open]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(''); setNotice('');
    try { await action(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Knowledge is unavailable.'); }
    finally { if (active.current === controller) setBusy(false); }
  }
  function cancel() { active.current?.abort(); setBusy(false); setNotice('Request cancelled.'); }

  const body = (
    <div className={embedded ? 'space-y-3 text-xs' : 'max-h-[50vh] space-y-3 overflow-y-auto py-3 text-sm'}>
      <p className="text-muted-foreground">{preferences?.provider_mode === 'REMOTE' ? 'Noesis receives the text of your notes and searches.' : 'Note text stays on this server.'} Answers quote your notes and link to their sources.</p>
      <KnowledgeProvider value={preferences} disabled={busy} onChange={next => void run(async signal => {
        const value = await request<Preferences>('preferences', signal, next, 'PUT');
        if (!signal.aborted) { setPreferences(value); setAnswer(undefined); setHits([]); setSuggestions([]); }
      })} />
      {askesisDrafts.length > 0 && (
        <div aria-label="Askesis draft queue" className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface/60 px-2.5 py-1.5 text-xs">
          <Badge variant="outline">Askesis drafts: {askesisDrafts.length}</Badge>
          <span className="text-muted-foreground">
            {askesisDrafts.filter((item) => item.kind === 'fsrs_card').length} FSRS · {askesisDrafts.filter((item) => item.kind === 'brier_forecast').length} Brier
          </span>
        </div>
      )}
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void run(async signal => {
        const result = await request<Hit[]>(`search?q=${encodeURIComponent(query)}&limit=20`, signal);
        if (!signal.aborted) { setHits(result); setAnswer(undefined); setNotice(!result.length ? 'No matching notes.' : preferences?.provider_mode === 'REMOTE' && result[0].provider !== 'noesis' ? 'Found without Noesis, which gave no answer.' : ''); }
      }); }}>
        <Input aria-label="Knowledge question or search" placeholder="Search notes or ask a question…" className="min-w-40 flex-1" value={query} maxLength={2000} onChange={e => setQuery(e.target.value)} />
        <Button size="sm" disabled={busy || !query.trim()}>Search</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy || !query.trim() || !preferences || preferences.provider_mode === 'OFF'} onClick={() => void run(async signal => {
          const result = await request<Answer>('ask', signal, { question: query, maxCitations: 5 });
          if (!signal.aborted) { setAnswer(result); setHits([]); }
        })}>Ask Modulo</Button>
        {busy && <Button type="button" size="sm" variant="outline" onClick={cancel}>Cancel</Button>}
      </form>
      {error && <p role="alert" className="text-destructive">{error}</p>}{notice && <p role="status" className="text-muted-foreground">{notice}</p>}
      {answer && <section aria-label="Cited answer" className="space-y-2">
        <p className="whitespace-pre-wrap">{answer.answer}</p><p className="text-muted-foreground">{answer.notice}</p>
        <ol className="list-inside list-decimal space-y-2">{answer.citations.map((citation, index) => <li key={`${citation.noteId}:${index}`}>
          <button className="underline" onClick={() => onSelect(citation.noteId)}>{citation.title}</button>
          <blockquote className="border-l border-border pl-3">{citation.excerpt}</blockquote>
        </li>)}</ol>
      </section>}
      {hits.length > 0 && <ul aria-label="Knowledge results" className="space-y-3">{hits.map(hit => <li key={hit.noteId}>
        <button className="underline" onClick={() => onSelect(hit.noteId)}>{hit.title}</button><p>{hit.excerpt}</p>
        <p className="text-xs text-muted-foreground">Score {hit.score.toFixed(3)} · lexical {hit.lexicalScore.toFixed(3)} · semantic {hit.vectorScore.toFixed(3)} · {hit.provider}/{hit.model}</p>
      </li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || !preferences || preferences.provider_mode === 'OFF'} onClick={() => void run(async signal => {
          const result = await request<{ embedded: number; failed: number }>('embeddings/backfill', signal, {});
          if (!signal.aborted) setNotice(`Indexed ${result.embedded} notes; ${result.failed} failed. Each batch processes up to 100 changed notes; repeat to continue.`);
        })}>Index next batch</Button>
        {noteId !== undefined && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async signal => {
          const result = await request<Suggestion[]>(`notes/${noteId}/suggestions`, signal);
          if (!signal.aborted) { setSuggestions(result.filter(item => item.status === 'PENDING')); setNotice(result.length ? '' : 'No new link suggestions.'); }
        })}>Review suggested links</Button>}
      </div>
      <ul className="space-y-3">{suggestions.map(item => <li key={item.id}>
        <button className="underline" onClick={() => onSelect(item.targetNoteId)}>Open suggested note #{item.targetNoteId}</button>
        <p>{item.explanation}</p><div className="flex flex-wrap gap-2">{(['ACCEPTED', 'REJECTED', 'DISMISSED'] as const).map((decision, index) =>
          <Button key={decision} size="sm" variant="outline" disabled={busy} onClick={() => void run(async signal => {
            await request(`suggestions/${item.id}/decision`, signal, { decision });
            if (!signal.aborted) { setSuggestions(previous => previous.filter(value => value.id !== item.id)); if (decision === 'ACCEPTED') await onLinksChanged(); }
          })}>{['Accept link', 'Reject link', 'Dismiss'][index]}</Button>)}</div>
      </li>)}</ul>
      {((wikiNotes && wikiNotes.length > 0) || pendingWikiSync) && (
        <KbWikiSyncPanel
          notes={wikiNotes ?? []}
          selectedNoteId={noteId}
          onSelectNote={onSelect}
          pendingPlan={pendingWikiSync}
          onApproveSync={onApproveWikiSync}
          onRejectSync={onRejectWikiSync}
        />
      )}
      {bitemporalKg && (
        <ChoraCanvas
          label={`Knowledge graph (${bitemporalKg.kbId})`}
          source={{ kind: 'bitemporal-kg', data: bitemporalKg }}
        />
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="space-y-2.5">
        <IntakeSessionPill compact onParkToContext={onParkToContext ? () => onParkToContext() : undefined} />
        {body}
      </div>
    );
  }

  return <div className="shrink-0 space-y-2 border-b border-border px-4 py-2">
    <IntakeSessionPill compact onParkToContext={onParkToContext ? () => onParkToContext() : undefined} />
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer text-sm">Search knowledge and Ask Modulo</summary>
    {body}
  </details>
  </div>;
}
