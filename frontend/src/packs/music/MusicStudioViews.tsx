import { useEffect, useMemo, useState } from 'react';
import {
  AudioWaveform,
  BookOpen,
  Calendar,
  Check,
  ChevronRight,
  Cpu,
  Disc3,
  ExternalLink,
  FolderOpen,
  Gauge,
  Headphones,
  LibraryBig,
  Link2,
  ListMusic,
  Music2,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Unlink,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { Button, Checkbox, Input, Progress, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  DashboardEmpty,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  HealthSummary,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  RecordSheet,
  SearchInput,
  StatusBadge,
  Toolbar,
  ViewShell,
} from '../../features/workspace/viewkit';
import type { WorkspaceViewProps } from '../../features/workspace/plugins/types';
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import { DAY_BLOCKS } from '../../features/workspace/dayBlocks';
import {
  MUSIC_ASSET_TYPES,
  MUSIC_PRACTICE_STATUSES,
  MUSIC_PROJECT_STATUSES,
  MUSIC_PROJECT_TYPES,
  completedMusicMinutes,
  newMusicId,
  unfinishedMusicProjects,
  type MusicAsset,
  type MusicPractice,
  type MusicProject,
} from '../../features/workspace/musicStudio';
import { isoDay } from '../../features/workspace/para';
import { weekOf } from '../../features/workspace/planner';
import { useMusicStore } from '../../features/workspace/useMusicStore';

const split = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const PRACTICE_TONE: Record<string, 'success' | 'warning' | 'info' | 'outline'> = {
  planned: 'info',
  done: 'success',
  skipped: 'outline',
};

const PIPELINE_STAGES: readonly MusicProject['status'][] = [
  'Idea',
  'Sketch',
  'Arrangement',
  'Recording',
  'Mixing',
  'Mastering',
  'Ready',
  'Released',
];

function stagePillTone(stage: MusicProject['status']): string {
  switch (stage) {
    case 'Released':
      return 'bg-success/15 text-success border-success/30';
    case 'Ready':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'Arrangement':
    case 'Recording':
    case 'Mixing':
    case 'Mastering':
      return 'bg-primary/15 text-primary border-primary/30';
    default:
      return 'bg-surface-2 text-muted-foreground border-border';
  }
}

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function isAudioPreviewUrl(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (/^data:audio\//i.test(trimmed) || /^blob:/i.test(trimmed)) return true;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|webm)(\?|#|$)/i.test(trimmed);
}

function bounceAssetId(projectId: string): string {
  return `music-bounce-${projectId}`;
}

function assetTypeIcon(type: MusicAsset['type']) {
  switch (type) {
    case 'Sample':
      return AudioWaveform;
    case 'Preset':
      return SlidersHorizontal;
    case 'Patch':
      return Sparkles;
    case 'Gear':
      return Cpu;
    case 'Reference':
      return Headphones;
    case 'Repertoire':
      return BookOpen;
    case 'Setlist':
      return ListMusic;
  }
}

const blankPractice = (): MusicPractice => ({
  id: newMusicId('practice'),
  date: isoDay(),
  instrument: '',
  focus: '',
  piece: '',
  minutes: 30,
  status: 'Planned',
  notes: '',
});

export function MusicProjectsView() {
  const [data, setData] = useMusicStore();
  const [selectedId, setSelectedId] = useState<string | null>(() => data.projects[0]?.id ?? null);
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('All');
  const [newTrackTitle, setNewTrackTitle] = useState('');
  const [newCollaborator, setNewCollaborator] = useState('');
  const [assetSearch, setAssetSearch] = useState('');
  const [browsingLibrary, setBrowsingLibrary] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const activeProject = useMemo(() => {
    if (selectedId) {
      const found = data.projects.find((p) => p.id === selectedId);
      if (found) return found;
    }
    return data.projects[0] ?? null;
  }, [data.projects, selectedId]);

  const visibleProjects = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.projects.filter((item) => {
      if (stageFilter !== 'All' && item.status !== stageFilter) return false;
      if (!needle) return true;
      return [
        item.title,
        item.type,
        item.status,
        item.nextAction,
        item.definitionOfDone,
        item.musicalKey,
        item.releaseNotes,
        ...item.collaborators,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [data.projects, query, stageFilter]);

  const createProject = (rawTitle?: string) => {
    const title = (rawTitle ?? newTrackTitle).trim();
    if (!title) return;
    const project: MusicProject = {
      id: newMusicId('project'),
      title,
      type: 'Track',
      status: 'Idea',
      nextAction: '',
      definitionOfDone: '',
      releaseNotes: '',
      collaborators: [],
    };
    setData((current) => ({ ...current, projects: [project, ...current.projects] }));
    setSelectedId(project.id);
    setNewTrackTitle('');
    setConfirmDeleteId(null);
  };

  const patchProject = (id: string, patch: Partial<MusicProject>) => {
    setData((current) => ({
      ...current,
      projects: current.projects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeProject = (id: string) => {
    const syntheticBounceId = bounceAssetId(id);
    setData((current) => ({
      ...current,
      projects: current.projects.filter((item) => item.id !== id),
      assets: current.assets
        .filter((asset) => !(asset.id === syntheticBounceId && !asset.notes.trim()))
        .map((asset) => (asset.projectId === id ? { ...asset, projectId: undefined } : asset)),
    }));
    if (selectedId === id) {
      const next = data.projects.find((p) => p.id !== id);
      setSelectedId(next?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const addCollaborator = () => {
    if (!activeProject) return;
    const name = newCollaborator.trim();
    if (!name) return;
    if (activeProject.collaborators.some((c) => c.toLowerCase() === name.toLowerCase())) {
      setNewCollaborator('');
      return;
    }
    patchProject(activeProject.id, {
      collaborators: [...activeProject.collaborators, name],
    });
    setNewCollaborator('');
  };

  const removeCollaborator = (name: string) => {
    if (!activeProject) return;
    patchProject(activeProject.id, {
      collaborators: activeProject.collaborators.filter((c) => c !== name),
    });
  };

  // Dedicated bounce URL stored on a linked bounce asset so it persists via existing MusicData schema
  const activeBounceAsset = useMemo(() => {
    if (!activeProject) return null;
    const synthId = bounceAssetId(activeProject.id);
    return data.assets.find((a) => a.id === synthId) ?? null;
  }, [data.assets, activeProject]);

  const bounceUrl = activeBounceAsset?.source ?? activeBounceAsset?.path ?? '';
  const safeBounceExternal = safeExternalUrl(bounceUrl);
  const canPreviewAudio = isAudioPreviewUrl(bounceUrl);

  const setBounceUrl = (nextRaw: string) => {
    if (!activeProject) return;
    const synthId = bounceAssetId(activeProject.id);
    setData((current) => {
      const existing = current.assets.find((a) => a.id === synthId);
      if (!nextRaw) {
        return {
          ...current,
          assets: current.assets.filter((a) => a.id !== synthId),
        };
      }
      const isHttp = /^https?:\/\//i.test(nextRaw.trim());
      const updatedAsset: MusicAsset = existing
        ? {
            ...existing,
            title: `${activeProject.title.trim() || 'Track'} — Bounce`,
            source: isHttp ? nextRaw : undefined,
            path: isHttp ? undefined : nextRaw,
          }
        : {
            id: synthId,
            type: 'Reference',
            title: `${activeProject.title.trim() || 'Track'} — Bounce`,
            projectId: activeProject.id,
            source: isHttp ? nextRaw : undefined,
            path: isHttp ? undefined : nextRaw,
            tags: ['bounce'],
            notes: '',
          };
      return {
        ...current,
        assets: existing
          ? current.assets.map((a) => (a.id === synthId ? updatedAsset : a))
          : [updatedAsset, ...current.assets],
      };
    });
  };

  const linkedAssets = useMemo(() => {
    if (!activeProject) return [];
    const synthId = bounceAssetId(activeProject.id);
    return data.assets.filter((a) => a.projectId === activeProject.id && a.id !== synthId);
  }, [data.assets, activeProject]);

  const browseableAssets = useMemo(() => {
    if (!activeProject) return [];
    const synthId = bounceAssetId(activeProject.id);
    const needle = assetSearch.trim().toLowerCase();
    return data.assets
      .filter((a) => a.projectId !== activeProject.id && a.id !== synthId && !a.id.startsWith('music-bounce-'))
      .filter((a) => {
        if (!needle) return true;
        return [a.title, a.type, a.path, ...a.tags].filter(Boolean).join(' ').toLowerCase().includes(needle);
      })
      .slice(0, 12);
  }, [data.assets, activeProject, assetSearch]);

  const linkAssetToActive = (assetId: string) => {
    if (!activeProject) return;
    setData((current) => ({
      ...current,
      assets: current.assets.map((a) => (a.id === assetId ? { ...a, projectId: activeProject.id } : a)),
    }));
  };

  const unlinkAsset = (assetId: string) => {
    setData((current) => ({
      ...current,
      assets: current.assets.map((a) => (a.id === assetId ? { ...a, projectId: undefined } : a)),
    }));
  };

  const activeStageIndex = activeProject ? PIPELINE_STAGES.indexOf(activeProject.status) : -1;

  return (
    <div
      data-testid="music-track-lab-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT PANE: Track Tree */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface/30">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
            <div className="flex min-w-0 items-center gap-2">
              <Disc3 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-foreground">Track Lab</span>
            </div>
            <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
              {data.projects.length}
            </span>
          </div>

          <div className="border-b border-border/70 p-2.5">
            <div className="flex items-center gap-1.5">
              <Input
                value={newTrackTitle}
                onChange={(e) => setNewTrackTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    createProject();
                  }
                }}
                placeholder="+ New track / EP / beat"
                aria-label="New track, EP, or beat"
                className="h-7 bg-background text-xs"
              />
              <Button
                size="sm"
                className="h-7 shrink-0 px-2"
                disabled={!newTrackTitle.trim()}
                onClick={() => createProject()}
                aria-label="Create track"
              >
                <Plus className="size-3.5" />
              </Button>
            </div>

            <div className="relative mt-2">
              <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tracks…"
                aria-label="Search tracks"
                className="h-7 bg-background pl-7 text-xs"
              />
            </div>

            <div className="mt-2 flex flex-wrap gap-1">
              {(['All', ...MUSIC_PROJECT_STATUSES] as const).map((st) => {
                const count =
                  st === 'All'
                    ? data.projects.length
                    : data.projects.filter((p) => p.status === st).length;
                if (st !== 'All' && count === 0 && stageFilter !== st) return null;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStageFilter(st)}
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                      stageFilter === st
                        ? 'bg-primary/15 text-primary'
                        : 'text-muted-foreground hover:bg-surface hover:text-foreground',
                    )}
                  >
                    {st}
                    {count > 0 && st !== 'All' ? ` ${count}` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visibleProjects.length === 0 ? (
              <div className="px-2 py-8 text-center text-xs text-muted-foreground">
                {data.projects.length === 0
                  ? 'Type a title above and press Enter to start your first track.'
                  : 'No tracks match this filter.'}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleProjects.map((project) => {
                  const isSelected = activeProject?.id === project.id;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(project.id);
                        setConfirmDeleteId(null);
                      }}
                      className={cn(
                        'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                        isSelected
                          ? 'bg-primary/10 text-foreground ring-1 ring-primary/25'
                          : 'text-foreground/85 hover:bg-surface',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-medium">{project.title || 'Untitled'}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">{project.type}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={cn(
                            'rounded border px-1 py-px text-[10px] font-medium',
                            stagePillTone(project.status),
                          )}
                        >
                          {project.status}
                        </span>
                        {(project.bpm || project.musicalKey) && (
                          <span className="truncate font-mono text-[10px] tabular-nums text-muted-foreground">
                            {[project.bpm ? `${project.bpm} BPM` : '', project.musicalKey]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* CENTER PANE: Active Track Studio */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!activeProject ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-xl border border-border bg-surface/60 text-primary">
                <Disc3 className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">Track Lab</h2>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Move tracks, EPs, beats, and live sets from idea to release with live stage tracking, tempo/key metadata, bounces, and studio assets.
              </p>
              <div className="mt-5 flex w-full max-w-md items-center gap-2">
                <Input
                  value={newTrackTitle}
                  onChange={(e) => setNewTrackTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      createProject();
                    }
                  }}
                  placeholder="e.g. Midnight Tape Loop (124 BPM)"
                  aria-label="First track title"
                  className="h-9 bg-surface/40 text-sm"
                />
                <Button
                  size="sm"
                  className="h-9 shrink-0"
                  disabled={!newTrackTitle.trim()}
                  onClick={() => createProject()}
                >
                  <Plus className="size-4" />
                  Create track
                </Button>
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-4xl space-y-5">
                {/* Borderless Editable Track Title */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      aria-label="Track title"
                      value={activeProject.title}
                      onChange={(e) => patchProject(activeProject.id, { title: e.target.value })}
                      onBlur={(e) => {
                        if (!e.target.value.trim()) {
                          patchProject(activeProject.id, { title: 'Untitled track' });
                        }
                      }}
                      placeholder="Untitled track"
                      className="w-full bg-transparent text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchProject(activeProject.id, {
                          status: activeProject.status === 'Archived' ? 'Idea' : 'Archived',
                        })
                      }
                      className={cn(
                        'shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeProject.status === 'Archived'
                          ? 'border-warning/40 bg-warning/15 text-warning'
                          : 'border-border bg-surface/40 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {activeProject.status === 'Archived' ? 'Archived (Restore)' : 'Archive'}
                    </button>
                  </div>
                </div>

                {/* Clickable Visual Production Stage Pipeline */}
                <section aria-label="Production stage pipeline" className="rounded-xl border border-border bg-surface/30 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Production Stage Pipeline
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {activeStageIndex >= 0
                        ? `Stage ${activeStageIndex + 1} / ${PIPELINE_STAGES.length}`
                        : 'Archived'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {PIPELINE_STAGES.map((stage, idx) => {
                      const isCurrent = activeProject.status === stage;
                      const isPassed = activeStageIndex > idx;
                      return (
                        <div key={stage} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => patchProject(activeProject.id, { status: stage })}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-all',
                              isCurrent
                                ? stage === 'Released'
                                  ? 'border-success/50 bg-success/20 text-success ring-1 ring-success/30'
                                  : 'border-primary/50 bg-primary/15 text-primary ring-1 ring-primary/30'
                                : isPassed
                                  ? 'border-primary/25 bg-primary/5 text-foreground/90 hover:bg-primary/10'
                                  : 'border-border/70 bg-background text-muted-foreground hover:border-border hover:text-foreground',
                            )}
                          >
                            {isPassed && <Check className="size-3 text-primary" aria-hidden="true" />}
                            <span>{stage}</span>
                          </button>
                          {idx < PIPELINE_STAGES.length - 1 && (
                            <ChevronRight
                              className={cn(
                                'size-3 shrink-0',
                                isPassed ? 'text-primary/60' : 'text-muted-foreground/40',
                              )}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Inline Musical Metadata Bar */}
                <section aria-label="Musical metadata" className="space-y-2.5 rounded-xl border border-border bg-surface/30 p-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {/* Type selector */}
                    <label className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Type
                      </span>
                      <select
                        aria-label="Track type"
                        value={activeProject.type}
                        onChange={(e) =>
                          patchProject(activeProject.id, {
                            type: e.target.value as MusicProject['type'],
                          })
                        }
                        className="bg-transparent text-xs font-medium text-foreground outline-none"
                      >
                        {MUSIC_PROJECT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* BPM numeric pill */}
                    <label className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        BPM
                      </span>
                      <input
                        type="number"
                        min={20}
                        max={300}
                        aria-label="BPM"
                        value={activeProject.bpm ?? ''}
                        onChange={(e) =>
                          patchProject(activeProject.id, {
                            bpm: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        placeholder="120"
                        className="w-14 bg-transparent font-mono text-xs tabular-nums text-foreground outline-none placeholder:text-muted-foreground/50"
                      />
                    </label>

                    {/* Key input */}
                    <label className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Key
                      </span>
                      <input
                        aria-label="Musical key"
                        value={activeProject.musicalKey ?? ''}
                        onChange={(e) =>
                          patchProject(activeProject.id, {
                            musicalKey: e.target.value || undefined,
                          })
                        }
                        placeholder="F# min"
                        className="w-20 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
                      />
                    </label>

                    {/* Target date */}
                    <label className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-1">
                      <Calendar className="size-3 text-muted-foreground" aria-hidden="true" />
                      <input
                        type="date"
                        aria-label="Target release date"
                        value={activeProject.targetDate ?? ''}
                        onChange={(e) =>
                          patchProject(activeProject.id, {
                            targetDate: e.target.value || undefined,
                          })
                        }
                        className="bg-transparent font-mono text-xs text-foreground outline-none"
                      />
                    </label>
                  </div>

                  {/* Audio / Bounce URL bar + inline preview */}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex min-w-[240px] flex-1 items-center gap-2 rounded-md border border-border/80 bg-background px-2.5 py-1.5">
                      <Volume2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Audio / Bounce URL
                      </span>
                      <input
                        aria-label="Audio or bounce URL"
                        value={bounceUrl}
                        onChange={(e) => setBounceUrl(e.target.value)}
                        placeholder="https://…/bounce.mp3, SoundCloud/Drive link, or local path"
                        className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
                      />
                      {safeBounceExternal && (
                        <a
                          href={safeBounceExternal}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Open bounce link"
                          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                        >
                          <span>Open</span>
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </label>
                  </div>

                  {canPreviewAudio && (
                    <div className="flex items-center gap-3 rounded-lg border border-primary/25 bg-background/80 px-3 py-2">
                      <Headphones className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <audio controls preload="metadata" src={bounceUrl.trim()} className="h-8 w-full" />
                    </div>
                  )}
                </section>

                {/* Inline Next Action & Definition of Done */}
                <div className="grid gap-3 lg:grid-cols-2">
                  <section className="space-y-1.5 rounded-xl border border-border bg-surface/30 p-3.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="track-next-action"
                        className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                      >
                        Next Action
                      </label>
                      {!activeProject.nextAction.trim() &&
                        !['Released', 'Archived'].includes(activeProject.status) && (
                          <span className="rounded bg-warning/15 px-1.5 py-px text-[10px] font-medium text-warning">
                            Needs step
                          </span>
                        )}
                    </div>
                    <input
                      id="track-next-action"
                      value={activeProject.nextAction}
                      onChange={(e) => patchProject(activeProject.id, { nextAction: e.target.value })}
                      placeholder="Single concrete studio move next…"
                      className="w-full rounded-md border border-border/70 bg-background px-2.5 py-2 text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary"
                    />
                  </section>

                  <section className="space-y-1.5 rounded-xl border border-border bg-surface/30 p-3.5">
                    <label
                      htmlFor="track-dod"
                      className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                    >
                      Definition of Done
                    </label>
                    <textarea
                      id="track-dod"
                      rows={2}
                      value={activeProject.definitionOfDone}
                      onChange={(e) =>
                        patchProject(activeProject.id, { definitionOfDone: e.target.value })
                      }
                      placeholder="What makes this track ready to bounce & ship?"
                      className="w-full resize-none rounded-md border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary"
                    />
                  </section>
                </div>

                {/* Live Release / Mix Notes */}
                <section className="overflow-hidden rounded-xl border border-border bg-surface/25">
                  <div className="flex items-center justify-between border-b border-border/70 bg-surface/50 px-3.5 py-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
                      Release / Mix Notes
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {activeProject.releaseNotes.split(/\s+/).filter(Boolean).length} words
                    </span>
                  </div>
                  <textarea
                    aria-label="Release and mix notes"
                    value={activeProject.releaseNotes}
                    onChange={(e) => patchProject(activeProject.id, { releaseNotes: e.target.value })}
                    placeholder="Arrangement notes, mix revisions, stem checks, mastering notes, credits, release copy…"
                    className="min-h-[220px] w-full resize-y bg-transparent p-4 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50"
                  />
                </section>
              </div>
            </div>
          )}
        </main>

        {/* RIGHT PANE: Collaborators, Linked Library Assets & Two-Step Inline Delete */}
        {activeProject && (
          <aside className="flex w-72 shrink-0 flex-col border-l border-border bg-surface/25">
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3.5">
              {/* Collaborators */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-foreground">
                    <Users className="size-3.5 text-primary" aria-hidden="true" />
                    <span>Collaborators</span>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {activeProject.collaborators.length}
                  </span>
                </div>

                {activeProject.collaborators.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {activeProject.collaborators.map((person) => (
                      <span
                        key={person}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] text-foreground"
                      >
                        <span>{person}</span>
                        <button
                          type="button"
                          onClick={() => removeCollaborator(person)}
                          aria-label={`Remove collaborator ${person}`}
                          className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                        >
                          <X className="size-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">Solo project</p>
                )}

                <div className="flex items-center gap-1.5">
                  <Input
                    value={newCollaborator}
                    onChange={(e) => setNewCollaborator(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCollaborator();
                      }
                    }}
                    placeholder="+ Add collaborator"
                    aria-label="Add collaborator"
                    className="h-7 bg-background text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 shrink-0 px-2"
                    disabled={!newCollaborator.trim()}
                    onClick={addCollaborator}
                    aria-label="Add collaborator button"
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </div>
              </section>

              {/* Linked Library Assets */}
              <section className="space-y-2 border-t border-border/70 pt-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-foreground">
                    <LibraryBig className="size-3.5 text-primary" aria-hidden="true" />
                    <span>Linked Assets</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBrowsingLibrary((v) => !v)}
                    className="text-[10px] font-medium text-primary hover:underline"
                  >
                    {browsingLibrary ? 'Done browsing' : '+ Link from vault'}
                  </button>
                </div>

                {linkedAssets.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    No samples, patches, or stems linked to this track yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {linkedAssets.map((asset) => {
                      const Icon = assetTypeIcon(asset.type);
                      const ext = safeExternalUrl(asset.source);
                      return (
                        <div
                          key={asset.id}
                          className="rounded-lg border border-border/70 bg-background/80 p-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                              <span className="truncate font-medium text-foreground">{asset.title}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => unlinkAsset(asset.id)}
                              aria-label={`Unlink ${asset.title}`}
                              title="Unlink from track"
                              className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                            >
                              <Unlink className="size-3" />
                            </button>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                            <span className="rounded bg-surface-2 px-1 py-px">{asset.type}</span>
                            {asset.tags.slice(0, 2).map((t) => (
                              <span key={t} className="truncate">
                                #{t}
                              </span>
                            ))}
                            {ext && (
                              <a
                                href={ext}
                                target="_blank"
                                rel="noreferrer"
                                className="ml-auto inline-flex items-center gap-0.5 text-primary hover:underline"
                              >
                                <ExternalLink className="size-2.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {browsingLibrary && (
                  <div className="space-y-1.5 rounded-lg border border-border/80 bg-surface/50 p-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1.5 left-2 size-3 text-muted-foreground" />
                      <Input
                        value={assetSearch}
                        onChange={(e) => setAssetSearch(e.target.value)}
                        placeholder="Browse vault assets…"
                        aria-label="Browse library assets to link"
                        className="h-7 bg-background pl-6 text-[11px]"
                      />
                    </div>
                    {browseableAssets.length === 0 ? (
                      <p className="py-2 text-center text-[11px] text-muted-foreground">
                        {data.assets.length === 0
                          ? 'Library vault is empty.'
                          : 'No unlinked assets match.'}
                      </p>
                    ) : (
                      <div className="max-h-48 space-y-1 overflow-y-auto">
                        {browseableAssets.map((asset) => {
                          const Icon = assetTypeIcon(asset.type);
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              onClick={() => linkAssetToActive(asset.id)}
                              className="flex w-full items-center justify-between gap-2 rounded-md border border-transparent bg-background px-2 py-1.5 text-left text-[11px] transition-colors hover:border-primary/40"
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span className="truncate font-medium text-foreground">{asset.title}</span>
                              </div>
                              <span className="shrink-0 text-[10px] text-primary">+ Link</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>

            {/* Two-step inline delete */}
            <div className="shrink-0 border-t border-border p-3">
              {confirmDeleteId === activeProject.id ? (
                <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
                  <p className="text-[11px] text-foreground">
                    Delete <span className="font-semibold">{activeProject.title}</span>? Linked assets stay in the library as shared assets.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-7 flex-1 text-xs"
                      onClick={() => removeProject(activeProject.id)}
                    >
                      Confirm delete
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-full justify-start text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setConfirmDeleteId(activeProject.id)}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Delete track</span>
                </Button>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** Practice fields shared by the create form and the edit sheet. */
function PracticeFields({ draft, setDraft }: { draft: MusicPractice; setDraft: (next: MusicPractice) => void }) {
  return (
    <>
      <FieldGroup legend="Session" columns={2}>
        <Field label="Instrument">
          <Input value={draft.instrument} onChange={(event) => setDraft({ ...draft, instrument: event.target.value })} />
        </Field>
        <Field label="Focus">
          <Input value={draft.focus} onChange={(event) => setDraft({ ...draft, focus: event.target.value })} />
        </Field>
        <Field label="Piece / exercise" className="sm:col-span-2">
          <Input value={draft.piece} onChange={(event) => setDraft({ ...draft, piece: event.target.value })} />
        </Field>
        <Field label="Date">
          <Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} />
        </Field>
        <Field label="Minutes">
          <Input
            type="number"
            min={5}
            value={draft.minutes}
            onChange={(event) => setDraft({ ...draft, minutes: Number(event.target.value) })}
          />
        </Field>
        <Field label="BPM">
          <Input
            type="number"
            min={20}
            value={draft.bpm ?? ''}
            onChange={(event) => setDraft({ ...draft, bpm: event.target.value ? Number(event.target.value) : undefined })}
          />
        </Field>
        <Choice
          label="Status"
          value={draft.status}
          options={MUSIC_PRACTICE_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as MusicPractice['status'] })}
        />
        <Choice
          label="Day block"
          value={draft.blockId ?? ''}
          clearable
          clearLabel="Unblocked"
          placeholder="Unblocked"
          options={DAY_BLOCKS.map((item) => ({ value: item.id, label: item.label }))}
          onChange={(blockId) => setDraft({ ...draft, blockId: (blockId || undefined) as MusicPractice['blockId'] })}
          className="sm:col-span-2"
        />
        <Field label="Notes" className="sm:col-span-2">
          <Textarea rows={2} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </Field>
      </FieldGroup>
    </>
  );
}

export function MusicPracticeView() {
  const [data, setData] = useMusicStore();
  const [draft, setDraft] = useState(blankPractice);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [openId, setOpenId] = useState<string | null>(null);

  const add = () => {
    if (!draft.instrument.trim() || !draft.focus.trim()) return;
    setData((current) => ({ ...current, practice: [...current.practice, draft] }));
    setDraft(blankPractice());
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...data.practice]
      .filter((item) => {
        if (status !== 'all' && item.status !== status) return false;
        if (!needle) return true;
        return [item.instrument, item.focus, item.piece, item.notes].join(' ').toLowerCase().includes(needle);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [data.practice, query, status]);

  const open = data.practice.find((item) => item.id === openId) ?? null;

  return (
    <ViewShell
      title="Instrument Practice"
      icon={Music2}
      subtitle="Guitar, piano, theory, ear training, repertoire, rehearsals, and tempo progression in shared day blocks."
      actions={
        <PopoverEditor title="Plan or log practice">
          <PracticeFields draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!draft.instrument.trim() || !draft.focus.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add session
          </Button>
        </PopoverEditor>
      }
      toolbar={
        <Toolbar>
          <SearchInput value={query} onChange={setQuery} placeholder="Search practice…" label="Search practice sessions" />
          <FilterChips
            label="Filter practice by status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'all', label: 'All', count: data.practice.length },
              ...MUSIC_PRACTICE_STATUSES.map((value) => ({
                value,
                label: value,
                count: data.practice.filter((item) => item.status === value).length,
              })),
            ]}
          />
        </Toolbar>
      }
    >
      <Panel title="Practice log" icon={Music2} bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyPanel
            icon={Music2}
            title={data.practice.length === 0 ? 'No practice sessions yet' : 'Nothing matches'}
            description={
              data.practice.length === 0
                ? 'Plan a session or log one you have played to build the practice record.'
                : 'Try another search or status filter.'
            }
          />
        ) : (
          <ListRows>
            {filtered.map((item) => (
              <ListRow
                key={item.id}
                title={`${item.instrument} · ${item.focus}`}
                muted={item.status === 'Done'}
                onOpen={() => setOpenId(item.id)}
                openLabel={`Open ${item.instrument} ${item.focus} session`}
                leading={
                  <Checkbox
                    checked={item.status === 'Done'}
                    aria-label={
                      item.status === 'Done'
                        ? `Reopen ${item.instrument} ${item.focus} session`
                        : `Mark ${item.instrument} ${item.focus} session done`
                    }
                    onCheckedChange={(checked) =>
                      setData((current) => ({
                        ...current,
                        practice: current.practice.map((row) =>
                          row.id === item.id ? { ...row, status: checked === true ? 'Done' : 'Planned' } : row,
                        ),
                      }))
                    }
                  />
                }
                detail={
                  <>
                    {item.piece || 'No piece'} · {item.date} · {item.minutes}m
                    {item.bpm ? ` · ${item.bpm} BPM` : ''}
                  </>
                }
                meta={<StatusBadge status={item.status} overrides={PRACTICE_TONE} />}
                actions={
                  <ConfirmDelete
                    itemName={`${item.instrument} · ${item.focus}`}
                    itemLabel="practice session"
                    onDelete={() =>
                      setData((current) => ({
                        ...current,
                        practice: current.practice.filter((row) => row.id !== item.id),
                      }))
                    }
                  />
                }
              />
            ))}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? `${open.instrument} · ${open.focus}` : ''}
        subtitle={open?.date}
        badges={open && <StatusBadge status={open.status} overrides={PRACTICE_TONE} />}
        renderEdit={(current, setCurrent) => <PracticeFields draft={current} setDraft={setCurrent} />}
        onSave={(next) =>
          setData((current) => ({
            ...current,
            practice: current.practice.map((item) => (item.id === next.id ? next : item)),
          }))
        }
        actions={
          open && (
            <ConfirmDelete
              itemName={`${open.instrument} · ${open.focus}`}
              itemLabel="practice session"
              onDelete={() => {
                setData((current) => ({ ...current, practice: current.practice.filter((item) => item.id !== open.id) }));
                setOpenId(null);
              }}
            />
          )
        }
      >
        {open && (
          <FactGrid>
            <Fact label="Piece / exercise" value={open.piece} />
            <Fact label="Duration" value={`${open.minutes} minutes`} />
            <Fact label="Tempo" value={open.bpm ? `${open.bpm} BPM` : ''} />
            <Fact
              label="Day block"
              value={DAY_BLOCKS.find((block) => block.id === open.blockId)?.label}
              placeholder="Unblocked"
            />
            <Fact label="Notes" value={open.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

export function MusicAssetsView() {
  const [data, setData] = useMusicStore();
  const [selectedId, setSelectedId] = useState<string | null>(() => data.assets[0]?.id ?? null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('All');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Top inline quick-add bar state
  const [qaTitle, setQaTitle] = useState('');
  const [qaType, setQaType] = useState<MusicAsset['type']>('Sample');
  const [qaTags, setQaTags] = useState('');
  const [qaLocation, setQaLocation] = useState('');

  // Controlled inspector tags input so typing commas feels seamless
  const [inspectorTagsDraft, setInspectorTagsDraft] = useState('');

  const activeAsset = useMemo(() => {
    if (selectedId) {
      const found = data.assets.find((a) => a.id === selectedId);
      if (found) return found;
    }
    return data.assets[0] ?? null;
  }, [data.assets, selectedId]);

  useEffect(() => {
    setInspectorTagsDraft(activeAsset ? activeAsset.tags.join(', ') : '');
    setConfirmDeleteId(null);
    // Sync tags input when switching selected asset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAsset?.id]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of data.assets) {
      for (const tag of asset.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [data.assets]);

  const visibleAssets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...data.assets]
      .filter((item) => {
        if (typeFilter !== 'All' && item.type !== typeFilter) return false;
        if (tagFilter && !item.tags.includes(tagFilter)) return false;
        if (!needle) return true;
        return [item.title, item.type, item.path, item.source, item.license, item.notes, ...item.tags]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [data.assets, query, typeFilter, tagFilter]);

  const quickAddAsset = () => {
    const title = qaTitle.trim();
    if (!title) return;
    const loc = qaLocation.trim();
    const isHttp = /^https?:\/\//i.test(loc);
    const asset: MusicAsset = {
      id: newMusicId('asset'),
      title,
      type: qaType,
      tags: split(qaTags),
      source: isHttp ? loc : undefined,
      path: !isHttp && loc ? loc : undefined,
      notes: '',
    };
    setData((current) => ({ ...current, assets: [asset, ...current.assets] }));
    setSelectedId(asset.id);
    setQaTitle('');
    setQaTags('');
    setQaLocation('');
    setConfirmDeleteId(null);
  };

  const patchAsset = (id: string, patch: Partial<MusicAsset>) => {
    setData((current) => ({
      ...current,
      assets: current.assets.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeAsset = (id: string) => {
    setData((current) => ({
      ...current,
      assets: current.assets.filter((item) => item.id !== id),
    }));
    if (selectedId === id) {
      const next = data.assets.find((a) => a.id !== id);
      setSelectedId(next?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const projectTitle = (id?: string) =>
    id ? data.projects.find((item) => item.id === id)?.title ?? 'Removed track' : null;

  const activeSourceUrl = safeExternalUrl(activeAsset?.source);
  const activeAudioPreview =
    isAudioPreviewUrl(activeAsset?.source)
      ? activeAsset?.source?.trim()
      : isAudioPreviewUrl(activeAsset?.path)
        ? activeAsset?.path?.trim()
        : null;

  return (
    <div
      data-testid="music-library-vault"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* TOP INLINE QUICK-ADD BAR */}
      <header className="shrink-0 border-b border-border bg-surface/40 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <PackagePlus className="size-4 text-primary" aria-hidden="true" />
            <span className="text-xs font-semibold text-foreground">Sample, Patch &amp; Stem Vault</span>
            <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
              {data.assets.length}
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Press Enter in any field to add &amp; inspect immediately
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.6fr)_130px_minmax(0,1fr)_minmax(0,1.4fr)_auto]">
          <Input
            value={qaTitle}
            onChange={(e) => setQaTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                quickAddAsset();
              }
            }}
            placeholder="Title (e.g. Juno-106 Pad, 808 Sub, Drum Stem)…"
            aria-label="New asset title"
            className="h-8 bg-background text-xs"
          />
          <select
            aria-label="New asset type"
            value={qaType}
            onChange={(e) => setQaType(e.target.value as MusicAsset['type'])}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary"
          >
            {MUSIC_ASSET_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <Input
            value={qaTags}
            onChange={(e) => setQaTags(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                quickAddAsset();
              }
            }}
            placeholder="Tags (comma separated)"
            aria-label="New asset tags"
            className="h-8 bg-background text-xs"
          />
          <Input
            value={qaLocation}
            onChange={(e) => setQaLocation(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                quickAddAsset();
              }
            }}
            placeholder="Path / URL"
            aria-label="New asset path or URL"
            className="h-8 bg-background font-mono text-xs"
          />
          <Button
            size="sm"
            className="h-8 shrink-0"
            disabled={!qaTitle.trim()}
            onClick={quickAddAsset}
          >
            <Plus className="size-3.5" />
            Add
          </Button>
        </div>
      </header>

      {/* 2-PANE VAULT BODY */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* MAIN AREA: Filters + Crisp Visual Card Grid */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 space-y-2 border-b border-border/70 bg-surface/20 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search samples, patches, gear, paths, notes…"
                  aria-label="Search music library"
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>

              {/* Type filter pills */}
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by asset type">
                {(['All', ...MUSIC_ASSET_TYPES] as const).map((t) => {
                  const count =
                    t === 'All'
                      ? data.assets.length
                      : data.assets.filter((a) => a.type === t).length;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        typeFilter === t
                          ? 'border-primary/40 bg-primary/15 text-primary'
                          : 'border-border/70 bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t}
                      {count > 0 && (
                        <span className="ml-1 font-mono text-[10px] tabular-nums opacity-75">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tag filter chips */}
            {allTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <Tag className="mr-0.5 size-3 text-muted-foreground" aria-hidden="true" />
                {allTags.slice(0, 20).map(([tag, count]) => {
                  const active = tagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setTagFilter(active ? null : tag)}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                        active
                          ? 'border-primary/40 bg-primary/15 text-primary'
                          : 'border-border/70 bg-background/70 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      #{tag} <span className="opacity-70">{count}</span>
                    </button>
                  );
                })}
                {tagFilter && (
                  <button
                    type="button"
                    onClick={() => setTagFilter(null)}
                    className="ml-1 text-[10px] font-medium text-primary hover:underline"
                  >
                    Clear tag
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Card Grid */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {visibleAssets.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-border/70 p-8 text-center">
                <PackagePlus className="mb-2 size-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="text-sm font-medium text-foreground">
                  {data.assets.length === 0 ? 'Vault is empty' : 'No matching assets'}
                </p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  {data.assets.length === 0
                    ? 'Use the quick-add bar above to catalog samples, synth presets, modular patches, stems, gear, and references.'
                    : 'Try clearing a tag, type filter, or search term.'}
                </p>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {visibleAssets.map((item) => {
                  const Icon = assetTypeIcon(item.type);
                  const isSelected = activeAsset?.id === item.id;
                  const linked = projectTitle(item.projectId);
                  const location = item.path || item.source || '';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'group flex min-w-0 flex-col justify-between gap-2 rounded-xl border p-3 text-left transition-all',
                        isSelected
                          ? 'border-primary/50 bg-primary/5 ring-1 ring-primary/25'
                          : 'border-border bg-surface/30 hover:border-primary/35 hover:bg-surface/60',
                      )}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                'flex size-7 shrink-0 items-center justify-center rounded-lg border',
                                isSelected
                                  ? 'border-primary/30 bg-primary/15 text-primary'
                                  : 'border-border bg-background text-muted-foreground group-hover:text-primary',
                              )}
                            >
                              <Icon className="size-3.5" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-foreground">
                                {item.title || 'Untitled asset'}
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                                <span>{item.type}</span>
                                {linked && (
                                  <>
                                    <span>·</span>
                                    <span className="truncate text-primary/90">{linked}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          {isAudioPreviewUrl(item.source || item.path) && (
                            <Volume2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                          )}
                        </div>

                        {location && (
                          <div className="flex items-center gap-1 truncate rounded bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {/^https?:\/\//i.test(location) ? (
                              <Link2 className="size-2.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <FolderOpen className="size-2.5 shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate">{location}</span>
                          </div>
                        )}
                      </div>

                      {item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {item.tags.slice(0, 4).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full bg-surface-2 px-1.5 py-px text-[10px] text-muted-foreground"
                            >
                              #{tag}
                            </span>
                          ))}
                          {item.tags.length > 4 && (
                            <span className="text-[10px] text-muted-foreground">
                              +{item.tags.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT PANE: Live Inline Asset Inspector */}
        <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-surface/25">
          {!activeAsset ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground">
              <SlidersHorizontal className="mb-2 size-5 opacity-50" aria-hidden="true" />
              Select an asset from the vault or add one above to inspect and edit inline.
            </div>
          ) : (
            <>
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3.5">
                <div className="flex items-center gap-2">
                  {(() => {
                    const ActiveIcon = assetTypeIcon(activeAsset.type);
                    return <ActiveIcon className="size-4 text-primary" aria-hidden="true" />;
                  })()}
                  <span className="text-xs font-semibold text-foreground">Asset Inspector</span>
                </div>
                <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {activeAsset.type}
                </span>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
                {/* Title */}
                <div className="space-y-1">
                  <label
                    htmlFor="inspector-asset-title"
                    className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Title
                  </label>
                  <Input
                    id="inspector-asset-title"
                    value={activeAsset.title}
                    onChange={(e) => patchAsset(activeAsset.id, { title: e.target.value })}
                    onBlur={(e) => {
                      if (!e.target.value.trim()) {
                        patchAsset(activeAsset.id, { title: 'Untitled asset' });
                      }
                    }}
                    className="h-8 bg-background text-xs font-medium"
                  />
                </div>

                {/* Type selector */}
                <div className="space-y-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Type
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {MUSIC_ASSET_TYPES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => patchAsset(activeAsset.id, { type: t })}
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                          activeAsset.type === t
                            ? 'border-primary/40 bg-primary/15 text-primary'
                            : 'border-border/70 bg-background text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Linked Track */}
                <div className="space-y-1">
                  <label
                    htmlFor="inspector-asset-project"
                    className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Linked Track
                  </label>
                  <select
                    id="inspector-asset-project"
                    value={activeAsset.projectId ?? ''}
                    onChange={(e) =>
                      patchAsset(activeAsset.id, { projectId: e.target.value || undefined })
                    }
                    className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    <option value="">Shared asset (all tracks)</option>
                    {data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title || 'Untitled track'}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Tags */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="inspector-asset-tags"
                    className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Tags (comma separated)
                  </label>
                  <Input
                    id="inspector-asset-tags"
                    value={inspectorTagsDraft}
                    onChange={(e) => {
                      setInspectorTagsDraft(e.target.value);
                      patchAsset(activeAsset.id, { tags: split(e.target.value) });
                    }}
                    placeholder="analog, 808, dry, stems"
                    className="h-8 bg-background text-xs"
                  />
                  {activeAsset.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {activeAsset.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-px text-[10px] text-foreground"
                        >
                          <span>#{tag}</span>
                          <button
                            type="button"
                            aria-label={`Remove tag ${tag}`}
                            onClick={() => {
                              const nextTags = activeAsset.tags.filter((t) => t !== tag);
                              patchAsset(activeAsset.id, { tags: nextTags });
                              setInspectorTagsDraft(nextTags.join(', '));
                            }}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <X className="size-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Location / Path & Source URL */}
                <div className="space-y-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="inspector-asset-path"
                      className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                    >
                      Location / Path
                    </label>
                    <Input
                      id="inspector-asset-path"
                      value={activeAsset.path ?? ''}
                      onChange={(e) =>
                        patchAsset(activeAsset.id, { path: e.target.value || undefined })
                      }
                      placeholder="/Samples/Drums/Kick_01.wav"
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="inspector-asset-source"
                        className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                      >
                        Source / Audio URL
                      </label>
                      {activeSourceUrl && (
                        <a
                          href={activeSourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-primary hover:underline"
                        >
                          <span>Open link</span>
                          <ExternalLink className="size-2.5" />
                        </a>
                      )}
                    </div>
                    <Input
                      id="inspector-asset-source"
                      value={activeAsset.source ?? ''}
                      onChange={(e) =>
                        patchAsset(activeAsset.id, { source: e.target.value || undefined })
                      }
                      placeholder="https://…"
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </div>

                  {activeAudioPreview && (
                    <div className="rounded-lg border border-primary/25 bg-background p-2">
                      <audio controls preload="metadata" src={activeAudioPreview} className="h-8 w-full" />
                    </div>
                  )}
                </div>

                {/* License */}
                <div className="space-y-1">
                  <label
                    htmlFor="inspector-asset-license"
                    className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    License
                  </label>
                  <Input
                    id="inspector-asset-license"
                    value={activeAsset.license ?? ''}
                    onChange={(e) =>
                      patchAsset(activeAsset.id, { license: e.target.value || undefined })
                    }
                    placeholder="Royalty-free, CC-BY, Original…"
                    className="h-8 bg-background text-xs"
                  />
                </div>

                {/* Patch / Chain Notes */}
                <div className="space-y-1">
                  <label
                    htmlFor="inspector-asset-notes"
                    className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Patch / Chain Notes
                  </label>
                  <textarea
                    id="inspector-asset-notes"
                    value={activeAsset.notes}
                    onChange={(e) => patchAsset(activeAsset.id, { notes: e.target.value })}
                    placeholder="Signal chain, oscillator settings, mic placement, key/BPM, routing notes…"
                    className="min-h-[140px] w-full resize-y rounded-md border border-border bg-background p-2.5 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary"
                  />
                </div>
              </div>

              {/* Two-step inline delete */}
              <div className="shrink-0 border-t border-border p-3">
                {confirmDeleteId === activeAsset.id ? (
                  <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
                    <p className="text-[11px] text-foreground">
                      Delete <span className="font-semibold">{activeAsset.title}</span> from the vault?
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 flex-1 text-xs"
                        onClick={() => removeAsset(activeAsset.id)}
                      >
                        Confirm delete
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full justify-start text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setConfirmDeleteId(activeAsset.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Delete asset</span>
                  </Button>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

export function MusicDashboardView({ navigateView }: WorkspaceViewProps) {
  const [data] = useMusicStore();
  const week = weekOf(isoDay());
  const unfinished = unfinishedMusicProjects(data);
  const minutes = completedMusicMinutes(data, week[0], week[6]);
  const stale = unfinished.filter((item) => !item.nextAction.trim());
  const releases = data.projects.filter((item) => item.status === 'Released').length;
  const gear = data.assets.filter((item) => item.type === 'Gear').length;
  const patches = data.assets.filter((item) => item.type === 'Patch').length;
  const hasReference = data.assets.some((item) => item.type === 'Reference');

  if (data.projects.length === 0 && data.practice.length === 0 && data.assets.length === 0) {
    return (
      <ViewShell title="Music overview" icon={Music2} subtitle="Track pipeline, practice minutes, references, and the next concrete production step.">
        <DashboardEmpty
          icon={Music2}
          title="The studio is empty"
          description="Start a track, log a practice session, or add a reference, and this overview will follow the work."
          action={
            <Button size="sm" onClick={() => navigateView('music-projects')}>
              Start a track
            </Button>
          }
        />
      </ViewShell>
    );
  }

  return (
    <ViewShell
      title="Music overview"
      icon={Gauge}
      subtitle="Production momentum, practice, repertoire, modular work, studio assets, and shipped music."
      bodyClassName="space-y-4 p-4"
    >
      <MetricRow className="xl:grid-cols-6">
        <Metric label="Active projects" value={unfinished.length} />
        <Metric label="Practice this week" value={`${minutes}m`} detail="Completed sessions" />
        <Metric
          label="Needs next action"
          value={stale.length}
          tone={stale.length ? 'warning' : 'default'}
          detail={stale.length ? stale.map((item) => item.title).join(', ') : 'All projects moving'}
        />
        <Metric label="Released" value={releases} />
        <Metric label="Gear" value={gear} />
        <Metric label="Saved patches" value={patches} />
      </MetricRow>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Panel title="Production pipeline" icon={Disc3}>
          <ul className="space-y-2">
            {MUSIC_PROJECT_STATUSES.filter((status) => status !== 'Archived').map((status) => {
              const count = data.projects.filter((item) => item.status === status).length;
              return (
                <li key={status} className="flex items-center gap-2 text-xs">
                  <span className="w-24 shrink-0">{status}</span>
                  <Progress
                    value={data.projects.length ? (count / data.projects.length) * 100 : 0}
                    aria-label={`${status}: ${count} project${count === 1 ? '' : 's'}`}
                    className="flex-1"
                  />
                  <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">{count}</span>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel title="System checks" icon={Gauge}>
          <HealthSummary
            allClear={`Every project has a next action, ${minutes} minutes practised this week, references captured.`}
            checks={[
              {
                okay: stale.length === 0,
                message: `${stale.length} project${stale.length === 1 ? '' : 's'} need a next action.`,
              },
              { okay: minutes > 0, message: 'No completed practice logged this week.' },
              { okay: hasReference, message: 'Add a production or listening reference.' },
            ]}
          />
        </Panel>
      </div>
    </ViewShell>
  );
}
