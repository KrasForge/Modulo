import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/ui';
import { authenticatedRequest } from '../../services/authenticatedRequest';

interface Summary {
  configured: boolean;
  state: 'none' | 'running' | 'ready' | 'failed';
  current?: boolean;
  summary?: string;
  key_points?: string[];
}

const REASONS: Record<string, string> = {
  techne_not_configured: 'Summaries need Techne, which is not set up on this server.',
  techne_unavailable: 'Techne does not answer. Try again later; your note is unchanged.',
  ai_disabled: 'AI is turned off in knowledge search settings.',
  summary_limit: 'Daily summary limit reached.',
  note_too_long: 'This note is too long for a summary.',
  note_is_empty: 'This note has no text yet.',
};
const POLL_MS = 3000;

async function call(noteId: number, signal: AbortSignal, body?: unknown): Promise<Summary> {
  const response = await authenticatedRequest(`/api/note-summaries/${noteId}`, {
    signal,
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.ok) return response.json();
  const code = ((await response.json().catch(() => ({}))) as { code?: string }).code ?? '';
  throw new Error(
    REASONS[code] ??
      (response.status >= 500
        ? 'Praxis does not answer. Try again later; your note is unchanged.'
        : `Summary failed (${response.status}).`),
  );
}

/** A summary that Techne writes in a run of Praxis. The note goes there only after clicking the button. */
export function NoteSummary({ noteId }: { noteId: number }) {
  const [value, setValue] = useState<Summary>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (signal: AbortSignal, body?: unknown) => {
      try {
        const next = await call(noteId, signal, body);
        if (!signal.aborted) {
          setValue(next);
          setError('');
        }
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Summary failed.');
      }
    },
    [noteId],
  );

  useEffect(() => {
    setValue(undefined);
    setError('');
    setCopied(false);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (value?.state !== 'running') return;
    const controller = new AbortController();
    const timer = window.setInterval(() => void load(controller.signal), POLL_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [value?.state, load]);

  if (value && !value.configured) {
    return (
      <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">AI Summary unavailable</p>
        <p className="mt-1 leading-relaxed">{REASONS.techne_not_configured}</p>
      </div>
    );
  }

  const running = busy || value?.state === 'running';
  const upToDate = value?.state === 'ready' && value.current;
  const triggerLabel =
    value?.state === 'ready' ? 'Send the changed note to Techne' : 'Send note to Techne for a summary';

  return (
    <div className="space-y-3 text-xs">
      {!upToDate && (
        <div className="rounded-xl border border-border/70 bg-surface/40 p-3">
          <Button
            size="sm"
            variant="primary"
            className="h-8 w-full justify-center gap-1.5 text-xs"
            disabled={running}
            aria-label={triggerLabel}
            onClick={() => {
              setBusy(true);
              void load(new AbortController().signal, { consent: true }).finally(() => setBusy(false));
            }}
          >
            {running ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : value?.state === 'ready' ? (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3.5" aria-hidden="true" />
            )}
            <span>{running ? 'Generating…' : value?.state === 'ready' ? 'Refresh summary' : 'Generate summary'}</span>
          </Button>
          <p className="mt-2 text-xxs leading-relaxed text-muted-foreground">
            Sent to Techne only when you click generate.
          </p>
        </div>
      )}

      {value?.state === 'failed' && (
        <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs text-warning">
          The last summary failed. Try generating again.
        </p>
      )}

      {value?.state === 'ready' && (
        <div className="space-y-2.5 rounded-xl border border-border/70 bg-surface/60 p-3">
          {!value.current && (
            <p role="status" className="text-xxs text-muted-foreground">
              Generated from an earlier version of this note.
            </p>
          )}
          <p className="whitespace-pre-wrap leading-relaxed text-foreground">{value.summary}</p>
          {!!value.key_points?.length && (
            <ul className="list-disc space-y-1 border-t border-border/60 pl-4 pt-2 text-xxs text-muted-foreground">
              {value.key_points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-full justify-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => {
              void navigator.clipboard.writeText(value.summary ?? '');
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? <Check className="size-3 text-success" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy summary'}
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
