import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckSquare,
  Clock,
  FileText,
  FileUp,
  Inbox,
  Link2,
  Mic,
  Paperclip,
  Square,
} from 'lucide-react';
import { Button, Checkbox, Input, Textarea, buttonVariants, cn } from '@/ui';
import {
  extractLocalEntities,
  formatRelativeTime,
  type BoundaryItem,
  type CaptureRouteTarget,
} from './inboxHubModel';
import type { CreateQuickCaptureInput, RouteCaptureOptions, SnoozePreset } from './useInboxHubStore';

export interface CaptureRouterViewProps {
  items: BoundaryItem[];
  selectedItemId: string | null;
  searchQuery?: string;
  onSelectItem: (itemId: string) => void;
  onCreateCapture: (input: CreateQuickCaptureInput) => Promise<BoundaryItem | void> | void;
  onCreateFileCapture: (
    file: File,
    titleOverride?: string,
    notes?: string,
  ) => Promise<{ item: BoundaryItem; attachmentWarning?: string }>;
  onRouteCapture: (
    item: BoundaryItem,
    target: CaptureRouteTarget,
    options?: RouteCaptureOptions,
  ) => Promise<string | void> | void;
  onSnoozeItem: (item: BoundaryItem, preset: SnoozePreset) => Promise<void> | void;
  onArchiveItem: (item: BoundaryItem) => Promise<void> | void;
  onBatchRoute?: (items: BoundaryItem[], target: CaptureRouteTarget) => Promise<void> | void;
  onBatchSnooze?: (items: BoundaryItem[], preset: SnoozePreset) => Promise<void> | void;
  onBatchArchive?: (items: BoundaryItem[]) => Promise<void> | void;
  onNotice?: (message: string) => void;
}

