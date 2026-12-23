import { searchEntities, searchExcerpt } from './searchIndex';
import { useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Input,
  Label,
  Textarea,
} from '@/ui';
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '@/ui/command';
import type { WorkspaceData } from './useCoreWorkspace';
import type { LifeOsEntity } from './lifeOs';
import { entityPath } from './entityNavigation';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { useParaStore } from './useParaStore';
import { newParaId } from './para';
import { addressPath, matchingCommands, matchingSlash, readCommand, type SlashCommand, type ViewCommand } from './shell/omnibar';

interface QuickCaptureDraft { title: string; content: string; }
const QUICK_CAPTURE_LEGACY_KEY = 'modulo-quick-capture-v1';
const emptyQuickCapture = (): QuickCaptureDraft => ({ title: '', content: '' });
function parseQuickCapture(value: unknown): QuickCaptureDraft {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return emptyQuickCapture();
  const raw = value as Record<string, unknown>;
  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    content: typeof raw.content === 'string' ? raw.content : '',
  };
}


export function WorkspaceCommandPalette({
  open,
  onOpenChange,
  data,
  views,
  entities,
  commands = [],
  slash = [],
  navigate,
  notify = () => undefined,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: WorkspaceData;
  views: Array<{ id: string; label: string }>;
  entities: LifeOsEntity[];
  /** Commands of the installed views. */
  commands?: ViewCommand[];
  /** Commands of the shell and of missions, such as `/park`. */
  slash?: SlashCommand[];
  navigate: (path: string) => void;
  notify?: (title: string, description?: string) => void;
}) {
  const [, updatePara, paraReady = true] = useParaStore();
  const [capture, setCapture] = useState(false);
  const [captureDraft, setCaptureDraft] = useServerWorkspaceStore(
    'quick-capture',
    'draft',
    'modulo.workspace.quick-capture',
    emptyQuickCapture(),
    parseQuickCapture,
    QUICK_CAPTURE_LEGACY_KEY,
    'Quick capture draft',
  );
  const title = captureDraft.title;
  const content = captureDraft.content;
  const [query, setQuery] = useState('');
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const updateCapture = (next: QuickCaptureDraft) => {
    if (!setCaptureDraft(next))
      setError('Draft synchronization is unavailable. Keep this page open until the note is created.');
  };
  const go = (path: string) => {
    onOpenChange(false);
    setQuery('');
    navigate(path);
  };
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current || !title.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const note = await data.createNote(title.trim(), content);
      if (!note) {
        setError('Could not create the note. Your text is still here; retry.');
        return;
      }
      setCaptureDraft(emptyQuickCapture());
      setCapture(false);
      go(`notes?note=${note.id}`);
    } catch {
      setError('Could not create the note. Retry.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const typed = readCommand(query, commands);
  const address = addressPath(query);
  const slashed = matchingSlash(query, slash);
  const run = (command: ViewCommand, rest: string) => {
    if (command.does === 'open') return go(command.view);
    // Without text there is nothing to look for or to keep yet: leave the verb for it.
    if (!rest || command.does === 'find') return setQuery(`${command.verb} ${rest}`);
    const kept = paraReady && updatePara((current) => ({ ...current, inbox: [
      { id: newParaId('capture'), title: `${command.as}: ${rest}`, kind: command.as === 'Task' ? 'Task' : 'Thought', capturedAt: new Date().toISOString() }, ...current.inbox] }));
    if (!kept) return setError('The inbox is not available yet. Your text is still here; retry.');
    onOpenChange(false);
    setQuery('');
    setError('');
    notify(`${command.as} is in the inbox`, rest);
  };
  const finding = typed?.command.does === 'find' ? typed : null;
  const results = finding
    ? searchEntities(entities.filter((entity) => entity.route === finding.command.view || finding.command.kinds?.includes(entity.kind)), finding.rest)
    : searchEntities(entities, query);
  const offered = typed && !finding ? [typed.command] : finding ? [] : matchingCommands(query, commands);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <DialogContent className="gap-3 p-4 phone:max-h-[min(88dvh,var(--app-viewport-height))]">
        <DialogTitle>
          {capture ? 'Quick capture' : 'Search and commands'}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Find a note or record, switch views, or capture a new note.
        </DialogDescription>
        {!capture && error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {capture ? (
          <form
            className="space-y-3"
            onSubmit={(event) => void create(event)}
            onKeyDown={(event) => {
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.requestSubmit();
              }
            }}
          >
            <Label htmlFor="capture-title">Title</Label>
            <Input
              id="capture-title"
              required
              autoFocus
              value={title}
              onChange={(event) =>
                updateCapture({ title: event.target.value, content })
              }
              disabled={busy}
            />
            <Label htmlFor="capture-content">Note</Label>
            <Textarea
              id="capture-content"
              rows={6}
              value={content}
              onChange={(event) =>
                updateCapture({ title, content: event.target.value })
              }
              disabled={busy}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setCapture(false)}
              >
                Back
              </Button>
              <Button type="submit" disabled={busy || !title.trim()}>
                {busy ? 'Saving…' : 'Create note'}
              </Button>
            </div>
          </form>
        ) : (
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Search, or type a command such as “add task”…"
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              <CommandEmpty>No matches.</CommandEmpty>
              {address && <CommandGroup heading="Address"><CommandItem value="address" onSelect={() => go(address)}>Open {query.trim()}</CommandItem></CommandGroup>}
              {slashed.length > 0 && <CommandGroup heading="Commands">
                {slashed.map(({ command, rest }) => <CommandItem key={command.verb} value={`slash:${command.verb}`} onSelect={() => { onOpenChange(false); setQuery(''); command.run(rest); }}>
                  <span className="min-w-0 flex-1 truncate font-mono">{command.verb}{rest ? ` ${rest}` : ''}</span>
                  <span className="text-xs text-muted-foreground">{command.hint}</span>
                </CommandItem>)}
              </CommandGroup>}
              {offered.length > 0 && <CommandGroup heading="Commands">
                {offered.map((command) => <CommandItem key={`${command.view}:${command.verb}`} value={`command:${command.view}:${command.verb}`} onSelect={() => run(command, typed?.rest ?? '')}>
                  <span className="min-w-0 flex-1 truncate">{command.verb}{typed?.rest ? ` “${typed.rest}”` : ' …'}</span>
                  <span className="text-xs text-muted-foreground">{command.shortcut ? `${command.shortcut} · ` : ''}{command.viewLabel}</span>
                </CommandItem>)}
              </CommandGroup>}
              <CommandGroup heading="Actions">
                <CommandItem value="capture" onSelect={() => setCapture(true)}>
                  Quick capture a note
                </CommandItem>
                <CommandItem value="recovery" onSelect={() => go('recovery')}>
                  Open Trash and recovery
                </CommandItem>
              </CommandGroup>
              <CommandGroup heading="Views">
                {views
                  .filter((view) =>
                    view.label.toLowerCase().includes(query.toLowerCase()),
                  )
                  .map((view) => (
                    <CommandItem
                      key={view.id}
                      value={`view:${view.id}`}
                      onSelect={() => go(view.id)}
                    >
                      {view.label}
                    </CommandItem>
                  ))}
              </CommandGroup>
              <CommandGroup heading="Notes and records">
                {results.map((entity) => (
                  <CommandItem
                    key={entity.uid}
                    value={entity.uid}
                    onSelect={() => go(entityPath(entity))}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {entity.title}
                      {query.trim() && <span className="block truncate text-xs text-muted-foreground">{searchExcerpt(entity, query)}</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {entity.source}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        )}
      </DialogContent>
    </Dialog>
  );
}
