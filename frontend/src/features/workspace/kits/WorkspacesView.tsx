import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, AlertDescription, Badge, Button, cn, Input, Label, Spinner } from '@/ui';
import {
  ArrowRight, Bookmark, Box, Briefcase, Building2, Cpu, FolderKanban, FolderOpen,
  Palette, Plus, Radar, Rocket, ShieldCheck, UserRound, Workflow, type LucideIcon,
} from 'lucide-react';
import type { ContextActions } from '../contexts/useFocusContexts';
import type { FocusContext } from '../contexts/focusContexts';
import { SUB_TABS, subTabOf, type Lens } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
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
  workTabs?: ViewContribution[];
}

const WORKBENCH_META: Record<string, { icon: LucideIcon; description: string }> = {
  audit: {
    icon: ShieldCheck,
    description: 'Engagement scope, threat models, findings, exploit tests, and audit reports.',
  },
  cti: {
    icon: Radar,
    description: 'ATT&CK graphs, threat actors, malware, IOCs, disclosures, and STIX/TAXII feeds.',
  },
  engineering: {
    icon: Cpu,
    description: 'Chora simulations, software & homelab ops, electronics lab, FPGA, and DSP.',
  },
  business: {
    icon: Building2,
    description: 'Client directory, contracts, obligations, bookkeeping (EÜR), invoices, and GoBD vault.',
  },
  career: {
    icon: UserRound,
    description: 'CV builder, project portfolio, public profiles, and application pipeline.',
  },
  studio: {
    icon: Palette,
    description: 'Music production & track lab, visual art & design, analog darkroom, and zines.',
  },
  runs: {
    icon: Workflow,
    description: 'Agentic missions, Praxis worktree tasks, workflow executions, triggers, and schedules.',
  },
};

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

