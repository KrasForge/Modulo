import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Calendar,
  CheckSquare,
  Clock,
  FileText,
  GraduationCap,
  Hash,
  Inbox,
  Landmark,
  Link2,
  Lock,
  Mic,
  Plus,
  Receipt,
  Rocket,
  RotateCcw,
  Timer,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
  cn,
} from '@/ui';
import {
  enclaveMetaFor,
  extractLocalEntities,
  type BoundaryItem,
  type CaptureRouteTarget,
  type CustodyEnclave,
  type ExtractedEntities,
} from './inboxHubModel';
import type { CreateQuickCaptureInput, SnoozePreset } from './useInboxHubStore';

export interface CaptureRouterViewProps {
  activeEnclave: CustodyEnclave;
  items: BoundaryItem[];
  onCreateCapture: (input: CreateQuickCaptureInput) => Promise<BoundaryItem | void> | void;
  onRouteCapture: (item: BoundaryItem, target: CaptureRouteTarget) => Promise<string | void> | void;
  onSnoozeItem: (item: BoundaryItem, preset: SnoozePreset) => Promise<void> | void;
  onArchiveItem: (item: BoundaryItem) => Promise<void> | void;
  onBatchRoute?: (items: BoundaryItem[], target: CaptureRouteTarget) => Promise<void> | void;
  onBatchSnooze?: (items: BoundaryItem[], preset: SnoozePreset) => Promise<void> | void;
  onBatchArchive?: (items: BoundaryItem[]) => Promise<void> | void;
  lastUndoLabel?: string | null;
  onUndo?: () => Promise<boolean | void> | void;
  onDismissUndo?: () => void;
}

type ComposerKind = 'text' | 'voice' | 'receipt' | 'encrypted_drop';

const COMPOSER_MODES: ReadonlyArray<{
  kind: ComposerKind;
  label: string;
  placeholder: string;
  icon: typeof FileText;
}> = [
  {
    kind: 'text',
    label: 'Text',
    placeholder: 'Quick capture… supports [[wikilinks]], 2026-06-15, ~30m, €240, IBAN',
    icon: FileText,
  },
  {
    kind: 'voice',
    label: 'Voice Memo',
    placeholder: 'Voice memo transcript or summary…',
    icon: Mic,
  },
  {
    kind: 'receipt',
    label: 'Receipt OCR',
    placeholder: 'Vendor, amount (€125.00), date (2026-06-01), or IBAN…',
    icon: Receipt,
  },
  {
    kind: 'encrypted_drop',
    label: 'Encrypted Drop',
    placeholder: 'PGP/age intake drop title or reference…',
    icon: Lock,
  },
];

const SNOOZE_PRESETS: ReadonlyArray<{ id: SnoozePreset; label: string }> = [
  { id: 'after_focus', label: 'After Focus (+90m)' },
  { id: 'tomorrow_0900', label: 'Tomorrow 09:00' },
  { id: 'next_monday', label: 'Next Monday 09:00' },
];

