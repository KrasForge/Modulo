import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, AlertDescription, Badge, Button, cn, EmptyState, Input, Label, Spinner } from '@/ui';
import { Box, FolderOpen, Plus } from 'lucide-react';
import type { ContextActions } from '../contexts/useFocusContexts';
import type { FocusContext } from '../contexts/focusContexts';
import type { Lens } from '../plugins/modes';
import type { CoreNote } from '@modulo/core';
import { kitsApi, type FolderNote, type Kit } from './kitsApi';

const MorpheAssemblyPreview = lazy(() => import('../../chora/SimulationsView').then((m) => ({ default: m.MorpheAssemblyPreview })));

interface Shell {
  contexts: ContextActions;
  notes: CoreNote[];
  createNote: (title: string, content: string) => Promise<CoreNote | null>;
  navigate: (path: string) => void;
  openNote: (id: number) => void;
  isInstalled: (plugin: string) => boolean;
  install: (plugin: string) => Promise<void>;
}

/** The folders of one workspace with their notes. */
function Folders({ workspace, shell }: { workspace: NonNullable<FocusContext['workspace']>; shell: Shell }) {
  const { id, kit } = workspace;
  const [filed, setFiled] = useState<FolderNote[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => kitsApi.notes(id).then(setFiled, (reason: Error) => setError(reason.message)), [id]);
  useEffect(() => { void load(); }, [load]);
  const add = async (folder: string) => {
    setError('');
    const note = await shell.createNote(`${folder}: new note`, '');
    if (!note) return setError('The note was not created.');
    try {
      await kitsApi.file({ id: note.id, version: note.version ?? 0 }, id, folder);
      shell.openNote(note.id);
    } catch (reason) {
      setError(`The note is there, but not in the folder. ${(reason as Error).message}`);
    }
  };
  return (
    <div className="space-y-2">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {kit.folders.map((folder) => {
          const inside = (filed ?? []).filter((one) => one.values.folder === folder);
          return (
            <li key={folder} className="rounded-md border border-border bg-surface/30 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">{folder}</span>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label={`New note in ${folder}`} onClick={() => void add(folder)}>
                  + Note
                </Button>
              </div>
              {inside.length > 0 && (
                <div className="mt-1.5 space-y-0.5">
                  {inside.map((one) => (
                    <button
                      key={one.noteId}
                      type="button"
                      className="block w-full truncate rounded px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      onClick={() => shell.openNote(one.noteId)}
                    >
                      {shell.notes.find((note) => note.id === one.noteId)?.title ?? `Note ${one.noteId}`}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Workspaces that began with a kit, and the kits to begin another with. */
export function WorkspacesView({ lens, ...shell }: Shell & { lens: Lens }) {
  const { contexts, navigate } = shell;
  const [kits, setKits] = useState<Kit[]>([]);
  const [showKits, setShowKits] = useState(false);
  const [chosen, setChosen] = useState<Kit | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewSlot, setPreviewSlot] = useState<number | null>(null);

  useEffect(() => {
    let shown = true;
    kitsApi.list().then((found) => { if (shown) setKits(found); }, (reason: Error) => { if (shown) setError(reason.message); });
    return () => { shown = false; };
  }, []);

  const visible = (kit: Kit) => lens === 'standard' || kit.workspace_kind !== 'engineering';
  const own = contexts.state.contexts.filter((one) => one.workspace && visible(one.workspace.kit));
  const kitDrawerOpen = showKits || own.length === 0;

  const create = async (kit: Kit, title: string) => {
    setBusy(true);
    setError('');
    try {
      const made = await kitsApi.create(kit.name, title);
      contexts.begin(made.name, `/app/${made.kit.default_view}`, { workspace: { id: made.id, kit: made.kit } });
      setChosen(null);
      setShowKits(false);
      setName('');
      for (const plugin of made.kit.plugins) if (!shell.isInstalled(plugin)) await shell.install(plugin);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Workspaces</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Kit-backed workspaces appear directly in the left sidebar with their tools, missions, and folders.
            </p>
          </div>
          {own.length > 0 && (
            <Button
              size="sm"
              variant={showKits ? 'secondary' : 'outline'}
              className="h-9"
              aria-expanded={showKits}
              onClick={() => setShowKits((open) => !open)}
            >
              <Plus className="mr-1.5 size-4" aria-hidden="true" />
              New workspace
            </Button>
          )}
        </header>

        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

        {own.length === 0 ? (
          <EmptyState
            icon={<FolderOpen className="size-5" />}
            title="No workspaces yet"
            description="Choose a kit below. Once created, it lives in Your Workspaces in the left sidebar with its own folders, tools, and missions."
          />
        ) : (
          <ul className="space-y-3">
            {own.map((one) => {
              const { kit } = one.workspace!;
              return (
                <li key={one.slot} className={cn('space-y-3 rounded-xl border bg-card p-4 shadow-sm', one.slot === contexts.state.active ? 'border-primary/60' : 'border-border')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{one.name}</h2>
                    <Badge variant="outline">{kit.title}</Badge>
                    {one.parked && <Badge variant="outline">parked</Badge>}
                    <Button size="sm" className="h-9" onClick={() => contexts.resume(one.slot)}>{one.parked ? 'Resume' : 'Open'}</Button>
                    {!one.parked && (
                      <Button size="sm" variant="ghost" className="h-9" aria-label={`Park ${one.name}`} onClick={() => contexts.parkContext(one.slot)}>
                        Park
                      </Button>
                    )}
                  </div>
                  <Folders workspace={one.workspace!} shell={shell} />
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => navigate(kit.inbox_queue)}>
                      {kit.inbox_queue === 'gates' ? 'System gates' : 'Personal triage'}
                    </Button>
                    {lens === 'standard' && kit.missions.map((mission) => (
                      <Button key={mission} variant="outline" size="sm" className="h-8 text-xs" onClick={() => navigate(`missions?mission=${encodeURIComponent(mission)}`)}>
                        Mission: {mission}
                      </Button>
                    ))}
                    {kit.workspace_kind === 'engineering' && (
                      <Button variant="outline" size="sm" className="h-8 text-xs" aria-expanded={previewSlot === one.slot} onClick={() => setPreviewSlot(previewSlot === one.slot ? null : one.slot)}>
                        <Box className="mr-1.5 size-3.5" aria-hidden />3D Morphe Preview
                      </Button>
                    )}
                  </div>
                  {previewSlot === one.slot && (
                    <div className="rounded-md border border-border p-3">
                      <Suspense fallback={<div className="flex items-center gap-2 text-sm"><Spinner /> Loading 3D preview</div>}>
                        <MorpheAssemblyPreview />
                      </Suspense>
                    </div>
                  )}
                  {kit.areas.length > 0 && <p className="text-xs text-muted-foreground">Areas in Noesis: {kit.areas.join(', ')}</p>}
                </li>
              );
            })}
          </ul>
        )}

        {kitDrawerOpen && (
          <section aria-labelledby="kits-title" className="space-y-3">
            <h2 id="kits-title" className="text-sm font-semibold text-foreground">New workspace from a kit</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {kits.filter(visible).map((kit) => (
                <li key={kit.name} className={cn('rounded-xl border bg-card p-3.5 transition-colors', chosen?.name === kit.name ? 'border-primary' : 'border-border hover:border-border-strong')}>
                  <button type="button" className="w-full text-left" aria-expanded={chosen?.name === kit.name} onClick={() => setChosen(chosen?.name === kit.name ? null : kit)}>
                    <span className="block text-sm font-medium text-foreground">{kit.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{kit.description}</span>
                  </button>
                  {chosen?.name === kit.name && (
                    <form
                      className="mt-3 space-y-2.5 border-t border-border pt-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const title = name.trim();
                        if (title && !busy) contexts.withRoom(title, () => void create(kit, title));
                      }}
                    >
                      <Label htmlFor="workspace-name" className="text-xs">Name</Label>
                      <Input id="workspace-name" className="h-9" autoFocus maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
                      <p className="text-xxs text-muted-foreground">Folders: {kit.folders.join(', ')}. Installs: {kit.plugins.join(', ')}.</p>
                      <Button type="submit" size="sm" className="h-9" disabled={busy || !name.trim()}>Create workspace</Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
