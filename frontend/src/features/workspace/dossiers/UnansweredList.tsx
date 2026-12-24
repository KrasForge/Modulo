import { useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Spinner } from '@/ui';
import { CircleHelp } from 'lucide-react';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
import { describeChange, evidenceApi, recorded, type Unanswered } from '../evidence/evidence';

interface Refused { id: string; question: string; at: string; gaps: string[] }

/** Questions of the research view to which Noesis had nothing it could cite. */
async function refusedQuestions(): Promise<Refused[]> {
  const found: Refused[] = [];
  let cursor: string | null = null;
  do {
    const response = await authenticatedRequest(`/api/research/noesis${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`);
    if (!response.ok) throw new Error('The questions could not be loaded.');
    const page = await response.json() as { records?: { key: string; deleted?: boolean; value?: { question?: string; refreshedAt?: string; snapshot?: { status?: string; gaps?: string[] } } }[]; nextCursor?: string | null };
    for (const { key, deleted, value } of page.records ?? []) {
      if (!deleted && value?.snapshot?.status === 'refused') found.push({ id: key, question: value.question ?? key, at: value.refreshedAt ?? '', gaps: value.snapshot.gaps ?? [] });
    }
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return found;
}

/** What Noesis did not answer. It says so (ABSTAIN) instead of guessing, and this is the list of what is missing. */
export function UnansweredList({ navigate }: { navigate: (path: string) => void }) {
  const [claims, setClaims] = useState<Unanswered[] | null>(null);
  const [questions, setQuestions] = useState<Refused[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void Promise.allSettled([evidenceApi.unanswered(), refusedQuestions()]).then(([first, second]) => {
      if (!current) return;
      setClaims(first.status === 'fulfilled' ? first.value : []);
      if (second.status === 'fulfilled') setQuestions(second.value);
      const failed = [first, second].find((one) => one.status === 'rejected') as PromiseRejectedResult | undefined;
      if (failed) setError(`This list is not complete. ${failed.reason instanceof Error ? failed.reason.message : ''}`);
    });
    return () => { current = false; };
  }, []);
  if (!claims) return <Spinner className="size-5 text-muted-foreground" />;
  return <div className="space-y-3">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!claims.length && !questions.length ? !error && <EmptyState icon={<CircleHelp className="size-5" />} title="Nothing is unanswered" description="Claims in your notes that Noesis can neither support nor refute are listed here, with what is missing." />
      : <ul className="divide-y divide-border">
        {claims.map((one) => <li key={`${one.claim}\n${one.area}`} className="space-y-1 py-3 text-sm">
          <div className="flex flex-wrap items-start gap-2"><p className="min-w-0 flex-1 font-medium">{one.claim}</p><Badge variant="outline">ABSTAIN</Badge></div>
          <p className="text-xs text-muted-foreground">{one.reason} · as of {recorded(one.recordedAt)}{one.area && ` · area ${one.area}`}</p>
          {one.missing.length > 0 && <p className="text-xs">Missing: {one.missing.join('; ')}</p>}
          {one.change && <p role="status" className="text-xs text-warning">{describeChange(one.change, 'ABSTAIN')} Check the claim again in its note.</p>}
          <div className="flex flex-wrap gap-2">{one.notes.map((note) => <Button key={note.noteId} size="sm" variant="link" className="h-auto px-0 coarse:min-h-12" onClick={() => navigate(`notes?note=${note.noteId}`)}>{note.title || 'Untitled Note'}</Button>)}
            {!one.notes.length && <span className="text-xs text-muted-foreground">No note has this claim any more.</span>}</div>
        </li>)}
        {questions.map((one) => <li key={one.id} className="space-y-1 py-3 text-sm"><p className="font-medium">{one.question}</p>
          <p className="text-xs text-muted-foreground">Asked in research{one.at && ` · ${recorded(one.at)}`}</p>{one.gaps.length > 0 && <p className="text-xs">Missing: {one.gaps.join(' ')}</p>}</li>)}
      </ul>}
  </div>;
}