const ROUTE_ACTIONS: ReadonlyArray<{
  target: CaptureRouteTarget;
  keyHint: string;
  label: string;
  icon: typeof CheckSquare;
}> = [
  { target: 'task', keyHint: 't', label: 'Task', icon: CheckSquare },
  { target: 'note', keyHint: 'n', label: 'Vault Note', icon: BookOpen },
  { target: 'mission', keyHint: 'm', label: 'Mission Blueprint', icon: Rocket },
  { target: 'voucher', keyHint: 'b', label: 'Bookkeeping Voucher', icon: Receipt },
  { target: 'fsrs', keyHint: 'f', label: 'FSRS Card', icon: GraduationCap },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function kindIconFor(kind?: ExtractedEntities['captureKind']) {
  if (kind === 'voice') return Mic;
  if (kind === 'receipt') return Receipt;
  if (kind === 'encrypted_drop') return Lock;
  return FileText;
}

function EntityPillRow({ entities }: { entities: ExtractedEntities }) {
  const hasAny =
    entities.wikilinks.length > 0 ||
    entities.isoDates.length > 0 ||
    entities.durationMinutes !== undefined ||
    entities.amounts.length > 0 ||
    entities.ibans.length > 0;
  if (!hasAny) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="extracted-entities-pills">
      {entities.wikilinks.map((link) => (
        <span
          key={`wl-${link}`}
          className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-xxs text-primary"
        >
          <Link2 className="size-2.5" aria-hidden="true" />
          [[{link}]]
        </span>
      ))}
      {entities.isoDates.map((date) => (
        <span
          key={`dt-${date}`}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-xxs text-foreground"
        >
          <Calendar className="size-2.5 text-muted-foreground" aria-hidden="true" />
          {date}
        </span>
      ))}
      {entities.durationMinutes !== undefined && (
        <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-xxs text-foreground">
          <Timer className="size-2.5 text-muted-foreground" aria-hidden="true" />
          ~{entities.durationMinutes}m
        </span>
      )}
      {entities.amounts.map((amount) => (
        <span
          key={`amt-${amount}`}
          className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-1.5 py-0.5 font-mono text-xxs text-success"
        >
          <Hash className="size-2.5" aria-hidden="true" />
          {amount}
        </span>
      ))}
      {entities.ibans.map((iban) => (
        <span
          key={`iban-${iban}`}
          className="inline-flex items-center gap-1 rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 font-mono text-xxs text-warning"
        >
          <Landmark className="size-2.5" aria-hidden="true" />
          {iban}
        </span>
      ))}
    </div>
  );
}

/**
 * Full-bleed split-pane Captures & Drops workbench (View 2).
 * - Inline zero-modal Quick Capture composer with live deterministic entity extraction pills
 * - Space multi-select batch bar (archive / snooze / route)
 * - One-key GTD router ([t] Task, [n] Note, [m] Mission, [b] Voucher, [f] FSRS, [h] Snooze, [e] Archive)
 */