/** Focused Workbench Launcher: active/parked workspaces & contexts, plus single-domain workbench cards. */
export function WorkspacesView({ lens, workTabs = [], ...shell }: Shell & { lens: Lens }) {
  const { contexts, navigate } = shell;
  const [kits, setKits] = useState<Kit[]>([]);
  const [showKitPicker, setShowKitPicker] = useState(false);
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

  const visibleKit = useCallback((kit: Kit) => lens === 'standard' || kit.workspace_kind !== 'engineering', [lens]);
  const ownWorkspaces = contexts.state.contexts.filter((one) => one.workspace && visibleKit(one.workspace.kit));
  const looseContexts = contexts.state.contexts.filter((one) => !one.workspace);

  const workbenches = useMemo(() => {
    return (SUB_TABS.work ?? [])
      .filter((sub) => sub.id !== 'workspaces')
      .map((sub) => {
        const views = workTabs.filter((tab) => subTabOf(tab)?.id === sub.id);
        const meta = WORKBENCH_META[sub.id] ?? { icon: Briefcase, description: '' };
        return { id: sub.id, label: sub.label, icon: meta.icon, description: meta.description, views };
      })
      .filter((wb) => wb.views.length > 0);
  }, [workTabs]);

  const hasProjectWorkspaces = useMemo(() => workTabs.some((t) => t.id === 'project-workspaces'), [workTabs]);

  const create = async (kit: Kit, title: string) => {
    setBusy(true);
    setError('');
    try {
      const made = await kitsApi.create(kit.name, title);
      contexts.begin(made.name, `/app/${made.kit.default_view}`, { workspace: { id: made.id, kit: made.kit } });
      setChosen(null);
      setShowKitPicker(false);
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
      <div className="mx-auto max-w-6xl space-y-8">
        {/* Top Launcher Header */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Work & Missions</h1>
            <p className="text-sm text-muted-foreground">
              Step into one focused workbench at a time, resume parked contexts, or launch an agentic mission.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasProjectWorkspaces && (
              <Button variant="outline" size="sm" className="h-9" onClick={() => navigate('project-workspaces')}>
                <FolderKanban className="mr-1.5 size-4" aria-hidden="true" />
                Projects
              </Button>
            )}
            <Button variant="outline" size="sm" className="h-9" onClick={() => navigate('contexts')}>
              <Bookmark className="mr-1.5 size-4" aria-hidden="true" />
              Contexts ({contexts.state.contexts.length}/9)
            </Button>
            <Button
              variant={showKitPicker ? 'secondary' : 'outline'}
              size="sm"
              className="h-9"
              aria-expanded={showKitPicker}
              onClick={() => setShowKitPicker((open) => !open)}
            >
              <Plus className="mr-1.5 size-4" aria-hidden="true" />
              New Workspace
            </Button>
            {lens === 'standard' && (
              <Button size="sm" className="h-9" onClick={() => navigate('missions')}>
                <Rocket className="mr-1.5 size-4" aria-hidden="true" />
                Launch Mission
              </Button>
            )}
          </div>
        </header>

        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

        {/* Collapsible Kit Picker */}
        {showKitPicker && (
          <section aria-labelledby="kits-title" className="space-y-3 rounded-xl border border-border bg-surface/40 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 id="kits-title" className="text-sm font-semibold text-foreground">New workspace from a kit</h2>
                <p className="text-xs text-muted-foreground">A kit sets up folders, note properties, plugins, and tailored missions.</p>
              </div>
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => { setShowKitPicker(false); setChosen(null); }}>
                Close
              </Button>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {kits.filter(visibleKit).map((kit) => (
                <li key={kit.name} className={cn('rounded-lg border bg-background p-3.5 transition-colors', chosen?.name === kit.name ? 'border-primary' : 'border-border hover:border-border-strong')}>
                  <button
                    type="button"
                    className="w-full text-left"
                    aria-expanded={chosen?.name === kit.name}
                    onClick={() => setChosen(chosen?.name === kit.name ? null : kit)}
                  >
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
                      <Label htmlFor="workspace-name" className="text-xs">Workspace name</Label>
                      <Input id="workspace-name" className="h-9" autoFocus maxLength={100} placeholder={`e.g. ${kit.title} Q1`} value={name} onChange={(event) => setName(event.target.value)} />
                      <p className="text-xxs text-muted-foreground">Folders: {kit.folders.join(', ')}</p>
                      <Button type="submit" size="sm" className="h-9" disabled={busy || !name.trim()}>Create workspace</Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Active & Parked Workspaces + Saved Focus Contexts */}
        {(ownWorkspaces.length > 0 || looseContexts.length > 0) && (
          <section aria-label="Active and parked work" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Active & Parked Work</h2>
              <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => navigate('contexts')}>
                Manage slots →
              </button>
            </div>

            {ownWorkspaces.length > 0 && (
              <ul className="space-y-3">
                {ownWorkspaces.map((one) => {
                  const { kit } = one.workspace!;
                  const isActive = one.slot === contexts.state.active;
                  return (
                    <li key={one.slot} className={cn('space-y-3 rounded-xl border bg-card p-4 shadow-sm', isActive ? 'border-primary/60' : 'border-border')}>
                      <div className="flex flex-wrap items-center gap-2">
                        <FolderOpen className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{one.name}</h3>
                        <Badge variant="outline">{kit.title}</Badge>
                        {one.parked && <Badge variant="outline">parked</Badge>}
                        <Button size="sm" className="h-8" onClick={() => contexts.resume(one.slot)}>{one.parked ? 'Resume' : 'Open'}</Button>
                        {!one.parked && (
                          <Button size="sm" variant="ghost" className="h-8" aria-label={`Park ${one.name}`} onClick={() => contexts.parkContext(one.slot)}>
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
                    </li>
                  );
                })}
              </ul>
            )}

            {looseContexts.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {looseContexts.map((one) => {
                  const isActive = one.slot === contexts.state.active;
                  return (
                    <li key={one.slot} className={cn('flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5', isActive ? 'border-primary/60' : 'border-border')}>
                      <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-semibold text-foreground">
                        {one.slot}
                      </span>
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => contexts.resume(one.slot)}>
                        <span className="block truncate text-xs font-medium text-foreground">{one.name || 'Untitled context'}</span>
                        <span className="block truncate text-xxs text-muted-foreground">{one.place.label} · {one.parked ? 'parked' : 'active'}</span>
                      </button>
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => contexts.resume(one.slot)}>
                        Resume
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* Domain Workbenches Grid */}
        <section aria-label="Domain workbenches" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Workbenches</h2>
            <span className="text-xs text-muted-foreground">Opening a workbench focuses the sidebar on that domain only</span>
          </div>

          {workbenches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center">
              <p className="text-sm font-medium text-foreground">No domain workbenches visible in this lens</p>
              <p className="mt-1 text-xs text-muted-foreground">Switch from Off-Hours to Standard or install domain plugins in Marketplace.</p>
            </div>
          ) : (
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {workbenches.map((wb) => {
                const Icon = wb.icon;
                const primary = wb.views[0]!;
                return (
                  <div
                    key={wb.id}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/40"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => navigate(primary.id)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Icon className="size-4" aria-hidden="true" />
                          </span>
                          <span className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                            {wb.label}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Open ${wb.label}`}
                          onClick={() => navigate(primary.id)}
                          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {wb.description}
                      </p>
                    </div>

                    <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
                      {wb.views.slice(0, 6).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => navigate(tab.id)}
                          className="max-w-full truncate rounded-md border border-border bg-surface/50 px-2 py-0.5 text-xxs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground"
                        >
                          {tab.label}
                        </button>
                      ))}
                      {wb.views.length > 6 && (
                        <button
                          type="button"
                          onClick={() => navigate(primary.id)}
                          className="rounded-md px-1.5 py-0.5 text-xxs text-muted-foreground hover:text-foreground"
                        >
                          +{wb.views.length - 6} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
