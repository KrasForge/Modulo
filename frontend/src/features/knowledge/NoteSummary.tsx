import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/ui';
import { authenticatedRequest } from '../../services/authenticatedRequest';

interface Summary { configured: boolean; state: 'none' | 'running' | 'ready' | 'failed'; current?: boolean; summary?: string; key_points?: string[] }

const REASONS: Record<string, string> = {
  techne_not_configured: 'Summaries need Techne, which is not set up on this server.',
  techne_unavailable: 'Techne does not answer. Try again later; your note is unchanged.',
  ai_disabled: 'AI is turned off in the settings of the knowledge search.',
  summary_limit: 'The limit of summaries for today is reached.',
  note_too_long: 'This note is too long for a summary.',
  note_is_empty: 'This note has no text yet.',
};
const POLL_MS = 3000;

async function call(noteId: number, signal: AbortSignal, body?: unknown): Promise<Summary> {
  const response = await authenticatedRequest(`/api/note-summaries/${noteId}`, {
    signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.ok) return response.json();
  const code = ((await response.json().catch(() => ({}))) as { code?: string }).code ?? '';
  throw new Error(REASONS[code] ?? (response.status >= 500 ? 'Praxis does not answer. Try again later; your note is unchanged.' : `The summary failed (${response.status}).`));
}

/** A summary that Techne writes in a run of Praxis. The note goes there only after the click on the button. */
export function NoteSummary({ noteId }: { noteId: number }) {
  const [value, setValue] = useState<Summary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (signal: AbortSignal, body?: unknown) => {
    try { const next = await call(noteId, signal, body); if (!signal.aborted) { setValue(next); setError(''); } }
    catch (reason) { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'The summary failed.'); }
  }, [noteId]);

  useEffect(() => {
    setValue(undefined); setError('');
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    if (value?.state !== 'running') return;
    const controller = new AbortController();
    const timer = window.setInterval(() => void load(controller.signal), POLL_MS);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [value?.state, load]);

  if (value && !value.configured) return <p className="text-xs text-muted-foreground">{REASONS.techne_not_configured}</p>;
  const running = busy || value?.state === 'running';
  const upToDate = value?.state === 'ready' && value.current;
  return <div className="space-y-2 text-xs">
    {!upToDate && <>
      <Button size="sm" variant="outline" className="w-full" disabled={running} onClick={() => {
        setBusy(true);
        void load(new AbortController().signal, { consent: true }).finally(() => setBusy(false));
      }}>{running ? 'Techne is writing…' : value?.state === 'ready' ? 'Send the changed note to Techne' : 'Send note to Techne for a summary'}</Button>
      <p className="text-muted-foreground">The text of this note goes to Techne and its language model.</p>
    </>}
    {value?.state === 'failed' && <p role="status">The last summary failed. You can ask again.</p>}
    {value?.state === 'ready' && <>
      {!value.current && <p role="status" className="text-muted-foreground">This summary is of an earlier version of the note.</p>}
      <p className="whitespace-pre-wrap leading-relaxed">{value.summary}</p>
      {!!value.key_points?.length && <ul className="list-disc space-y-1 pl-4 text-muted-foreground">{value.key_points.map((point) => <li key={point}>{point}</li>)}</ul>}
      <Button size="sm" variant="ghost" className="w-full" onClick={() => void navigator.clipboard.writeText(value.summary ?? '')}>Copy summary</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
