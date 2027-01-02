import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  AudioWaveform,
  Check,
  CheckSquare,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  FileAudio,
  FileText,
  Headphones,
  ListChecks,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { Button, Input, Progress, cn } from '@/ui';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

const SESSION_STATUSES = [
  'Sketch',
  'Arrangement',
  'Mixing',
  'Mastering',
  'Bounce Ready',
  'Released',
] as const;

type EditorMode = 'edit' | 'split' | 'preview';

interface MixCheckItem {
  id: string;
  text: string;
  done: boolean;
}

interface BounceArtifact {
  id: string;
  name: string;
  rev: string;
  format?: string;
  url?: string;
}

const STANDARD_MIX_CHECKLIST: readonly string[] = [
  'Gain staging & bus headroom verified (-6 dBFS pre-master)',
  'Low-end (<120 Hz) mono compatibility & phase checked',
  'Lead / vocal bus intelligibility across monitors & headphones',
  'Stereo image, panning balance & reverb tails cleaned',
  'Loudness-matched A/B against reference track',
  'True peak ceiling <= -1.0 dBTP & target LUFS hit',
  'Exported full mix, instrumental, acapella & grouped stems',
];

function parseJsonArray<T>(raw?: string): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function statusTone(status?: string): string {
  switch (status) {
    case 'Released':
      return 'bg-success/15 text-success border-success/30';
    case 'Bounce Ready':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'Arrangement':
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

function parseFinite(raw?: string): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Lightweight safe inline Markdown renderer (no dangerouslySetInnerHTML). */
function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[11px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token);
      if (linkMatch) {
        parts.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline underline-offset-2 hover:opacity-80"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        parts.push(token);
      }
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function MixNotesPreview({ source }: { source: string }) {
  if (!source.trim()) {
    return (
      <div className="flex h-full min-h-[200px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
        <FileText className="mb-1.5 size-5 opacity-60" />
        Write arrangement notes, bus chains, or mix moves in Markdown to preview live.
      </div>
    );
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInlineMarkdown(headingMatch[2]);
      if (level === 1) {
        blocks.push(
          <h2 key={blockKey++} className="mt-3.5 mb-1.5 border-b border-border/70 pb-1 text-base font-semibold text-foreground first:mt-0">
            {content}
          </h2>,
        );
      } else if (level === 2) {
        blocks.push(
          <h3 key={blockKey++} className="mt-3 mb-1 text-sm font-semibold text-foreground first:mt-0">
            {content}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={blockKey++} className="mt-2.5 mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-0">
            {content}
          </h4>,
        );
      }
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      let itemKey = 0;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*[-*]\s+/, '');
        items.push(
          <li key={itemKey++} className="ml-4 list-disc">
            {renderInlineMarkdown(raw)}
          </li>,
        );
        i++;
      }
      blocks.push(
        <ul key={blockKey++} className="my-1.5 space-y-1 text-xs leading-relaxed text-foreground">
          {items}
        </ul>,
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={blockKey++} className="my-1.5 text-xs leading-relaxed text-foreground/95">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="space-y-1">{blocks}</div>;
}

function LoudnessMeterSvg({ targetLufs, truePeak }: { targetLufs: number | null; truePeak: number | null }) {
  // Loudness scale: -24 LUFS (left) to 0 LUFS (right)
  const lufsMin = -24;
  const lufsMax = 0;
  const lufsNorm = targetLufs !== null ? clamp((targetLufs - lufsMin) / (lufsMax - lufsMin), 0, 1) : 0;
  const lufsBarW = Math.round(lufsNorm * 270);
  const lufsColor =
    targetLufs === null
      ? 'fill-muted-foreground/30'
      : targetLufs > -7
        ? 'fill-destructive'
        : targetLufs > -10
          ? 'fill-warning'
          : targetLufs >= -16
            ? 'fill-success'
            : 'fill-primary';

  // True Peak scale: -6 dBTP (left) to 0 dBTP (right)
  const tpMin = -6;
  const tpMax = 0;
  const tpNorm = truePeak !== null ? clamp((truePeak - tpMin) / (tpMax - tpMin), 0, 1) : 0;
  const tpBarW = Math.round(tpNorm * 270);
  const tpColor =
    truePeak === null
      ? 'fill-muted-foreground/30'
      : truePeak >= 0
        ? 'fill-destructive'
        : truePeak > -0.5
          ? 'fill-warning'
          : 'fill-success';

  // Reference tick positions on 270px bar starting at x=64
  const tickLufs14 = 64 + Math.round(((-14 - lufsMin) / (lufsMax - lufsMin)) * 270);
  const tickLufs9 = 64 + Math.round(((-9 - lufsMin) / (lufsMax - lufsMin)) * 270);
  const tickTpSafe = 64 + Math.round(((-1 - tpMin) / (tpMax - tpMin)) * 270);

  return (
    <svg
      viewBox="0 0 420 52"
      className="h-14 w-full"
      role="img"
      aria-label={`Loudness target ${targetLufs !== null ? `${targetLufs} LUFS` : 'unset'}, True Peak ${truePeak !== null ? `${truePeak} dBTP` : 'unset'}`}
    >
      {/* Integrated LUFS row */}
      <text x="0" y="15" className="fill-muted-foreground text-[9px] font-semibold" fontFamily="monospace">
        LUFS
      </text>
      <rect x="64" y="6" width="270" height="12" rx="3" className="fill-surface-2" />
      {targetLufs !== null && (
        <rect x="64" y="6" width={Math.max(4, lufsBarW)} height="12" rx="3" className={lufsColor} />
      )}
      <line x1={tickLufs14} y1="4" x2={tickLufs14} y2="20" className="stroke-foreground/45" strokeWidth="1" strokeDasharray="2 1" />
      <line x1={tickLufs9} y1="4" x2={tickLufs9} y2="20" className="stroke-warning/70" strokeWidth="1" strokeDasharray="2 1" />
      <text x="342" y="15" className="fill-foreground text-[10px] font-semibold" fontFamily="monospace">
        {targetLufs !== null ? `${targetLufs} LUFS` : '— LUFS'}
      </text>

      {/* True Peak Headroom row */}
      <text x="0" y="38" className="fill-muted-foreground text-[9px] font-semibold" fontFamily="monospace">
        HEADROOM
      </text>
      <rect x="64" y="29" width="270" height="12" rx="3" className="fill-surface-2" />
      {truePeak !== null && (
        <rect x="64" y="29" width={Math.max(4, tpBarW)} height="12" rx="3" className={tpColor} />
      )}
      <line x1={tickTpSafe} y1="27" x2={tickTpSafe} y2="43" className="stroke-success/80" strokeWidth="1.2" />
      <text x="342" y="38" className="fill-foreground text-[10px] font-semibold" fontFamily="monospace">
        {truePeak !== null ? `${truePeak} dBTP` : '— dBTP'}
      </text>

      {/* Scale legend */}
      <text x="64" y="50" className="fill-muted-foreground text-[8px]" fontFamily="monospace">
        -24 / -6
      </text>
      <text x={tickLufs14 - 10} y="50" className="fill-muted-foreground text-[8px]" fontFamily="monospace">
        -14
      </text>
      <text x={tickLufs9 - 6} y="50" className="fill-muted-foreground text-[8px]" fontFamily="monospace">
        -9
      </text>
      <text x="318" y="50" className="fill-muted-foreground text-[8px]" fontFamily="monospace">
        0 dB
      </text>
    </svg>
  );
}

/**
 * Interactive Full-Bleed Music Production & Mix Studio (`hobby-production`).
 * Zero popups, zero fake demo data, 100% persisted via HobbyKit `data.items`.
 */
export function MusicProductionStudioView({ kit, data, persist, laneBanner, navigateView }: BespokeKitViewProps) {
  const today = isoDate(new Date());

  // Surface all mixes and any pre-existing items stored in this kit
  const sessions = useMemo(
    () =>
      [...data.items].sort((a, b) =>
        (b.values.updated ?? b.createdAt).localeCompare(a.values.updated ?? a.createdAt),
      ),
    [data.items],
  );

  const [selectedId, setSelectedId] = useState<string | null>(() => sessions[0]?.id ?? null);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [editorMode, setEditorMode] = useState<EditorMode>('split');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedNotes, setCopiedNotes] = useState(false);

  // Inline checklist & bounce creator state
  const [newCheckText, setNewCheckText] = useState('');
  const [bounceName, setBounceName] = useState('');
  const [bounceRev, setBounceRev] = useState('v1');
  const [bounceFormat, setBounceFormat] = useState('');
  const [bounceUrl, setBounceUrl] = useState('');

  const activeSession = useMemo(() => {
    if (selectedId) {
      const found = sessions.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return sessions[0] ?? null;
  }, [sessions, selectedId]);

  const visibleSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      const st = s.values.status || 'Sketch';
      if (statusFilter !== 'All' && st !== statusFilter) return false;
      if (!q) return true;
      return [s.values.name, s.values.title, s.values.daw, s.values.key, s.values.reference, s.values.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [sessions, statusFilter, query]);

  const patchSession = (id: string, patch: Record<string, string>) => {
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === id
          ? {
              ...item,
              values: {
                ...item.values,
                ...patch,
                updated: today,
              },
            }
          : item,
      ),
    }));
  };

  const createSession = (rawTitle?: string) => {
    const name = (rawTitle ?? newTitle).trim();
    if (!name) return;
    const item: KitItem = {
      id: newKitId('item'),
      collection: 'mixes',
      values: {
        name,
        status: 'Sketch',
        targetLufs: '-14',
        truePeak: '-1.0',
        updated: today,
      },
      createdAt: new Date().toISOString(),
    };
    persist((cur) => ({ ...cur, items: [item, ...cur.items] }));
    setSelectedId(item.id);
    setNewTitle('');
    setConfirmDeleteId(null);
  };

  const deleteSession = (id: string) => {
    persist((cur) => ({ ...cur, items: cur.items.filter((item) => item.id !== id) }));
    if (selectedId === id) {
      const next = sessions.find((s) => s.id !== id);
      setSelectedId(next?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const checklist = useMemo(
    () => parseJsonArray<MixCheckItem>(activeSession?.values.checklistJson),
    [activeSession?.values.checklistJson],
  );

  const bounces = useMemo(
    () => parseJsonArray<BounceArtifact>(activeSession?.values.bouncesJson),
    [activeSession?.values.bouncesJson],
  );

  const addChecklistItem = () => {
    if (!activeSession || !newCheckText.trim()) return;
    const next: MixCheckItem[] = [
      ...checklist,
      { id: newKitId('item'), text: newCheckText.trim(), done: false },
    ];
    patchSession(activeSession.id, { checklistJson: JSON.stringify(next) });
    setNewCheckText('');
  };

  const loadStandardChecklist = () => {
    if (!activeSession) return;
    const next: MixCheckItem[] = STANDARD_MIX_CHECKLIST.map((text) => ({
      id: newKitId('item'),
      text,
      done: false,
    }));
    patchSession(activeSession.id, { checklistJson: JSON.stringify(next) });
  };

  const toggleChecklistItem = (cid: string) => {
    if (!activeSession) return;
    const next = checklist.map((c) => (c.id === cid ? { ...c, done: !c.done } : c));
    patchSession(activeSession.id, { checklistJson: JSON.stringify(next) });
  };

  const removeChecklistItem = (cid: string) => {
    if (!activeSession) return;
    patchSession(activeSession.id, {
      checklistJson: JSON.stringify(checklist.filter((c) => c.id !== cid)),
    });
  };

  const addBounce = () => {
    if (!activeSession || !bounceName.trim()) return;
    const next: BounceArtifact[] = [
      ...bounces,
      {
        id: newKitId('item'),
        name: bounceName.trim(),
        rev: bounceRev.trim() || 'v1',
        format: bounceFormat.trim() || undefined,
        url: bounceUrl.trim() || undefined,
      },
    ];
    patchSession(activeSession.id, { bouncesJson: JSON.stringify(next) });
    setBounceName('');
    setBounceRev(`v${next.length + 1}`);
    setBounceFormat('');
    setBounceUrl('');
  };

  const removeBounce = (bid: string) => {
    if (!activeSession) return;
    patchSession(activeSession.id, {
      bouncesJson: JSON.stringify(bounces.filter((b) => b.id !== bid)),
    });
  };

  const insertSnippet = (snippet: string) => {
    if (!activeSession) return;
    const cur = activeSession.values.notes ?? '';
    patchSession(activeSession.id, { notes: cur ? `${cur}\n\n${snippet}` : snippet });
  };

  const copySessionNotes = () => {
    if (!activeSession) return;
    const title = activeSession.values.name || activeSession.values.title || 'Mix Session';
    const text = `# ${title}\n\n${activeSession.values.notes ?? ''}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedNotes(true);
    window.setTimeout(() => setCopiedNotes(false), 1500);
  };

  const activeTitle = activeSession ? activeSession.values.name || activeSession.values.title || '' : '';
  const doneChecks = checklist.filter((c) => c.done).length;
  const checkPct = checklist.length > 0 ? Math.round((doneChecks / checklist.length) * 100) : 0;
  const targetLufsNum = parseFinite(activeSession?.values.targetLufs);
  const truePeakNum = parseFinite(activeSession?.values.truePeak);

  return (
    <div
      data-testid="music-production-studio-view"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {laneBanner && <div className="shrink-0 border-b border-border px-4 py-2">{laneBanner}</div>}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto sm:flex-row sm:overflow-hidden">
        {/* LEFT PANE: Mix / Production Sessions Tree */}
        <aside className="flex max-h-72 w-full shrink-0 flex-col border-b sm:max-h-none sm:w-64 sm:border-b-0 sm:border-r border-border bg-surface/30">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
            <div className="flex min-w-0 items-center gap-2">
              <AudioWaveform className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-foreground">Production Studio</span>
            </div>
            <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
              {sessions.length}
            </span>
          </div>

          <div className="border-b border-border/70 p-2.5">
            <div className="flex items-center gap-1.5">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    createSession();
                  }
                }}
                placeholder="+ New session / mix"
                aria-label="New production session or mix"
                className="h-7 bg-background text-xs"
              />
              <Button
                size="sm"
                className="h-7 shrink-0 px-2"
                disabled={!newTitle.trim()}
                onClick={() => createSession()}
                aria-label="Create mix session"
              >
                <Plus className="size-3.5" />
              </Button>
            </div>

            <div className="relative mt-2">
              <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter sessions…"
                aria-label="Filter production sessions"
                className="h-7 bg-background pl-7 text-xs"
              />
            </div>

            <div className="mt-2 flex flex-wrap gap-1">
              {(['All', ...SESSION_STATUSES] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                    statusFilter === st
                      ? 'bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:bg-surface hover:text-foreground',
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visibleSessions.length === 0 ? (
              <div className="px-2 py-8 text-center text-xs text-muted-foreground">
                {sessions.length === 0
                  ? 'Type a session name above and press Enter to open a mix sheet.'
                  : 'No sessions match filter.'}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleSessions.map((session) => {
                  const isSelected = activeSession?.id === session.id;
                  const title = session.values.name || session.values.title || 'Untitled session';
                  const st = session.values.status || 'Sketch';
                  const items = parseJsonArray<MixCheckItem>(session.values.checklistJson);
                  const done = items.filter((c) => c.done).length;
                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(session.id);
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
                        <span className="truncate text-xs font-medium">{title}</span>
                        {items.length > 0 && (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                            {done}/{items.length}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className={cn('rounded border px-1 py-px text-[10px] font-medium', statusTone(st))}>
                          {st}
                        </span>
                        {(session.values.bpm || session.values.key || session.values.daw) && (
                          <span className="truncate font-mono text-[10px] text-muted-foreground">
                            {[
                              session.values.bpm ? `${session.values.bpm} BPM` : '',
                              session.values.key,
                              session.values.daw,
                            ]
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

        {/* CENTER STUDIO CANVAS */}
        <main className="flex min-w-0 min-h-96 flex-1 flex-col overflow-hidden sm:min-h-0">
          {!activeSession ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-xl border border-border bg-surface/60 text-primary">
                <SlidersHorizontal className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">{kit.title}</h2>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Track DAW mix sessions, target LUFS &amp; true-peak headroom, arrangement notes, mix/master checklists, and bounce revisions directly on canvas.
              </p>
              <div className="mt-5 flex w-full max-w-md items-center gap-2">
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      createSession();
                    }
                  }}
                  placeholder="e.g. Track 04 — Vocal Mix & Master"
                  aria-label="First production session title"
                  className="h-9 bg-surface/40 text-sm"
                />
                <Button size="sm" className="h-9 shrink-0" disabled={!newTitle.trim()} onClick={() => createSession()}>
                  <Plus className="size-4" />
                  Create session
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Top Studio Transport / Status Bar */}
              <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
                <div className="inline-flex flex-wrap items-center rounded-md border border-border/80 bg-background p-0.5">
                  {SESSION_STATUSES.map((st) => {
                    const active = (activeSession.values.status ?? 'Sketch') === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => patchSession(activeSession.id, { status: st })}
                        className={cn(
                          'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                          active ? statusTone(st) : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {navigateView &&
                    kit.links?.map((link) => (
                      <Button
                        key={link.view}
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => navigateView(link.view)}
                      >
                        <span>{link.label}</span>
                        <ArrowUpRight className="size-3" />
                      </Button>
                    ))}

                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={copySessionNotes}>
                    {copiedNotes ? (
                      <Check className="size-3.5 text-success" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedNotes ? 'Copied' : 'Copy'}</span>
                  </Button>

                  {confirmDeleteId === activeSession.id ? (
                    <div className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5">
                      <button
                        type="button"
                        onClick={() => deleteSession(activeSession.id)}
                        className="text-[11px] font-semibold text-destructive hover:underline"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${activeTitle}`}
                      onClick={() => setConfirmDeleteId(activeSession.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Scrollable Mix Canvas */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <div className="mx-auto max-w-5xl space-y-5">
                  {/* Borderless Session Title + Reference Subtitle */}
                  <div className="space-y-1.5">
                    <input
                      aria-label="Session title"
                      value={activeTitle}
                      onChange={(e) => patchSession(activeSession.id, { name: e.target.value })}
                      placeholder="Untitled mix session"
                      className="w-full bg-transparent text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
                    />
                    <input
                      aria-label="Reference track or sonic target"
                      value={activeSession.values.reference ?? ''}
                      onChange={(e) => patchSession(activeSession.id, { reference: e.target.value })}
                      placeholder="Reference track, mix goal, or sonic direction…"
                      className="w-full bg-transparent text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
                    />
                  </div>

                  {/* Inline Loudness & Session Spec Strip */}
                  <section
                    aria-label="Loudness and session specifications"
                    className="space-y-3 rounded-xl border border-border bg-surface/30 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Volume2 className="size-4 text-primary" aria-hidden="true" />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          Loudness &amp; Session Spec
                        </h3>
                      </div>
                      <div className="flex items-center gap-1 text-[10px]">
                        <span className="text-muted-foreground">Presets:</span>
                        {(
                          [
                            { label: 'Streaming (-14 / -1.0)', lufs: '-14', tp: '-1.0' },
                            { label: 'Club (-9 / -0.5)', lufs: '-9', tp: '-0.5' },
                            { label: 'Apple (-16 / -1.0)', lufs: '-16', tp: '-1.0' },
                          ] as const
                        ).map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              patchSession(activeSession.id, {
                                targetLufs: preset.lufs,
                                truePeak: preset.tp,
                              })
                            }
                            className="rounded border border-border/70 bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      <label className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-1.5">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          BPM
                        </span>
                        <input
                          type="number"
                          min={20}
                          max={300}
                          aria-label="Session BPM"
                          value={activeSession.values.bpm ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { bpm: e.target.value })}
                          placeholder="128"
                          className="w-full bg-transparent font-mono text-sm font-semibold tabular-nums text-foreground outline-none placeholder:text-muted-foreground/40"
                        />
                      </label>

                      <label className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-1.5">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          Key
                        </span>
                        <input
                          aria-label="Session key"
                          value={activeSession.values.key ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { key: e.target.value })}
                          placeholder="D min"
                          className="w-full bg-transparent font-mono text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground/40"
                        />
                      </label>

                      <label className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-1.5">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          DAW
                        </span>
                        <input
                          aria-label="DAW"
                          value={activeSession.values.daw ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { daw: e.target.value })}
                          placeholder="Ableton / Logic"
                          className="w-full bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground/40"
                        />
                      </label>

                      <label className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-1.5">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          Target LUFS
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          aria-label="Target LUFS"
                          value={activeSession.values.targetLufs ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { targetLufs: e.target.value })}
                          placeholder="-14"
                          className="w-full bg-transparent font-mono text-sm font-semibold tabular-nums text-foreground outline-none placeholder:text-muted-foreground/40"
                        />
                      </label>

                      <label className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background px-2.5 py-1.5">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          True Peak dBTP
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          aria-label="True peak dBTP"
                          value={activeSession.values.truePeak ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { truePeak: e.target.value })}
                          placeholder="-1.0"
                          className="w-full bg-transparent font-mono text-sm font-semibold tabular-nums text-foreground outline-none placeholder:text-muted-foreground/40"
                        />
                      </label>
                    </div>

                    {/* Visual SVG Loudness & Headroom Bar */}
                    <div className="rounded-lg border border-border/70 bg-background/80 px-3 py-2">
                      <LoudnessMeterSvg targetLufs={targetLufsNum} truePeak={truePeakNum} />
                    </div>
                  </section>

                  {/* Live Mix & Arrangement Notes Markdown/Text Editor */}
                  <section className="overflow-hidden rounded-xl border border-border bg-surface/25">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/50 px-3 py-1.5 text-[11px]">
                      <div className="flex items-center gap-1">
                        <span className="mr-1 font-semibold text-foreground">Mix &amp; Arrangement Notes</span>
                        {editorMode !== 'preview' && (
                          <>
                            <button
                              type="button"
                              onClick={() => insertSnippet('## Arrangement\n- Intro (0:00)\n- Verse\n- Chorus')}
                              className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              + Arrangement
                            </button>
                            <button
                              type="button"
                              onClick={() => insertSnippet('## Bus Chain\n- Drums: \n- Bass: \n- Master: ')}
                              className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              + Bus Chain
                            </button>
                            <button
                              type="button"
                              onClick={() => insertSnippet('## Revision Notes\n- ')}
                              className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              + Revision
                            </button>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {(activeSession.values.notes ?? '').split(/\s+/).filter(Boolean).length} words
                        </span>
                        <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
                          {(
                            [
                              { id: 'edit', label: 'Edit', Icon: Pencil },
                              { id: 'split', label: 'Split', Icon: Columns2 },
                              { id: 'preview', label: 'Preview', Icon: Eye },
                            ] as const
                          ).map(({ id, label, Icon }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setEditorMode(id)}
                              className={cn(
                                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                                editorMode === id
                                  ? 'bg-primary/15 text-primary'
                                  : 'text-muted-foreground hover:text-foreground',
                              )}
                            >
                              <Icon className="size-3" />
                              <span>{label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div
                      className={cn(
                        'grid min-h-[240px]',
                        editorMode === 'split'
                          ? 'grid-cols-1 divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0'
                          : 'grid-cols-1',
                      )}
                    >
                      {editorMode !== 'preview' && (
                        <textarea
                          aria-label="Mix and arrangement notes"
                          value={activeSession.values.notes ?? ''}
                          onChange={(e) => patchSession(activeSession.id, { notes: e.target.value })}
                          placeholder="# Arrangement & Mix Notes\n\nTrack EQ cuts, bus compression, automation moves, stereo placement, and master chain tweaks…"
                          className="min-h-[240px] w-full resize-y bg-transparent p-4 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50"
                        />
                      )}
                      {editorMode !== 'edit' && (
                        <div className="min-h-[240px] overflow-y-auto bg-background/60 p-4">
                          <MixNotesPreview source={activeSession.values.notes ?? ''} />
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Interactive Mix & Master Checklist */}
                  <section className="space-y-3 rounded-xl border border-border bg-surface/30 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ListChecks className="size-4 text-primary" aria-hidden="true" />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          Mix &amp; Master Checklist
                        </h3>
                      </div>

                      {checklist.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">
                            {doneChecks}/{checklist.length} ({checkPct}%)
                          </span>
                          <Progress value={checkPct} className="h-1.5 w-24" />
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={loadStandardChecklist}
                        >
                          <Sparkles className="size-3.5 text-primary" />
                          Load standard mix checklist
                        </Button>
                      )}
                    </div>

                    {checklist.length > 0 && (
                      <div className="space-y-1">
                        {checklist.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => toggleChecklistItem(item.id)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              {item.done ? (
                                <CheckSquare className="size-4 shrink-0 text-success" />
                              ) : (
                                <Square className="size-4 shrink-0 text-muted-foreground" />
                              )}
                              <span
                                className={cn(
                                  'truncate',
                                  item.done ? 'line-through text-muted-foreground' : 'text-foreground',
                                )}
                              >
                                {item.text}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeChecklistItem(item.id)}
                              aria-label={`Remove check ${item.text}`}
                              className="rounded p-1 text-muted-foreground opacity-60 hover:text-destructive hover:opacity-100"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <Input
                        value={newCheckText}
                        onChange={(e) => setNewCheckText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addChecklistItem();
                          }
                        }}
                        placeholder="+ Add check (e.g. Check car speaker translation)…"
                        aria-label="Add mix checklist item"
                        className="h-8 bg-background text-xs"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 shrink-0"
                        disabled={!newCheckText.trim()}
                        onClick={addChecklistItem}
                      >
                        <Plus className="size-3.5" />
                        Add check
                      </Button>
                    </div>
                  </section>

                  {/* Inline Bounces & Stems Artifacts Strip */}
                  <section className="space-y-3 rounded-xl border border-border bg-surface/30 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileAudio className="size-4 text-primary" aria-hidden="true" />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          Bounces &amp; Stems ({bounces.length})
                        </h3>
                      </div>
                    </div>

                    {bounces.length > 0 && (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {bounces.map((b) => {
                          const extUrl = safeExternalUrl(b.url);
                          const canPlay = isAudioPreviewUrl(b.url);
                          return (
                            <div
                              key={b.id}
                              className="flex flex-col gap-2 rounded-lg border border-border/80 bg-background p-3 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-medium text-foreground">{b.name}</span>
                                    <span className="shrink-0 rounded bg-primary/15 px-1.5 py-px font-mono text-[10px] font-semibold text-primary">
                                      {b.rev}
                                    </span>
                                  </div>
                                  {b.format && (
                                    <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                                      {b.format}
                                    </div>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {extUrl && (
                                    <a
                                      href={extUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      aria-label={`Open ${b.name}`}
                                      className="rounded p-1 text-primary hover:bg-primary/10"
                                    >
                                      <ExternalLink className="size-3.5" />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => removeBounce(b.id)}
                                    aria-label={`Remove bounce ${b.name}`}
                                    className="rounded p-1 text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              </div>

                              {canPlay && b.url && (
                                <div className="flex items-center gap-2 rounded-md border border-primary/20 bg-surface/40 px-2 py-1">
                                  <Headphones className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                                  <audio controls preload="metadata" src={b.url.trim()} className="h-7 w-full" />
                                </div>
                              )}

                              {b.url && !canPlay && !extUrl && (
                                <div className="truncate font-mono text-[10px] text-muted-foreground">
                                  {b.url}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Inline add bounce bar */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.4fr)_76px_minmax(0,1.1fr)_minmax(0,1.5fr)_auto]">
                      <Input
                        value={bounceName}
                        onChange={(e) => setBounceName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addBounce();
                          }
                        }}
                        placeholder="Bounce / stem name…"
                        aria-label="Bounce or stem name"
                        className="h-8 bg-background text-xs"
                      />
                      <Input
                        value={bounceRev}
                        onChange={(e) => setBounceRev(e.target.value)}
                        placeholder="v1"
                        aria-label="Version or revision"
                        className="h-8 bg-background font-mono text-xs"
                      />
                      <Input
                        value={bounceFormat}
                        onChange={(e) => setBounceFormat(e.target.value)}
                        placeholder="-14 LUFS · 24-bit WAV"
                        aria-label="LUFS or format"
                        className="h-8 bg-background font-mono text-xs"
                      />
                      <Input
                        value={bounceUrl}
                        onChange={(e) => setBounceUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addBounce();
                          }
                        }}
                        placeholder="https://…/mix.mp3 or local path"
                        aria-label="Bounce URL or path"
                        className="h-8 bg-background font-mono text-xs"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8"
                        disabled={!bounceName.trim()}
                        onClick={addBounce}
                      >
                        <Plus className="size-3.5" />
                        Add
                      </Button>
                    </div>
                  </section>
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
