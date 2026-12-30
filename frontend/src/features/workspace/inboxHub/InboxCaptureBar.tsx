import { useEffect, useRef, useState } from 'react';
import { FileUp, Mic, Paperclip, Square, X } from 'lucide-react';
import { Button, Input, Textarea, buttonVariants, cn } from '@/ui';

export interface CaptureSubmitPayload {
  title: string;
  detail?: string;
  file?: File;
}

export interface InboxCaptureBarProps {
  onCapture: (payload: CaptureSubmitPayload) => Promise<void>;
  disabled?: boolean;
}

/**
 * Always-visible capture input at the top of Inbox.
 * Supports quick text/URL capture on Enter, optional notes, drag-and-drop or
 * clipboard paste of files/images/PDFs (with OCR), and live voice memo recording.
 */
export function InboxCaptureBar({ onCapture, disabled = false }: InboxCaptureBarProps) {
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canRecord =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  useEffect(() => {
    return () => {
      if (recorderRef.current?.state === 'recording') {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function attachFile(next: File | undefined) {
    if (!next) return;
    setError(null);
    if (next.size > 10 * 1024 * 1024) {
      setError('Files must be smaller than 10 MB.');
      return;
    }
    setFile(next);
    setExpanded(true);
    if (!title.trim()) {
      setTitle(next.name.replace(/\.[^.]+$/, ''));
    }
  }

  async function toggleVoice() {
    setError(null);
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const ext = recorder.mimeType.includes('mp4') ? 'm4a' : 'webm';
        const audio = new File(chunks, `voice-${Date.now()}.${ext}`, {
          type: recorder.mimeType || 'audio/webm',
        });
        setFile(audio);
        setExpanded(true);
        if (!title.trim()) {
          setTitle(
            `Voice memo · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          );
        }
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
      };
      recorder.start();
      setRecording(true);
    } catch (err) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setRecording(false);
      setError(err instanceof Error ? err.message : 'Microphone access was denied.');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || disabled) return;
    if (!title.trim() && !detail.trim() && !file) return;
    setError(null);
    setBusy(true);
    try {
      const resolvedTitle =
        title.trim() || file?.name || detail.trim().split('\n')[0].slice(0, 120);
      await onCapture({
        title: resolvedTitle,
        detail: detail.trim() || undefined,
        file: file ?? undefined,
      });
      setTitle('');
      setDetail('');
      setFile(null);
      setExpanded(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save capture.');
    } finally {
      setBusy(false);
    }
  }

  const hasInput = Boolean(title.trim() || detail.trim() || file);

  return (
    <form
      data-testid="inbox-capture-bar"
      onSubmit={(e) => void handleSubmit(e)}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        attachFile(e.dataTransfer.files[0]);
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.files[0];
        if (pasted) {
          e.preventDefault();
          attachFile(pasted);
        }
      }}
      className={cn(
        'rounded-lg border bg-card transition-colors',
        dragOver ? 'border-primary bg-primary/5' : 'border-border',
      )}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <Input
          aria-label="Capture to inbox"
          value={title}
          disabled={disabled || busy}
          onFocus={() => setExpanded(true)}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Capture a thought, link, or drop a file…"
          className="h-9 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
        />

        <div className="flex shrink-0 items-center gap-1">
          <label
            title="Attach file, image, PDF (OCR), or email"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
              'h-8 w-8 cursor-pointer text-muted-foreground hover:text-foreground',
            )}
          >
            <FileUp className="size-4" aria-hidden="true" />
            <span className="sr-only">Attach file</span>
            <input
              type="file"
              className="sr-only"
              disabled={disabled || busy}
              onChange={(e) => {
                attachFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>

          <Button
            type="button"
            size="icon-sm"
            variant={recording ? 'destructive' : 'ghost'}
            disabled={!canRecord || disabled || busy}
            onClick={() => void toggleVoice()}
            title={recording ? 'Stop recording' : 'Record voice memo'}
            aria-label={recording ? 'Stop recording' : 'Record voice memo'}
            className={cn(
              'h-8 w-8',
              !recording && 'text-muted-foreground hover:text-foreground',
            )}
          >
            {recording ? <Square className="size-3.5" /> : <Mic className="size-4" />}
          </Button>

          {(hasInput || expanded) && (
            <Button
              type="submit"
              size="sm"
              disabled={disabled || busy || !hasInput}
              className="ml-1 h-8 px-3 text-xs"
            >
              {busy ? 'Saving…' : 'Add'}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 border-t border-border/70 px-3 py-2.5">
          <Textarea
            aria-label="Capture details"
            rows={2}
            disabled={disabled || busy}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="Add notes or a URL… (Ctrl+Enter to save)"
            className="min-h-12 resize-none border-0 bg-transparent px-1 text-xs leading-relaxed shadow-none focus-visible:ring-0"
          />

          {file && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium text-foreground">{file.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {Math.max(1, Math.round(file.size / 1024))} KB
                </span>
              </div>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => setFile(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="px-1 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
