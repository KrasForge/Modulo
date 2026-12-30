import { useEffect, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckSquare,
  Clock,
  ExternalLink,
  FolderKanban,
  Hourglass,
  Paperclip,
  Save,
} from 'lucide-react';
import { Button, Input, Label, Popover, PopoverContent, PopoverTrigger, Textarea, cn } from '@/ui';
import { PRIORITIES, type ParaArea, type ParaProject, type Priority } from '../para';
import { formatRelativeTime, type BoundaryItem, type CaptureRouteTarget } from './inboxHubModel';
import type { RouteCaptureOptions, SnoozePreset } from './useInboxHubStore';

export interface CaptureRoutePanelProps {
  item: BoundaryItem;
  projects: ParaProject[];
  areas: ParaArea[];
  onRoute: (
    item: BoundaryItem,
    target: CaptureRouteTarget,
    options: RouteCaptureOptions,
  ) => Promise<string | void> | void;
  onUpdate: (itemId: string, patch: { title: string; summaryPreview: string }) => Promise<unknown> | void;
  onSnooze: (item: BoundaryItem, preset: SnoozePreset) => Promise<void> | void;
  onArchive: (item: BoundaryItem) => Promise<void> | void;
  onOpenNote?: (noteId: number) => void;
}

const DESTINATIONS: ReadonlyArray<{
  id: CaptureRouteTarget;
  label: string;
  submitLabel: string;
  icon: typeof CheckSquare;
}> = [
  { id: 'task', label: 'Task', submitLabel: 'Create Task', icon: CheckSquare },
  { id: 'note', label: 'Note', submitLabel: 'Save as Note', icon: BookOpen },
  { id: 'mission', label: 'Project', submitLabel: 'Create Project', icon: FolderKanban },
  { id: 'waiting', label: 'Waiting', submitLabel: 'Track Waiting', icon: Hourglass },
];

const SNOOZE_PRESETS: ReadonlyArray<{ id: SnoozePreset; label: string }> = [
  { id: 'after_focus', label: 'After Focus (+90m)' },
  { id: 'tomorrow_0900', label: 'Tomorrow 09:00' },
  { id: 'next_monday', label: 'Next Monday 09:00' },
];

