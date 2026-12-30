import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckSquare,
  ExternalLink,
  FolderKanban,
} from 'lucide-react';
import { Button, Input, Label, Textarea, cn } from '@/ui';
import {
  PRIORITIES,
  type ParaArea,
  type ParaProject,
  type Priority,
} from '../para';

export type RouteDestination = 'task' | 'note' | 'project';

export interface RouteCapturePayload {
  destination: RouteDestination;
  title: string;
  detail: string;
  projectId?: string;
  areaId?: string;
  priority: Priority;
  dueDate?: string;
  tags: string[];
}

export interface CaptureInlinePanelProps {
  title: string;
  detail: string;
  noteId?: number;
  projects: ParaProject[];
  areas: ParaArea[];
  onSaveEdit?: (title: string, detail: string) => void;
  onRoute: (payload: RouteCapturePayload) => Promise<void> | void;
  onDone: () => void;
  onOpenNote?: (noteId: number) => void;
}

const DESTINATIONS: ReadonlyArray<{
  id: RouteDestination;
  label: string;
  action: string;
  icon: typeof CheckSquare;
}> = [
  { id: 'task', label: 'Task', action: 'Create Task', icon: CheckSquare },
  { id: 'note', label: 'Note', action: 'Save as Note', icon: BookOpen },
  { id: 'project', label: 'Project', action: 'Create Project', icon: FolderKanban },
];

const selectClass =
  'h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function extractInitialTags(text: string): string {
  const links = [...new Set([...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].trim()))];
  return links.join(', ');
}

function extractInitialDate(text: string): string {
  return text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] ?? '';
}

/**
 * Expands directly inside a capture row so the user can edit, attach to a
 * Project / Area / Priority / Due Date / Tags, and move it into PARA or Notes.
 */
export function CaptureInlinePanel({
  title: initialTitle,
  detail: initialDetail,
  noteId,
  projects,
  areas,
  onSaveEdit,
  onRoute,
  onDone,
  onOpenNote,
}: CaptureInlinePanelProps) {
  const [title, setTitle] = useState(initialTitle);
  const [detail, setDetail] = useState(initialDetail);
  const [destination, setDestination] = useState<RouteDestination>('task');
  const [projectId, setProjectId] = useState('');
  const [areaId, setAreaId] = useState('');
  const [priority, setPriority] = useState<Priority>('P2');
  const [dueDate, setDueDate] = useState(() => extractInitialDate(`${initialTitle} ${initialDetail}`));
  const [tagsRaw, setTagsRaw] = useState(() => extractInitialTags(`${initialTitle} ${initialDetail}`));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTitle(initialTitle);
    setDetail(initialDetail);
  }, [initialTitle, initialDetail]);

  const activeProjects = projects.filter((p) => !p.archivedAt && p.status !== 'Done');
  const activeAreas = areas.filter((a) => !a.archivedAt);
  const isDirty = title.trim() !== initialTitle || detail.trim() !== initialDetail;
  const currentDest = DESTINATIONS.find((d) => d.id === destination) ?? DESTINATIONS[0];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onRoute({
        destination,
        title: title.trim(),
        detail: detail.trim(),
        projectId: projectId || undefined,
        areaId: areaId || undefined,
        priority,
        dueDate: dueDate || undefined,
        tags,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      data-testid="capture-inline-panel"
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 border-t border-border bg-surface/40 px-4 py-4"
    >
      {/* Editable title & notes */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Input
            aria-label="Edit capture title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-8 flex-1 bg-background text-sm font-medium"
          />
          {noteId !== undefined && onOpenNote && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenNote(noteId)}
              className="h-8 shrink-0 gap-1.5 text-xs"
            >
              <ExternalLink className="size-3.5" />
              Open note
            </Button>
          )}
        </div>
        <Textarea
          aria-label="Edit capture notes"
          rows={3}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="Notes, context, or URL…"
          className="bg-background text-xs leading-relaxed"
        />
        {isDirty && onSaveEdit && (
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!title.trim()}
              onClick={() => onSaveEdit(title.trim(), detail.trim())}
              className="h-7 text-xs text-muted-foreground hover:text-foreground"
            >
              Save changes
            </Button>
          </div>
        )}
      </div>

      {/* Destination tabs */}
      <div className="space-y-3">
        <div role="tablist" aria-label="Move capture to" className="flex items-center gap-4 border-b border-border">
          {DESTINATIONS.map((dest) => {
            const Icon = dest.icon;
            const active = destination === dest.id;
            return (
              <button
                key={dest.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`inline-route-tab-${dest.id}`}
                onClick={() => setDestination(dest.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 border-b-2 pb-2 text-xs font-medium transition-colors',
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {dest.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          {(destination === 'task' || destination === 'note') && (
            <div className="space-y-1">
              <Label htmlFor="inline-project" className="text-xs text-muted-foreground">
                Project
              </Label>
              <select
                id="inline-project"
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

          <div className="space-y-1">
            <Label htmlFor="inline-area" className="text-xs text-muted-foreground">
              Area
            </Label>
            <select
              id="inline-area"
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

          {(destination === 'task' || destination === 'project') && (
            <>
              <div className="space-y-1">
                <Label htmlFor="inline-priority" className="text-xs text-muted-foreground">
                  Priority
                </Label>
                <select
                  id="inline-priority"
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

              <div className="space-y-1">
                <Label htmlFor="inline-due" className="text-xs text-muted-foreground">
                  Due date
                </Label>
                <Input
                  id="inline-due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="h-8 bg-background text-xs"
                />
              </div>
            </>
          )}

          {(destination === 'task' || destination === 'note') && (
            <div className={cn('space-y-1', destination === 'note' ? 'sm:col-span-2' : 'sm:col-span-4')}>
              <Label htmlFor="inline-tags" className="text-xs text-muted-foreground">
                Tags
              </Label>
              <Input
                id="inline-tags"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="Comma-separated tags"
                className="h-8 bg-background text-xs"
              />
            </div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button
          type="submit"
          size="sm"
          data-testid="inline-route-submit-btn"
          disabled={busy || !title.trim()}
          className="h-8 gap-1.5 text-xs"
        >
          <currentDest.icon className="size-3.5" />
          {currentDest.action}
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onDone}
          className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <Check className="size-3.5" />
          Mark done
        </Button>
      </div>
    </form>
  );
}
