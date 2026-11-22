// Reviewer comments (Iteration): each comment of a review round as a tracked item with its response and
// status, optionally tied to the claims it challenges; the response letter is written as a note.
import { useMemo, useState } from 'react';
import { FileText, MessageSquareQuote, Plus, Trash2 } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId, type LifeRecord } from './lifeStore';
import { responseLetter } from './scholarly';

const STATUSES = ['Open', 'Addressed', 'Rebutted', 'Won’t change'] as const;
const STATUS_CLASS: Record<string, string> = { Open: 'text-warning', Addressed: 'text-success', Rebutted: 'text-info', 'Won’t change': 'text-muted-foreground' };
const REVIEWERS = ['Reviewer 1', 'Reviewer 2', 'Reviewer 3', 'Editor'];

export function ReviewCommentsView({ navigateView }: WorkspaceViewProps) {
  const [manuscripts] = useLifeCollection('writing-manuscripts');
  const [claims] = useLifeCollection('evidence-claims');
  const [data, persist] = useLifeCollection('review-comments');
  const [manuscriptId, setManuscriptId] = useState(() => manuscripts.records[0]?.id ?? '');
  const manuscript = manuscripts.records.find((item) => item.id === manuscriptId);
  const rounds = useMemo(() => [...new Set(data.records.filter((item) => item.values.manuscriptId === manuscriptId).map((item) => item.values.round || '1'))].sort(), [data.records, manuscriptId]);
  const [round, setRound] = useState('1');
  const comments = data.records.filter((item) => item.values.manuscriptId === manuscriptId && (item.values.round || '1') === round);
  const [draft, setDraft] = useState({ reviewer: 'Reviewer 1', section: '', text: '', claimId: '' });
  const [note, setNote] = useState<{ id: number; title: string }>();
  const done = comments.filter((item) => item.status !== 'Open').length;
  const patch = (id: string, update: Partial<LifeRecord> & { values?: Record<string, string> }) =>
    persist((current) => ({ ...current, records: current.records.map((item) => item.id === id ? { ...item, ...update, values: { ...item.values, ...(update.values ?? {}) } } : item) }));
  const add = () => {
    if (!draft.text.trim() || !manuscriptId) return;
    persist((current) => ({ ...current, records: [...current.records, { id: newLifeId('record'), title: draft.text.trim().slice(0, 1000), status: 'Open', category: draft.reviewer, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
      values: { manuscriptId, round, section: draft.section.trim(), claimIds: draft.claimId, response: '', addedAt: new Date().toISOString() } }] }));
    setDraft({ ...draft, section: '', text: '', claimId: '' });
  };
  if (!manuscripts.records.length) return <ToolPage title="Reviewer comments" icon={MessageSquareQuote}>
    <ToolEmpty icon={MessageSquareQuote} title="No manuscripts yet">Create the manuscript in Creation → Manuscripts first; reviewer comments are tracked per manuscript and round.</ToolEmpty>
  </ToolPage>;
  return <ToolPage title="Reviewer comments" icon={MessageSquareQuote} wide
    description={comments.length ? `${done} of ${comments.length} answered in round ${round}` : 'Track each comment of a review round and its response'}
    actions={<div className="flex items-center gap-2">
      <Select value={manuscriptId} onValueChange={(value) => { setManuscriptId(value); setNote(undefined); }}><SelectTrigger aria-label="Manuscript" className="h-8 w-56"><SelectValue placeholder="Manuscript" /></SelectTrigger>
        <SelectContent>{manuscripts.records.map((item) => <SelectItem key={item.id} value={item.id}>{item.title.slice(0, 60)}</SelectItem>)}</SelectContent></Select>
      <Select value={round} onValueChange={(value) => { setRound(value); setNote(undefined); }}><SelectTrigger aria-label="Review round" className="h-8 w-28"><SelectValue /></SelectTrigger>
        <SelectContent>{[...new Set([...rounds, '1', String(Number(rounds.at(-1) ?? '1') + 1)])].sort().map((value) => <SelectItem key={value} value={value}>Round {value}</SelectItem>)}</SelectContent></Select>
    </div>}>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Comments" className="space-y-3">
        {!comments.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No comments in this round yet. Paste them in one at a time on the right.</p>}
        {REVIEWERS.concat([...new Set(comments.map((item) => item.category))].filter((name) => !REVIEWERS.includes(name))).map((reviewer) => {
          const items = comments.filter((item) => item.category === reviewer);
          if (!items.length) return null;
          return <div key={reviewer} className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{reviewer}</h3>
            {items.map((item, index) => {
              const linked = (item.values.claimIds ?? '').split(',').map((id) => claims.records.find((claim) => claim.id === id.trim())).filter((claim): claim is LifeRecord => Boolean(claim));
              return <article key={item.id} className="space-y-2 rounded-lg border border-border bg-card p-3">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm"><span className="font-medium">{index + 1}.</span> {item.values.section && <span className="text-xs text-muted-foreground">({item.values.section}) </span>}{item.title}</p>
                  <Select value={item.status} onValueChange={(status) => patch(item.id, { status })}><SelectTrigger aria-label="Status" className={cn('h-7 w-36 text-xs', STATUS_CLASS[item.status])}><SelectValue /></SelectTrigger>
                    <SelectContent>{STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent></Select>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete comment" onClick={() => persist((current) => ({ ...current, records: current.records.filter((entry) => entry.id !== item.id) }))}><Trash2 /></Button>
                </div>
                {linked.length > 0 && <p className="text-xs text-muted-foreground">Challenges: {linked.map((claim) => <span key={claim.id} className={cn(['Contested', 'Refuted'].includes(claim.status) && 'text-warning')}>{claim.title.slice(0, 70)} ({claim.status.toLowerCase()}); </span>)}</p>}
                <Textarea aria-label="Response" rows={2} defaultValue={item.values.response} placeholder="Your response, and what changed in the manuscript…"
                  onBlur={(event) => event.target.value !== (item.values.response ?? '') && patch(item.id, { values: { response: event.target.value } })} />
              </article>;
            })}
          </div>;
        })}
      </section>
      <aside className="space-y-3">
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(event) => { event.preventDefault(); add(); }}>
          <h3 className="text-xs font-semibold">Add a comment</h3>
          <div className="grid grid-cols-2 gap-2">
            <Select value={draft.reviewer} onValueChange={(reviewer) => setDraft({ ...draft, reviewer })}><SelectTrigger aria-label="Reviewer" className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>{REVIEWERS.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent></Select>
            <Input aria-label="Section" value={draft.section} onChange={(event) => setDraft({ ...draft, section: event.target.value })} placeholder="Section, e.g. Methods" className="h-8" />
          </div>
          <Textarea aria-label="Comment" rows={4} value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} placeholder="Paste the reviewer’s comment" />
          {claims.records.length > 0 && <Select value={draft.claimId || 'none'} onValueChange={(claimId) => setDraft({ ...draft, claimId: claimId === 'none' ? '' : claimId })}>
            <SelectTrigger aria-label="Claim it challenges" className="h-8 text-xs"><SelectValue placeholder="Claim it challenges (optional)" /></SelectTrigger>
            <SelectContent><SelectItem value="none">No claim</SelectItem>{claims.records.slice(0, 200).map((claim) => <SelectItem key={claim.id} value={claim.id}>{claim.title.slice(0, 70)}</SelectItem>)}</SelectContent></Select>}
          <Button size="sm" disabled={!draft.text.trim()}><Plus />Add comment</Button>
        </form>
        <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p className="text-xs text-muted-foreground">{done} of {comments.length} answered{comments.some((item) => !item.values.response?.trim()) ? ` · ${comments.filter((item) => !item.values.response?.trim()).length} without a written response` : ''}</p>
          {note ? <Button size="sm" variant="ghost" onClick={() => navigateView(`notes?note=${note.id}`)}><FileText />Open “{note.title.slice(0, 30)}”</Button>
            : <Button size="sm" variant="outline" disabled={!comments.length} onClick={() => void createCoreAPI().createNote(`Response to reviewers: ${manuscript?.title ?? 'manuscript'} (round ${round})`, responseLetter(manuscript?.title ?? '', round, comments), ['review']).then((created) => setNote({ id: created.id, title: created.title }))}><FileText />Write response letter</Button>}
        </section>
      </aside>
    </div>
  </ToolPage>;
}