export function CaptureRouterView({
  activeEnclave,
  items,
  onCreateCapture,
  onRouteCapture,
  onSnoozeItem,
  onArchiveItem,
  onBatchRoute,
  onBatchSnooze,
  onBatchArchive,
  lastUndoLabel,
  onUndo,
  onDismissUndo,
}: CaptureRouterViewProps) {
  const captures = useMemo(
    () => items.filter((item) => item.streamKind === 'raw_capture' && item.status === 'triage'),
    [items],
  );

  // Quick capture inline state
  const [composerKind, setComposerKind] = useState<ComposerKind>('text');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [audioDuration, setAudioDuration] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Selection & focus state
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [batchSnoozeOpen, setBatchSnoozeOpen] = useState(false);

  const liveEntities = useMemo(
    () => extractLocalEntities(`${draftTitle}\n${draftBody}`),
    [draftTitle, draftBody],
  );

  const focusedItem = useMemo(() => {
    if (captures.length === 0) return null;
    if (focusedId) {
      const exact = captures.find((c) => c.itemId === focusedId);
      if (exact) return exact;
    }
    return captures[0];
  }, [captures, focusedId]);

  const selectedItems = useMemo(
    () => captures.filter((c) => selectedIds.has(c.itemId)),
    [captures, selectedIds],
  );

  // Prune stale selected IDs whenever capture list changes
  useEffect(() => {
    const valid = new Set(captures.map((c) => c.itemId));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [captures]);

  const toggleSelect = useCallback((itemId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const handleSubmitCapture = async () => {
    const title = draftTitle.trim();
    if (!title || submitting) return;
    setSubmitting(true);
    try {
      const created = await onCreateCapture({
        title,
        body: draftBody.trim() || undefined,
        captureKind: composerKind,
        audioDurationLabel: composerKind === 'voice' ? audioDuration.trim() || undefined : undefined,
      });
      setDraftTitle('');
      setDraftBody('');
      setAudioDuration('');
      if (created && typeof created === 'object' && 'itemId' in created) {
        setFocusedId(created.itemId);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatchRoute = async (target: CaptureRouteTarget) => {
    if (selectedItems.length === 0) return;
    if (onBatchRoute) {
      await onBatchRoute(selectedItems, target);
    } else {
      for (const item of selectedItems) {
        await onRouteCapture(item, target);
      }
    }
    setSelectedIds(new Set());
  };

  const handleBatchSnooze = async (preset: SnoozePreset) => {
    if (selectedItems.length === 0) return;
    if (onBatchSnooze) {
      await onBatchSnooze(selectedItems, preset);
    } else {
      for (const item of selectedItems) {
        await onSnoozeItem(item, preset);
      }
    }
    setBatchSnoozeOpen(false);
    setSelectedIds(new Set());
  };

  const handleBatchArchive = async () => {
    if (selectedItems.length === 0) return;
    if (onBatchArchive) {
      await onBatchArchive(selectedItems);
    } else {
      for (const item of selectedItems) {
        await onArchiveItem(item);
      }
    }
    setSelectedIds(new Set());
  };

  // Keyboard shortcuts for one-key GTD capture routing & Space multi-select
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === 'z' && lastUndoLabel && onUndo) {
        event.preventDefault();
        void onUndo();
        return;
      }

      if (!focusedItem) return;

      if (key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        const idx = captures.findIndex((c) => c.itemId === focusedItem.itemId);
        const next = captures[Math.min(captures.length - 1, idx + 1)];
        if (next) setFocusedId(next.itemId);
        return;
      }
      if (key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        const idx = captures.findIndex((c) => c.itemId === focusedItem.itemId);
        const prev = captures[Math.max(0, idx - 1)];
        if (prev) setFocusedId(prev.itemId);
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        toggleSelect(focusedItem.itemId);
        return;
      }
      if (key === 't') {
        event.preventDefault();
        void onRouteCapture(focusedItem, 'task');
      } else if (key === 'n') {
        event.preventDefault();
        void onRouteCapture(focusedItem, 'note');
      } else if (key === 'm') {
        event.preventDefault();
        void onRouteCapture(focusedItem, 'mission');
      } else if (key === 'b') {
        event.preventDefault();
        void onRouteCapture(focusedItem, 'voucher');
      } else if (key === 'f') {
        event.preventDefault();
        void onRouteCapture(focusedItem, 'fsrs');
      } else if (key === 'h') {
        event.preventDefault();
        setSnoozeOpen((prev) => !prev);
      } else if (key === 'e') {
        event.preventDefault();
        void onArchiveItem(focusedItem);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    captures,
    focusedItem,
    lastUndoLabel,
    onArchiveItem,
    onRouteCapture,
    onUndo,
    toggleSelect,
  ]);

  const activeMode = COMPOSER_MODES.find((m) => m.kind === composerKind) ?? COMPOSER_MODES[0];
  const enclaveMeta = enclaveMetaFor(activeEnclave);

  return (
    <div
      data-testid="capture-router-view"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* 10-second Undo banner */}
      {lastUndoLabel && onUndo && (
        <div
          data-testid="capture-undo-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/10 px-4 py-1.5 text-xs text-foreground"
        >
          <span className="truncate">{lastUndoLabel}</span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void onUndo()}
              className="h-6 gap-1 px-2 text-xs"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>Undo</span>
              <kbd className="font-mono text-[10px] text-muted-foreground">z</kbd>
            </Button>
            {onDismissUndo && (
              <button
                type="button"
                aria-label="Dismiss undo"
                onClick={onDismissUndo}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-bleed split pane */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left pane: Inline Quick Capture Composer + Batch Bar + Capture Stream */}
        <section className="flex min-h-0 w-full flex-col border-b border-border lg:w-[440px] lg:shrink-0 lg:border-b-0 lg:border-r">
          {/* Inline Quick Capture Composer (zero modals) */}
          <div className="shrink-0 border-b border-border bg-surface/40 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                {COMPOSER_MODES.map((mode) => {
                  const Icon = mode.icon;
                  const active = composerKind === mode.kind;
                  return (
                    <button
                      key={mode.kind}
                      type="button"
                      data-testid={`capture-mode-${mode.kind}`}
                      onClick={() => setComposerKind(mode.kind)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors',
                        active
                          ? 'bg-primary/15 font-medium text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon className="size-3" aria-hidden="true" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-[10px] text-muted-foreground">
                {enclaveMeta.defaultTlp}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <Input
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSubmitCapture();
                  }
                }}
                placeholder={activeMode.placeholder}
                data-testid="quick-capture-title-input"
                className="h-8 bg-background text-xs"
              />
              <Textarea
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSubmitCapture();
                  }
                }}
                placeholder="Optional details, receipt OCR text, transcript, or encrypted reference…"
                rows={2}
                data-testid="quick-capture-body-input"
                className="min-h-[54px] resize-none bg-background text-xs"
              />
              {composerKind === 'voice' && (
                <Input
                  value={audioDuration}
                  onChange={(e) => setAudioDuration(e.target.value)}
                  placeholder="Audio duration (e.g. 02:14)"
                  className="h-7 bg-background font-mono text-xs"
                />
              )}

              <EntityPillRow entities={liveEntities} />

              <div className="flex items-center justify-between gap-2">
                <span className="text-xxs text-muted-foreground">
                  Ctrl/Cmd+Enter to drop into {enclaveMeta.shortLabel}
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={!draftTitle.trim() || submitting}
                  onClick={() => void handleSubmitCapture()}
                  data-testid="quick-capture-submit-btn"
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Capture</span>
                </Button>
              </div>
            </div>
          </div>

          {/* Multi-select batch action bar */}
          {selectedItems.length > 0 && (
            <div
              data-testid="capture-batch-bar"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-primary/5 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="font-medium text-foreground">
                  {selectedItems.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xxs text-muted-foreground hover:text-foreground hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleBatchRoute('task')}
                  className="h-6 px-2 text-xxs"
                >
                  → Task
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleBatchRoute('note')}
                  className="h-6 px-2 text-xxs"
                >
                  → Note
                </Button>
                <Popover open={batchSnoozeOpen} onOpenChange={setBatchSnoozeOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" size="sm" variant="outline" className="h-6 gap-1 px-2 text-xxs">
                      <Clock className="size-3" aria-hidden="true" />
                      <span>Snooze</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-48 p-1">
                    {SNOOZE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => void handleBatchSnooze(preset.id)}
                        className="flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-foreground hover:bg-muted"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </PopoverContent>
                </Popover>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleBatchArchive()}
                  className="h-6 gap-1 px-2 text-xxs text-muted-foreground hover:text-foreground"
                >
                  <Archive className="size-3" aria-hidden="true" />
                  <span>Archive</span>
                </Button>
              </div>
            </div>
          )}

          {/* Capture queue list */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
            {captures.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                <Inbox className="size-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="text-xs font-medium text-foreground">No unprocessed captures</p>
                <p className="text-xxs text-muted-foreground">
                  Drop a text note, voice memo, receipt OCR, or encrypted drop above.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1" data-testid="capture-items-list">
                {captures.map((item) => {
                  const focused = focusedItem?.itemId === item.itemId;
                  const checked = selectedIds.has(item.itemId);
                  const KindIcon = kindIconFor(item.extractedEntities.captureKind);
                  return (
                    <div
                      key={item.itemId}
                      data-testid={`capture-row-${item.itemId}`}
                      onClick={() => setFocusedId(item.itemId)}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 transition-colors',
                        focused
                          ? 'border-primary/40 bg-primary/10'
                          : 'border-transparent bg-transparent hover:bg-muted/60',
                      )}
                    >
                      <div
                        className="pt-0.5"
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleSelect(item.itemId)}
                          aria-label={`Select ${item.title}`}
                        />
                      </div>
                      <KindIcon
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.title}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {item.tlp}
                          </span>
                        </div>
                        {item.summaryPreview && (
                          <p className="mt-0.5 line-clamp-1 text-xxs text-muted-foreground">
                            {item.summaryPreview}
                          </p>
                        )}
                        <div className="mt-1">
                          <EntityPillRow entities={item.extractedEntities} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right pane: Focused Capture Inspector & One-Key GTD Router */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-5">
          {!focusedItem ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-medium text-foreground">Capture queue clear</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Every capture in {enclaveMeta.label} has been routed, snoozed, or archived.
              </p>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
              {/* Header metadata */}
              <div className="flex flex-col gap-2 border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-xxs">
                    {focusedItem.tlp}
                  </Badge>
                  <Badge variant="secondary" className="text-xxs">
                    {enclaveMeta.label}
                  </Badge>
                  <span className="font-mono text-xxs text-muted-foreground">
                    {focusedItem.sourcePluginId}
                  </span>
                  {focusedItem.extractedEntities.audioDurationLabel && (
                    <Badge variant="outline" className="gap-1 font-mono text-xxs">
                      <Mic className="size-2.5" aria-hidden="true" />
                      {focusedItem.extractedEntities.audioDurationLabel}
                    </Badge>
                  )}
                </div>
                <h2 className="text-base font-semibold text-foreground">{focusedItem.title}</h2>
                <span className="text-xxs text-muted-foreground">
                  Captured {new Date(focusedItem.createdAt).toLocaleString()}
                </span>
              </div>

              {/* Body preview */}
              <div className="rounded-lg border border-border bg-card p-4">
                {focusedItem.summaryPreview ? (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                    {focusedItem.summaryPreview}
                  </p>
                ) : (
                  <p className="text-xs italic text-muted-foreground">
                    No additional body content recorded for this capture.
                  </p>
                )}
                <div className="mt-3">
                  <EntityPillRow entities={focusedItem.extractedEntities} />
                </div>
              </div>

              {/* One-Key GTD Routing Action Bar */}
              <div
                data-testid="one-key-gtd-router-bar"
                className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface/40 p-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                    One-Key GTD Router
                  </span>
                  <span className="text-xxs text-muted-foreground">
                    j/k navigate · Space select · keys route
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {ROUTE_ACTIONS.map((action) => {
                    const Icon = action.icon;
                    return (
                      <Button
                        key={action.target}
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`route-capture-${action.target}`}
                        onClick={() => void onRouteCapture(focusedItem, action.target)}
                        className="h-8 gap-1.5 bg-background px-2.5 text-xs"
                      >
                        <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px] leading-none text-foreground">
                          {action.keyHint}
                        </kbd>
                        <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        <span>{action.label}</span>
                      </Button>
                    );
                  })}

                  <Popover open={snoozeOpen} onOpenChange={setSnoozeOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="route-capture-snooze"
                        className="h-8 gap-1.5 bg-background px-2.5 text-xs"
                      >
                        <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px] leading-none text-foreground">
                          h
                        </kbd>
                        <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        <span>Snooze</span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-52 p-1">
                      {SNOOZE_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`snooze-preset-${preset.id}`}
                          onClick={() => {
                            setSnoozeOpen(false);
                            void onSnoozeItem(focusedItem, preset.id);
                          }}
                          className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-foreground hover:bg-muted"
                        >
                          <span>{preset.label}</span>
                        </button>
                      ))}
                    </PopoverContent>
                  </Popover>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="route-capture-archive"
                    onClick={() => void onArchiveItem(focusedItem)}
                    className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px] leading-none text-foreground">
                      e
                    </kbd>
                    <Archive className="size-3.5" aria-hidden="true" />
                    <span>Archive</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