export function CaptureRouterView({
  items,
  selectedItemId,
  searchQuery = '',
  onSelectItem,
  onCreateCapture,
  onCreateFileCapture,
  onRouteCapture,
  onSnoozeItem,
  onArchiveItem,
  onBatchRoute,
  onBatchSnooze,
  onBatchArchive,
  onNotice,
}: CaptureRouterViewProps) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Real browser MediaRecorder voice capture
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
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.summaryPreview.toLowerCase().includes(q) ||
        i.extractedEntities.wikilinks.some((w) => w.toLowerCase().includes(q)),
    );
  }, [items, searchQuery]);

  const selectedItems = useMemo(
    () => filteredItems.filter((i) => selectedIds.has(i.itemId)),
    [filteredItems, selectedIds],
  );

  const previewEntities = useMemo(() => extractLocalEntities(`${title}\n${body}`), [title, body]);

  async function toggleVoiceRecording() {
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
        const audioFile = new File(chunks, `voice-${Date.now()}.${ext}`, {
          type: recorder.mimeType || 'audio/webm',
        });
        setPendingFile(audioFile);
        if (!title.trim()) {
          setTitle(`Voice memo ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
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

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    if (!title.trim() && !body.trim() && !pendingFile) return;

    setSubmitting(true);
    try {
      if (pendingFile) {
        const { item, attachmentWarning } = await onCreateFileCapture(
          pendingFile,
          title.trim() || undefined,
          body.trim() || undefined,
        );
        setTitle('');
        setBody('');
        setPendingFile(null);
        onSelectItem(item.itemId);
        onNotice?.(
          attachmentWarning
            ? `Captured "${item.title}" (${attachmentWarning})`
            : `Captured "${item.title}"`,
        );
      } else {
        const trimmedTitle = title.trim() || body.trim().split('\n')[0].slice(0, 100);
        const isUrl = /^https?:\/\//i.test(body.trim()) || /^https?:\/\//i.test(trimmedTitle);
        const created = await onCreateCapture({
          title: trimmedTitle,
          body: body.trim(),
          captureKind: isUrl ? 'clip' : 'text',
        });
        setTitle('');
        setBody('');
        if (created) {
          onSelectItem(created.itemId);
          onNotice?.(`Captured "${created.title}"`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Capture failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > 10 * 1024 * 1024) {
      setError('Choose a file smaller than 10 MB.');
      return;
    }
    setPendingFile(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
  }

  return (
    <div data-testid="capture-router-view" className="mx-auto w-full max-w-4xl space-y-5 p-5">
      {/* Real Capture Composer (text, URL, file/PDF/image OCR, paste, voice memo) */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = e.dataTransfer.files[0];
          if (dropped) handleFilePicked(dropped);
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.files[0];
          if (pasted) {
            e.preventDefault();
            handleFilePicked(pasted);
          }
        }}
        className={cn(
          'rounded-lg border bg-card p-3.5 transition-colors',
          dragOver ? 'border-primary bg-primary/5' : 'border-border',
        )}
      >
        <div className="space-y-2.5">
          <Input
            aria-label="Capture title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Capture a thought, link, or task… (paste an image or drop a PDF/file here)"
            className="h-9 border-0 bg-transparent px-1 text-sm font-medium shadow-none focus-visible:ring-0"
          />
          <Textarea
            aria-label="Capture notes"
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Optional notes, URL, [[wikilink]], ~30m, or due date (2026-12-31)…"
            className="min-h-14 resize-none border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
          />

          {pendingFile && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium text-foreground">{pendingFile.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {Math.max(1, Math.round(pendingFile.size / 1024))} KB
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setPendingFile(null)}
              >
                Remove
              </Button>
            </div>
          )}

          {(previewEntities.wikilinks.length > 0 ||
            previewEntities.isoDates.length > 0 ||
            previewEntities.durationMinutes !== undefined) && (
            <div className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
              {previewEntities.wikilinks.map((w) => (
                <span key={w} className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                  [[{w}]]
                </span>
              ))}
              {previewEntities.isoDates.map((d) => (
                <span key={d} className="rounded bg-muted px-1.5 py-0.5 font-mono">
                  {d}
                </span>
              ))}
              {previewEntities.durationMinutes !== undefined && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                  ~{previewEntities.durationMinutes}m
                </span>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="px-1 text-xs text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'sm' }),
                  'h-7 cursor-pointer gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground',
                )}
              >
                <FileUp className="size-3.5" />
                Attach file / OCR
                <input
                  type="file"
                  className="sr-only"
                  onChange={(e) => {
                    handleFilePicked(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>

              <Button
                type="button"
                size="sm"
                variant={recording ? 'destructive' : 'ghost'}
                disabled={!canRecord || submitting}
                onClick={() => void toggleVoiceRecording()}
                className={cn(
                  'h-7 gap-1.5 px-2 text-xs',
                  !recording && 'text-muted-foreground hover:text-foreground',
                )}
              >
                {recording ? (
                  <>
                    <Square className="size-3" />
                    Stop recording
                  </>
                ) : (
                  <>
                    <Mic className="size-3.5" />
                    Voice memo
                  </>
                )}
              </Button>
            </div>

            <Button
              type="submit"
              size="sm"
              disabled={submitting || (!title.trim() && !body.trim() && !pendingFile)}
              className="h-7 px-3 text-xs"
            >
              {submitting ? 'Capturing…' : 'Capture'}
            </Button>
          </div>
        </div>
      </form>

      {/* Bulk action bar when rows selected */}
      {selectedItems.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-xs">
          <span className="font-medium text-foreground">{selectedItems.length} selected</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {onBatchRoute && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    void onBatchRoute(selectedItems, 'task');
                    setSelectedIds(new Set());
                  }}
                >
                  Move to Tasks
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    void onBatchRoute(selectedItems, 'note');
                    setSelectedIds(new Set());
                  }}
                >
                  Save as Notes
                </Button>
              </>
            )}
            {onBatchSnooze && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => {
                  void onBatchSnooze(selectedItems, 'after_focus');
                  setSelectedIds(new Set());
                }}
              >
                Snooze
              </Button>
            )}
            {onBatchArchive && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => {
                  void onBatchArchive(selectedItems);
                  setSelectedIds(new Set());
                }}
              >
                Archive
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Open Captures List */}
      {filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center">
          <Inbox className="mx-auto size-5 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">
            {searchQuery ? 'No matching captures' : 'No unprocessed captures'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {searchQuery
              ? 'Try a different search term.'
              : 'Capture text, links, files, PDFs, or voice memos above.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {filteredItems.map((item) => {
            const checked = selectedIds.has(item.itemId);
            const active = selectedItemId === item.itemId;
            const kind = item.extractedEntities.captureKind;
            const KindIcon =
              kind === 'voice'
                ? Mic
                : kind === 'clip'
                  ? Link2
                  : kind === 'file' || kind === 'receipt'
                    ? Paperclip
                    : FileText;

            return (
              <div
                key={item.itemId}
                data-testid={`capture-row-${item.itemId}`}
                onClick={() => onSelectItem(item.itemId)}
                className={cn(
                  'group flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm transition-colors',
                  active ? 'bg-primary/10' : 'hover:bg-muted/40',
                )}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    'flex items-center transition-opacity',
                    checked ? 'opacity-100' : 'opacity-40 group-hover:opacity-100',
                  )}
                >
                  <Checkbox
                    checked={checked}
                    aria-label={`Select ${item.title}`}
                    onCheckedChange={() =>
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.itemId)) next.delete(item.itemId);
                        else next.add(item.itemId);
                        return next;
                      })
                    }
                  />
                </div>

                <KindIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {item.title}
                    </span>
                    {item.extractedEntities.fileName && (
                      <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground sm:inline">
                        {item.extractedEntities.fileName}
                      </span>
                    )}
                  </div>
                  {item.summaryPreview && (
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                      {item.summaryPreview}
                    </p>
                  )}
                </div>

                {/* Inline hover actions */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="hidden shrink-0 items-center gap-1 group-hover:flex"
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Convert to Task"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void onRouteCapture(item, 'task')}
                  >
                    <CheckSquare className="size-3.5" />
                    Task
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Save as Note"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void onRouteCapture(item, 'note')}
                  >
                    <BookOpen className="size-3.5" />
                    Note
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title="Snooze"
                    aria-label={`Snooze ${item.title}`}
                    onClick={() => void onSnoozeItem(item, 'after_focus')}
                  >
                    <Clock className="size-3.5 text-muted-foreground" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title="Archive"
                    aria-label={`Archive ${item.title}`}
                    onClick={() => void onArchiveItem(item)}
                  >
                    <Archive className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>

                <span className="shrink-0 text-xs tabular-nums text-muted-foreground group-hover:hidden">
                  {formatRelativeTime(item.createdAt)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