const selectClass =
  'h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function CaptureRoutePanel({
  item,
  projects,
  areas,
  onRoute,
  onUpdate,
  onSnooze,
  onArchive,
  onOpenNote,
}: CaptureRoutePanelProps) {
  const [target, setTarget] = useState<CaptureRouteTarget>('task');
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.summaryPreview);
  const [projectId, setProjectId] = useState('');
  const [areaId, setAreaId] = useState('');
  const [priority, setPriority] = useState<Priority>('P2');
  const [dueDate, setDueDate] = useState(item.extractedEntities.isoDates[0] ?? '');
  const [estimatedMinutes, setEstimatedMinutes] = useState(
    item.extractedEntities.durationMinutes ? String(item.extractedEntities.durationMinutes) : '',
  );
  const [tagsRaw, setTagsRaw] = useState(item.extractedEntities.wikilinks.join(', '));
  const [counterparty, setCounterparty] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setTitle(item.title);
    setBody(item.summaryPreview);
    setProjectId('');
    setAreaId('');
    setPriority('P2');
    setDueDate(item.extractedEntities.isoDates[0] ?? '');
    setEstimatedMinutes(
      item.extractedEntities.durationMinutes ? String(item.extractedEntities.durationMinutes) : '',
    );
    setTagsRaw(item.extractedEntities.wikilinks.join(', '));
    setCounterparty('');
    setSavedNotice(false);
  }, [item.itemId]);

  const activeProjects = projects.filter((p) => !p.archivedAt && p.status !== 'Done');
  const activeAreas = areas.filter((a) => !a.archivedAt);
  const isDirty = title.trim() !== item.title || body.trim() !== item.summaryPreview;
  const linkedNoteId = item.extractedEntities.noteId;
  const fileName = item.extractedEntities.fileName;
  const currentDest = DESTINATIONS.find((d) => d.id === target) ?? DESTINATIONS[0];

  async function handleSaveEdits() {
    if (!title.trim() || !isDirty || busy) return;
    setBusy(true);
    try {
      await onUpdate(item.itemId, { title: title.trim(), summaryPreview: body.trim() });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setBusy(false);
    }
  }

  async function handleRouteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const parsedMinutes = estimatedMinutes.trim() ? Number(estimatedMinutes) : undefined;
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onRoute(item, target, {
        title: title.trim(),
        body: body.trim(),
        projectId: projectId || undefined,
        areaId: areaId || undefined,
        priority,
        dueDate: dueDate || undefined,
        estimatedMinutes:
          parsedMinutes !== undefined && Number.isFinite(parsedMinutes) && parsedMinutes > 0
            ? Math.round(parsedMinutes)
            : undefined,
        tags,
        counterparty: counterparty.trim() || undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="capture-route-panel" className="space-y-5 text-sm">
      {/* Metadata row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>Captured {formatRelativeTime(item.createdAt)}</span>
          {fileName && (
            <span className="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 text-[11px] text-foreground">
              <Paperclip className="size-3 text-muted-foreground" />
              {fileName}
            </span>
          )}
        </div>
        {linkedNoteId !== undefined && onOpenNote && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onOpenNote(linkedNoteId)}
            className="h-7 gap-1 px-2 text-xs"
          >
            <ExternalLink className="size-3.5" />
            Open note
          </Button>
        )}
      </div>

      {/* Editable content */}
      <div className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="capture-edit-title" className="text-xs text-muted-foreground">
            Title
          </Label>
          <Input
            id="capture-edit-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-9 text-sm font-medium"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="capture-edit-body" className="text-xs text-muted-foreground">
            Notes
          </Label>
          <Textarea
            id="capture-edit-body"
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Add context, links, or extracted details…"
            className="text-xs leading-relaxed"
          />
        </div>

        {isDirty && (
          <div className="flex items-center justify-end gap-2">
            {savedNotice && <span className="text-xs text-success">Saved</span>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !title.trim()}
              onClick={() => void handleSaveEdits()}
              className="h-7 gap-1.5 text-xs"
            >
              <Save className="size-3" />
              Save changes
            </Button>
          </div>
        )}
      </div>

      {/* Route to destination */}
      <form onSubmit={(e) => void handleRouteSubmit(e)} className="space-y-4 border-t border-border pt-4">
        <div className="space-y-2">
          <span className="text-xs font-medium text-foreground">Move to</span>
          <div role="tablist" aria-label="Route destination" className="grid grid-cols-4 border-b border-border">
            {DESTINATIONS.map((dest) => {
              const Icon = dest.icon;
              const active = target === dest.id;
              return (
                <button
                  key={dest.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`route-tab-${dest.id}`}
                  onClick={() => setTarget(dest.id)}
                  className={cn(
                    'flex items-center justify-center gap-1.5 border-b-2 py-2 text-xs font-medium transition-colors',
                    active
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  <span>{dest.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {(target === 'task' || target === 'note') && (
            <div className="space-y-1">
              <Label htmlFor="route-project" className="text-xs text-muted-foreground">
                Project
              </Label>
              <select
                id="route-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className={selectClass}
              >
                <option value="">None</option>
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {target !== 'waiting' && (
            <div className="space-y-1">
              <Label htmlFor="route-area" className="text-xs text-muted-foreground">
                Area
              </Label>
              <select
                id="route-area"
                value={areaId}
                onChange={(e) => setAreaId(e.target.value)}
                className={selectClass}
              >
                <option value="">None</option>
                {activeAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(target === 'task' || target === 'mission') && (
            <div className="space-y-1">
              <Label htmlFor="route-priority" className="text-xs text-muted-foreground">
                Priority
              </Label>
              <select
                id="route-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className={selectClass}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(target === 'task' || target === 'mission' || target === 'waiting') && (
            <div className="space-y-1">
              <Label htmlFor="route-due" className="text-xs text-muted-foreground">
                {target === 'waiting' ? 'Follow-up date' : 'Due date'}
              </Label>
              <Input
                id="route-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          )}

          {target === 'task' && (
            <div className="space-y-1">
              <Label htmlFor="route-minutes" className="text-xs text-muted-foreground">
                Estimate (min)
              </Label>
              <Input
                id="route-minutes"
                type="number"
                min={5}
                max={480}
                step={5}
                placeholder="30"
                value={estimatedMinutes}
                onChange={(e) => setEstimatedMinutes(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          )}

          {target === 'waiting' && (
            <div className="col-span-2 space-y-1">
              <Label htmlFor="route-counterparty" className="text-xs text-muted-foreground">
                Waiting on
              </Label>
              <Input
                id="route-counterparty"
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder="Person, team, or vendor…"
                className="h-8 text-xs"
              />
            </div>
          )}

          {(target === 'task' || target === 'note') && (
            <div className="col-span-2 space-y-1">
              <Label htmlFor="route-tags" className="text-xs text-muted-foreground">
                Tags
              </Label>
              <Input
                id="route-tags"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="Comma-separated tags"
                className="h-8 text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            size="sm"
            data-testid="capture-route-submit-btn"
            disabled={busy || !title.trim()}
            className="h-8 gap-1.5 text-xs"
          >
            <currentDest.icon className="size-3.5" />
            {currentDest.submitLabel}
          </Button>

          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" size="sm" variant="outline" disabled={busy} className="h-8 gap-1.5 text-xs">
                <Clock className="size-3.5" />
                Snooze
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-48 p-1">
              {SNOOZE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void onSnooze(item, preset.id)}
                  className="flex w-full items-center rounded px-2.5 py-1.5 text-left text-xs text-foreground hover:bg-muted"
                >
                  {preset.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void onArchive(item)}
            className="ml-auto h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <Archive className="size-3.5" />
            Archive
          </Button>
        </div>
      </form>
    </div>
  );
}
