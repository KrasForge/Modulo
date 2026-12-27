import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  Code2,
  Columns2,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  FolderGit2,
  Link2,
  ListChecks,
  Package,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Button, Input, Progress, cn } from '@/ui';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

interface DomainPreset {
  title: string;
  subtitle: string;
  icon: typeof FileCode2;
  planNoun: string;
  placeholderTitle: string;
  planKinds: readonly string[];
  planStatuses: readonly string[];
  artifactNoun: string;
  artifactKinds: readonly string[];
}

const PRESETS: Record<string, DomainPreset> = {
  'hobby-full-stack': {
    title: 'Software Specs & Plans',
    subtitle: 'Write architecture specs, ADRs, API contracts, checklists, and release artifacts directly on canvas.',
    icon: FileCode2,
    planNoun: 'Spec',
    placeholderTitle: 'e.g. Event pipeline v2 RFC',
    planKinds: ['Architecture Spec', 'ADR / RFC', 'API Contract', 'Migration Plan', 'Release Plan'],
    planStatuses: ['Draft', 'In Review', 'Approved', 'Implemented', 'Superseded'],
    artifactNoun: 'Artifact',
    artifactKinds: ['Diagram', 'Schema / OpenAPI', 'Benchmark', 'Release Bundle', 'Postmortem'],
  },
  'hobby-low-level': {
    title: 'Systems Specs & Benchmarks',
    subtitle: 'Low-level design records, memory & ISA specs, live benchmark deltas, and trace artifacts.',
    icon: Cpu,
    planNoun: 'Design Record',
    placeholderTitle: 'e.g. Lock-free ring buffer layout',
    planKinds: ['Kernel / Runtime Spec', 'Memory Layout', 'Compiler / ISA Note', 'Optimization Plan'],
    planStatuses: ['Draft', 'Prototyping', 'Verified', 'Shipped'],
    artifactNoun: 'Trace / Artifact',
    artifactKinds: ['Perf / Flamegraph', 'Benchmark Run', 'Disassembly', 'Memory Profile', 'Binary Artifact'],
  },
  'hobby-security-research': {
    title: 'Security Research & PoCs',
    subtitle: 'Threat models, vulnerability findings, runnable PoC canvases, and evidence artifacts.',
    icon: ShieldAlert,
    planNoun: 'Finding / Spec',
    placeholderTitle: 'e.g. Parser bounds check bypass',
    planKinds: ['Threat Model', 'Vulnerability Note', 'Fuzzing Plan', 'Mitigation Spec'],
    planStatuses: ['Exploring', 'Reproduced', 'Reported', 'Mitigated', 'Disclosed'],
    artifactNoun: 'Evidence / PoC',
    artifactKinds: ['PoC Exploit', 'Crash Trace', 'Fuzz Harness', 'Advisory Draft', 'Patch Diff'],
  },
};

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Info'] as const;
type Severity = (typeof SEVERITIES)[number];

const POC_LANGS = ['bash', 'python', 'rust', 'c', 'http', 'solidity', 'text'] as const;

type EditorMode = 'edit' | 'split' | 'preview';

interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface BenchmarkRow {
  id: string;
  metric: string;
  baseline: number;
  current: number;
  unit: string;
  lowerIsBetter: boolean;
}

interface AttachedArtifact {
  id: string;
  name: string;
  kind: string;
  metric?: string;
  url?: string;
}

function parseJsonArray<T>(raw?: string): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function computeBenchmarkDeltaPct(row: BenchmarkRow): {
  pctChange: number;
  improved: boolean;
  label: string;
} {
  if (!Number.isFinite(row.baseline) || row.baseline === 0) {
    return { pctChange: 0, improved: true, label: '—' };
  }
  const pctChange = ((row.current - row.baseline) / Math.abs(row.baseline)) * 100;
  const improved = row.lowerIsBetter ? row.current <= row.baseline : row.current >= row.baseline;
  const sign = pctChange > 0 ? '+' : '';
  return {
    pctChange,
    improved,
    label: `${sign}${pctChange.toFixed(1)}%`,
  };
}

function statusTone(status?: string): string {
  switch (status) {
    case 'Implemented':
    case 'Shipped':
    case 'Verified':
    case 'Approved':
    case 'Mitigated':
    case 'Disclosed':
      return 'bg-success/15 text-success border-success/30';
    case 'In Review':
    case 'Prototyping':
    case 'Reproduced':
    case 'Reported':
      return 'bg-primary/15 text-primary border-primary/30';
    default:
      return 'bg-surface-2 text-muted-foreground border-border';
  }
}

function severityTone(severity?: string): string {
  switch (severity) {
    case 'Critical':
      return 'bg-destructive/15 text-destructive border-destructive/30';
    case 'High':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'Medium':
      return 'bg-primary/15 text-primary border-primary/30';
    default:
      return 'bg-surface-2 text-muted-foreground border-border';
  }
}

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

/** Lightweight, safe React Markdown renderer (no dangerouslySetInnerHTML). */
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

function MarkdownPreview({ source }: { source: string }) {
  if (!source.trim()) {
    return (
      <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
        <FileText className="mb-1.5 size-5 opacity-60" />
        Start writing Markdown to see the live formatted specification.
      </div>
    );
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push(
        <div key={blockKey++} className="my-2 overflow-hidden rounded-lg border border-border bg-surface/70">
          {lang && (
            <div className="border-b border-border/70 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              {lang}
            </div>
          )}
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInlineMarkdown(headingMatch[2]);
      if (level === 1) {
        blocks.push(
          <h2 key={blockKey++} className="mt-4 mb-2 border-b border-border/70 pb-1 text-base font-semibold text-foreground first:mt-0">
            {content}
          </h2>,
        );
      } else if (level === 2) {
        blocks.push(
          <h3 key={blockKey++} className="mt-3.5 mb-1.5 text-sm font-semibold text-foreground first:mt-0">
            {content}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={blockKey++} className="mt-3 mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-0">
            {content}
          </h4>,
        );
      }
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={blockKey++}
          className="my-2 border-l-2 border-primary/50 bg-surface/40 px-3 py-1.5 text-xs italic text-muted-foreground"
        >
          {renderInlineMarkdown(quoteLines.join(' '))}
        </blockquote>,
      );
      continue;
    }

    // Checklist / Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      let itemKey = 0;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*[-*]\s+/, '');
        const checkMatch = /^\[( |x|X)\]\s+(.*)$/.exec(raw);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === 'x';
          items.push(
            <li key={itemKey++} className="flex items-start gap-2 list-none">
              {checked ? (
                <CheckSquare className="mt-0.5 size-3.5 shrink-0 text-success" />
              ) : (
                <Square className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className={cn(checked && 'line-through text-muted-foreground')}>
                {renderInlineMarkdown(checkMatch[2])}
              </span>
            </li>,
          );
        } else {
          items.push(
            <li key={itemKey++} className="ml-4 list-disc">
              {renderInlineMarkdown(raw)}
            </li>,
          );
        }
        i++;
      }
      blocks.push(
        <ul key={blockKey++} className="my-2 space-y-1 text-xs leading-relaxed text-foreground">
          {items}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      let itemKey = 0;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(
          <li key={itemKey++} className="ml-4 list-decimal">
            {renderInlineMarkdown(raw)}
          </li>,
        );
        i++;
      }
      blocks.push(
        <ol key={blockKey++} className="my-2 space-y-1 text-xs leading-relaxed text-foreground">
          {items}
        </ol>,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !lines[i].startsWith('> ') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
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

/**
 * Interactive Full-Bleed Split-Pane Engineering Spec, Benchmark & Security Studio.
 * Replaces generic CRUD modals with direct on-canvas editing:
 * - Left: Spec/Record Tree with instant inline creation & status filter
 * - Center: Borderless title + inline metadata + Edit/Split/Preview live Markdown studio
 * - Domain modules:
 *   - Full-Stack: Interactive Acceptance / Rollout Checklist
 *   - Low-Level Systems: Live Benchmark Comparison Table + SVG Delta Bar Chart
 *   - Security Research: Severity Selector + Runnable PoC Code Canvas
 * - Bottom Strip: Inline Attached Artifacts (schemas, flamegraphs, diagrams, PoCs, PRs)
 */
export function SoftwareSpecsView({ kit, data, persist, laneBanner }: BespokeKitViewProps) {
  const preset = PRESETS[kit.id] ?? PRESETS['hobby-full-stack'];
  const HeaderIcon = preset.icon;
  const today = isoDate(new Date());

  const specs = useMemo(
    () =>
      data.items
        .filter((item) => item.collection !== 'artifacts')
        .sort((a, b) => (b.values.updated ?? b.createdAt).localeCompare(a.values.updated ?? a.createdAt)),
    [data.items],
  );

  // Preserve any pre-existing standalone artifacts from earlier versions
  const legacyArtifacts = useMemo(
    () =>
      data.items
        .filter((item) => item.collection === 'artifacts')
        .sort((a, b) => (b.values.date ?? b.createdAt).localeCompare(a.values.date ?? a.createdAt)),
    [data.items],
  );

  const [selectedId, setSelectedId] = useState<string | null>(() => specs[0]?.id ?? null);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [mode, setMode] = useState<EditorMode>('split');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'spec' | 'poc' | null>(null);

  // Inline sub-form states
  const [newCheckText, setNewCheckText] = useState('');
  const [benchMetric, setBenchMetric] = useState('');
  const [benchBase, setBenchBase] = useState('');
  const [benchCurr, setBenchCurr] = useState('');
  const [benchUnit, setBenchUnit] = useState('ms');
  const [benchLowerBetter, setBenchLowerBetter] = useState(true);

  const [artName, setArtName] = useState('');
  const [artKind, setArtKind] = useState<string>(preset.artifactKinds[0]);
  const [artMetric, setArtMetric] = useState('');
  const [artUrl, setArtUrl] = useState('');

  // Keep selectedId valid when switching kits or deleting
  useEffect(() => {
    setArtKind(preset.artifactKinds[0]);
    setStatusFilter('All');
    setConfirmDeleteId(null);
  }, [kit.id, preset.artifactKinds]);

  const activeSpec = useMemo(() => {
    if (selectedId) {
      const found = specs.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return specs[0] ?? null;
  }, [specs, selectedId]);

  const visibleSpecs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return specs.filter((s) => {
      if (statusFilter !== 'All' && s.values.status !== statusFilter) return false;
      if (!q) return true;
      return [s.values.name, s.values.title, s.values.kind, s.values.repo, s.values.summary, s.values.body]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [specs, statusFilter, query]);

  const patchSpec = (id: string, patch: Record<string, string>) => {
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

  const createSpec = (rawTitle?: string) => {
    const name = (rawTitle ?? newTitle).trim();
    if (!name) return;
    const item: KitItem = {
      id: newKitId('item'),
      collection: 'specs',
      values: {
        name,
        kind: preset.planKinds[0],
        status: preset.planStatuses[0],
        revision: 'v1',
        updated: today,
        ...(kit.id === 'hobby-security-research' ? { severity: 'Medium', pocLang: 'bash' } : {}),
      },
      createdAt: new Date().toISOString(),
    };
    persist((cur) => ({ ...cur, items: [item, ...cur.items] }));
    setSelectedId(item.id);
    setNewTitle('');
    setConfirmDeleteId(null);
  };

  const deleteItem = (id: string) => {
    persist((cur) => ({ ...cur, items: cur.items.filter((item) => item.id !== id) }));
    if (selectedId === id) {
      const next = specs.find((s) => s.id !== id);
      setSelectedId(next?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const copyText = (text: string, which: 'spec' | 'poc') => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(which);
    window.setTimeout(() => setCopiedKey((cur) => (cur === which ? null : cur)), 1500);
  };

  const insertSnippet = (snippet: string) => {
    if (!activeSpec) return;
    const cur = activeSpec.values.body ?? '';
    const next = cur ? `${cur}\n\n${snippet}` : snippet;
    patchSpec(activeSpec.id, { body: next });
  };

  // Parsed structured domain data for active spec
  const checklist = useMemo(
    () => parseJsonArray<ChecklistItem>(activeSpec?.values.checklistJson),
    [activeSpec?.values.checklistJson],
  );
  const benchmarks = useMemo(
    () => parseJsonArray<BenchmarkRow>(activeSpec?.values.benchmarksJson),
    [activeSpec?.values.benchmarksJson],
  );
  const attachedArtifacts = useMemo(
    () => parseJsonArray<AttachedArtifact>(activeSpec?.values.artifactsJson),
    [activeSpec?.values.artifactsJson],
  );

  const addChecklistItem = () => {
    if (!activeSpec || !newCheckText.trim()) return;
    const next: ChecklistItem[] = [
      ...checklist,
      { id: newKitId('item'), text: newCheckText.trim(), done: false },
    ];
    patchSpec(activeSpec.id, { checklistJson: JSON.stringify(next) });
    setNewCheckText('');
  };

  const toggleChecklistItem = (cid: string) => {
    if (!activeSpec) return;
    const next = checklist.map((c) => (c.id === cid ? { ...c, done: !c.done } : c));
    patchSpec(activeSpec.id, { checklistJson: JSON.stringify(next) });
  };

  const removeChecklistItem = (cid: string) => {
    if (!activeSpec) return;
    const next = checklist.filter((c) => c.id !== cid);
    patchSpec(activeSpec.id, { checklistJson: JSON.stringify(next) });
  };

  const addBenchmarkRow = () => {
    if (!activeSpec || !benchMetric.trim()) return;
    const baseline = Number(benchBase);
    const current = Number(benchCurr);
    if (!Number.isFinite(baseline) || !Number.isFinite(current)) return;
    const next: BenchmarkRow[] = [
      ...benchmarks,
      {
        id: newKitId('item'),
        metric: benchMetric.trim(),
        baseline,
        current,
        unit: benchUnit.trim() || 'ms',
        lowerIsBetter: benchLowerBetter,
      },
    ];
    patchSpec(activeSpec.id, { benchmarksJson: JSON.stringify(next) });
    setBenchMetric('');
    setBenchBase('');
    setBenchCurr('');
  };

  const removeBenchmarkRow = (bid: string) => {
    if (!activeSpec) return;
    patchSpec(activeSpec.id, {
      benchmarksJson: JSON.stringify(benchmarks.filter((b) => b.id !== bid)),
    });
  };

  const addAttachedArtifact = () => {
    if (!activeSpec || !artName.trim()) return;
    const next: AttachedArtifact[] = [
      ...attachedArtifacts,
      {
        id: newKitId('item'),
        name: artName.trim(),
        kind: artKind,
        metric: artMetric.trim() || undefined,
        url: artUrl.trim() || undefined,
      },
    ];
    patchSpec(activeSpec.id, { artifactsJson: JSON.stringify(next) });
    setArtName('');
    setArtMetric('');
    setArtUrl('');
  };

  const removeAttachedArtifact = (aid: string) => {
    if (!activeSpec) return;
    patchSpec(activeSpec.id, {
      artifactsJson: JSON.stringify(attachedArtifacts.filter((a) => a.id !== aid)),
    });
  };

  const activeTitle = activeSpec ? activeSpec.values.name || activeSpec.values.title || '' : '';
  const activeUrl = safeExternalUrl(activeSpec?.values.url);
  const doneChecks = checklist.filter((c) => c.done).length;
  const checkPct = checklist.length > 0 ? Math.round((doneChecks / checklist.length) * 100) : 0;

  return (
    <div
      data-testid={`software-specs-view-${kit.id}`}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {laneBanner && <div className="shrink-0 border-b border-border px-4 py-2">{laneBanner}</div>}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT PANE: Document Tree & Inline Creator */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface/30">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
            <div className="flex min-w-0 items-center gap-2">
              <HeaderIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-foreground">{preset.title}</span>
            </div>
            <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
              {specs.length}
            </span>
          </div>

          {/* Instant inline creation */}
          <div className="border-b border-border/70 p-2.5">
            <div className="flex items-center gap-1.5">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    createSpec();
                  }
                }}
                placeholder={`New ${preset.planNoun.toLowerCase()}…`}
                aria-label={`New ${preset.planNoun}`}
                className="h-7 bg-background text-xs"
              />
              <Button
                size="sm"
                className="h-7 shrink-0 px-2"
                disabled={!newTitle.trim()}
                onClick={() => createSpec()}
                aria-label={`Create ${preset.planNoun}`}
              >
                <Plus className="size-3.5" />
              </Button>
            </div>

            {/* Search + compact status pills */}
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter documents…"
                aria-label="Filter documents"
                className="h-7 bg-background pl-7 text-xs"
              />
            </div>

            <div className="mt-2 flex flex-wrap gap-1">
              {['All', ...preset.planStatuses].map((st) => (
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

          {/* Spec list */}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visibleSpecs.length === 0 ? (
              <div className="px-2 py-8 text-center text-xs text-muted-foreground">
                {specs.length === 0
                  ? `Type a name above to start your first ${preset.planNoun.toLowerCase()}.`
                  : 'No documents match filter.'}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleSpecs.map((spec) => {
                  const isSelected = activeSpec?.id === spec.id;
                  const title = spec.values.name || spec.values.title || 'Untitled';
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(spec.id);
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
                        {spec.values.revision && (
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {spec.values.revision}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={cn(
                            'rounded border px-1 py-px text-[10px] font-medium',
                            statusTone(spec.values.status),
                          )}
                        >
                          {spec.values.status || preset.planStatuses[0]}
                        </span>
                        {kit.id === 'hobby-security-research' && spec.values.severity && (
                          <span
                            className={cn(
                              'rounded border px-1 py-px text-[10px] font-medium',
                              severityTone(spec.values.severity),
                            )}
                          >
                            {spec.values.severity}
                          </span>
                        )}
                        {spec.values.kind && (
                          <span className="truncate text-[10px] text-muted-foreground">
                            {spec.values.kind}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Standalone artifacts saved previously (kept accessible, never hidden) */}
            {legacyArtifacts.length > 0 && (
              <div className="mt-4 border-t border-border/70 pt-2.5">
                <div className="mb-1.5 flex items-center gap-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Package className="size-3" />
                  <span>Standalone Artifacts ({legacyArtifacts.length})</span>
                </div>
                <div className="space-y-1">
                  {legacyArtifacts.map((art) => {
                    const url = safeExternalUrl(art.values.url);
                    return (
                      <div
                        key={art.id}
                        className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">
                            {art.values.name || 'Artifact'}
                          </div>
                          <div className="truncate text-[10px] text-muted-foreground">
                            {[art.values.kind, art.values.metric].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {url && (
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${art.values.name || 'artifact'}`}
                              className="rounded p-1 text-muted-foreground hover:text-primary"
                            >
                              <ExternalLink className="size-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteItem(art.id)}
                            aria-label={`Delete ${art.values.name || 'artifact'}`}
                            className="rounded p-1 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* CENTER/MAIN STUDIO CANVAS */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!activeSpec ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-xl border border-border bg-surface/60 text-primary">
                <HeaderIcon className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">{preset.title}</h2>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">{preset.subtitle}</p>
              <div className="mt-5 flex w-full max-w-md items-center gap-2">
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      createSpec();
                    }
                  }}
                  placeholder={preset.placeholderTitle}
                  aria-label="First document title"
                  className="h-9 bg-surface/40 text-sm"
                />
                <Button size="sm" className="h-9 shrink-0" disabled={!newTitle.trim()} onClick={() => createSpec()}>
                  <Plus className="size-4" />
                  Create {preset.planNoun}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Studio Property & Mode Bar */}
              <div className="flex h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {/* Inline Kind Selector */}
                  <select
                    aria-label="Document type"
                    value={activeSpec.values.kind ?? preset.planKinds[0]}
                    onChange={(e) => patchSpec(activeSpec.id, { kind: e.target.value })}
                    className="h-7 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary"
                  >
                    {preset.planKinds.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>

                  {/* Inline Status Pills */}
                  <div className="inline-flex items-center rounded-md border border-border/80 bg-background p-0.5">
                    {preset.planStatuses.map((st) => {
                      const active = (activeSpec.values.status ?? preset.planStatuses[0]) === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => patchSpec(activeSpec.id, { status: st })}
                          className={cn(
                            'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                            active
                              ? statusTone(st)
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>

                  {/* Revision inline input */}
                  <input
                    aria-label="Revision"
                    value={activeSpec.values.revision ?? ''}
                    onChange={(e) => patchSpec(activeSpec.id, { revision: e.target.value })}
                    placeholder="v1"
                    className="h-7 w-16 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus:border-primary"
                  />

                  {/* Security Severity Pills */}
                  {kit.id === 'hobby-security-research' && (
                    <div className="inline-flex items-center rounded-md border border-border/80 bg-background p-0.5">
                      {SEVERITIES.map((sev: Severity) => {
                        const active = (activeSpec.values.severity ?? 'Medium') === sev;
                        return (
                          <button
                            key={sev}
                            type="button"
                            onClick={() => patchSpec(activeSpec.id, { severity: sev })}
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors',
                              active
                                ? severityTone(sev)
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {sev}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Right: View mode switcher + Copy + Inline Delete */}
                <div className="flex items-center gap-1.5">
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
                        onClick={() => setMode(id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                          mode === id
                            ? 'bg-primary/15 text-primary'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Icon className="size-3" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() =>
                      copyText(
                        `# ${activeTitle}\n\n${activeSpec.values.summary ? `> ${activeSpec.values.summary}\n\n` : ''}${activeSpec.values.body ?? ''}`,
                        'spec',
                      )
                    }
                  >
                    {copiedKey === 'spec' ? (
                      <Check className="size-3.5 text-success" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedKey === 'spec' ? 'Copied' : 'Copy'}</span>
                  </Button>

                  {confirmDeleteId === activeSpec.id ? (
                    <div className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5">
                      <button
                        type="button"
                        onClick={() => deleteItem(activeSpec.id)}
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
                      onClick={() => setConfirmDeleteId(activeSpec.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Scrollable Live Document Studio */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <div className="mx-auto max-w-5xl space-y-5">
                  {/* Borderless Document Title + Metadata Row */}
                  <div className="space-y-2">
                    <input
                      aria-label="Document title"
                      value={activeTitle}
                      onChange={(e) => patchSpec(activeSpec.id, { name: e.target.value })}
                      placeholder="Untitled specification"
                      className="w-full bg-transparent text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
                    />
                    <input
                      aria-label="Summary"
                      value={activeSpec.values.summary ?? ''}
                      onChange={(e) => patchSpec(activeSpec.id, { summary: e.target.value })}
                      placeholder="One-line goal, scope, or decision summary…"
                      className="w-full bg-transparent text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
                    />

                    {/* Inline Repo + Doc/PR URL strip */}
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                      <label className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-surface/40 px-2 py-1">
                        <FolderGit2 className="size-3.5 text-muted-foreground" />
                        <input
                          aria-label="Repository or branch"
                          value={activeSpec.values.repo ?? ''}
                          onChange={(e) => patchSpec(activeSpec.id, { repo: e.target.value })}
                          placeholder="owner/repo @ branch"
                          className="w-44 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                        />
                      </label>

                      <label className="inline-flex min-w-[220px] flex-1 items-center gap-1.5 rounded-md border border-border/80 bg-surface/40 px-2 py-1">
                        <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                        <input
                          aria-label="External PR or design URL"
                          value={activeSpec.values.url ?? ''}
                          onChange={(e) => patchSpec(activeSpec.id, { url: e.target.value })}
                          placeholder="https://github.com/… or RFC link"
                          className="w-full bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                        />
                        {activeUrl && (
                          <a
                            href={activeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 text-primary hover:opacity-80"
                            aria-label="Open external link"
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                        )}
                      </label>

                      {activeSpec.values.updated && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          Updated {activeSpec.values.updated}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live Markdown Editor / Split / Preview */}
                  <section className="overflow-hidden rounded-xl border border-border bg-surface/25">
                    {mode !== 'preview' && (
                      <div className="flex items-center justify-between border-b border-border/70 bg-surface/50 px-3 py-1.5 text-[11px]">
                        <div className="flex items-center gap-1">
                          <span className="mr-1 font-medium text-muted-foreground">Markdown</span>
                          <button
                            type="button"
                            onClick={() => insertSnippet('## Architecture\n- ')}
                            className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Section
                          </button>
                          <button
                            type="button"
                            onClick={() => insertSnippet('```ts\n// snippet\n```')}
                            className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Code
                          </button>
                          <button
                            type="button"
                            onClick={() => insertSnippet('- [ ] First step\n- [ ] Verify edge cases')}
                            className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Checklist
                          </button>
                        </div>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {(activeSpec.values.body ?? '').split(/\s+/).filter(Boolean).length} words
                        </span>
                      </div>
                    )}

                    <div
                      className={cn(
                        'grid min-h-[300px]',
                        mode === 'split' ? 'grid-cols-1 divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0' : 'grid-cols-1',
                      )}
                    >
                      {mode !== 'preview' && (
                        <textarea
                          aria-label="Specification Markdown"
                          value={activeSpec.values.body ?? ''}
                          onChange={(e) => patchSpec(activeSpec.id, { body: e.target.value })}
                          placeholder={`# Context & Goals\n\nDescribe architecture, interfaces, constraints, invariants, and rollout plan…`}
                          className="min-h-[300px] w-full resize-y bg-transparent p-4 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50"
                        />
                      )}
                      {mode !== 'edit' && (
                        <div className="min-h-[300px] overflow-y-auto bg-background/60 p-4">
                          <MarkdownPreview source={activeSpec.values.body ?? ''} />
                        </div>
                      )}
                    </div>
                  </section>

                  {/* DOMAIN MODULE 1: Full-Stack Acceptance & Rollout Checklist */}
                  {kit.id === 'hobby-full-stack' && (
                    <section className="space-y-3 rounded-xl border border-border bg-surface/30 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ListChecks className="size-4 text-primary" />
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                            Acceptance &amp; Rollout Checklist
                          </h3>
                        </div>
                        {checklist.length > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {doneChecks}/{checklist.length} ({checkPct}%)
                            </span>
                            <Progress value={checkPct} className="h-1.5 w-24" />
                          </div>
                        )}
                      </div>

                      {checklist.length > 0 && (
                        <div className="space-y-1">
                          {checklist.map((item) => (
                            <div
                              key={item.id}
                              className="group flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1.5 text-xs"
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
                                aria-label={`Remove criterion ${item.text}`}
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
                          placeholder="Add acceptance criterion or migration gate…"
                          aria-label="New acceptance criterion"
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
                          Add
                        </Button>
                      </div>
                    </section>
                  )}

                  {/* DOMAIN MODULE 2: Low-Level Benchmark Delta Table + Live SVG Comparison Bars */}
                  {kit.id === 'hobby-low-level' && (
                    <section className="space-y-3 rounded-xl border border-border bg-surface/30 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BarChart3 className="size-4 text-primary" />
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                            Benchmark Delta Comparison
                          </h3>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {benchmarks.length} metric{benchmarks.length === 1 ? '' : 's'}
                        </span>
                      </div>

                      {benchmarks.length > 0 && (
                        <div className="space-y-2.5">
                          {benchmarks.map((row) => {
                            const delta = computeBenchmarkDeltaPct(row);
                            const maxVal = Math.max(Math.abs(row.baseline), Math.abs(row.current), 0.0001);
                            const basePct = Math.max(2, Math.round((Math.abs(row.baseline) / maxVal) * 100));
                            const currPct = Math.max(2, Math.round((Math.abs(row.current) / maxVal) * 100));
                            return (
                              <div
                                key={row.id}
                                className="rounded-lg border border-border/70 bg-background/80 p-3 text-xs"
                              >
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-foreground">{row.metric}</span>
                                    <span className="font-mono text-[10px] text-muted-foreground">
                                      ({row.lowerIsBetter ? 'lower is better' : 'higher is better'})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={cn(
                                        'rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                                        delta.improved
                                          ? 'bg-success/15 text-success'
                                          : 'bg-destructive/15 text-destructive',
                                      )}
                                    >
                                      {delta.label}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeBenchmarkRow(row.id)}
                                      aria-label={`Remove benchmark ${row.metric}`}
                                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {/* Live SVG Baseline vs Current bar comparison */}
                                <svg
                                  viewBox="0 0 400 34"
                                  className="h-9 w-full"
                                  role="img"
                                  aria-label={`${row.metric}: baseline ${row.baseline} ${row.unit}, current ${row.current} ${row.unit}`}
                                >
                                  <text x="0" y="11" className="fill-muted-foreground text-[9px]" fontFamily="monospace">
                                    Base
                                  </text>
                                  <rect
                                    x="36"
                                    y="3"
                                    width={(basePct / 100) * 280}
                                    height="10"
                                    rx="3"
                                    className="fill-muted-foreground/35"
                                  />
                                  <text x="322" y="11" className="fill-muted-foreground text-[9px]" fontFamily="monospace">
                                    {row.baseline} {row.unit}
                                  </text>

                                  <text x="0" y="28" className="fill-foreground text-[9px]" fontFamily="monospace">
                                    Curr
                                  </text>
                                  <rect
                                    x="36"
                                    y="20"
                                    width={(currPct / 100) * 280}
                                    height="10"
                                    rx="3"
                                    className={delta.improved ? 'fill-success' : 'fill-destructive'}
                                  />
                                  <text x="322" y="28" className="fill-foreground text-[9px] font-semibold" fontFamily="monospace">
                                    {row.current} {row.unit}
                                  </text>
                                </svg>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Inline add benchmark row */}
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,2fr)_88px_88px_72px_auto_auto]">
                        <Input
                          value={benchMetric}
                          onChange={(e) => setBenchMetric(e.target.value)}
                          placeholder="Metric (e.g. p99 latency)"
                          aria-label="Benchmark metric"
                          className="h-8 bg-background text-xs"
                        />
                        <Input
                          type="number"
                          step="any"
                          value={benchBase}
                          onChange={(e) => setBenchBase(e.target.value)}
                          placeholder="Baseline"
                          aria-label="Baseline value"
                          className="h-8 bg-background font-mono text-xs"
                        />
                        <Input
                          type="number"
                          step="any"
                          value={benchCurr}
                          onChange={(e) => setBenchCurr(e.target.value)}
                          placeholder="Current"
                          aria-label="Current value"
                          className="h-8 bg-background font-mono text-xs"
                        />
                        <Input
                          value={benchUnit}
                          onChange={(e) => setBenchUnit(e.target.value)}
                          placeholder="ms"
                          aria-label="Unit"
                          className="h-8 bg-background font-mono text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setBenchLowerBetter((v) => !v)}
                          className="h-8 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                          title="Toggle whether lower or higher numbers are better"
                        >
                          {benchLowerBetter ? '↓ Lower' : '↑ Higher'}
                        </button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-8"
                          disabled={!benchMetric.trim() || benchBase === '' || benchCurr === ''}
                          onClick={addBenchmarkRow}
                        >
                          <Plus className="size-3.5" />
                          Add
                        </Button>
                      </div>
                    </section>
                  )}

                  {/* DOMAIN MODULE 3: Security Research PoC / Reproduction Canvas */}
                  {kit.id === 'hobby-security-research' && (
                    <section className="overflow-hidden rounded-xl border border-border bg-surface/30">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/50 px-3.5 py-2">
                        <div className="flex items-center gap-2">
                          <Terminal className="size-4 text-primary" />
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                            PoC / Reproduction Canvas
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="PoC language"
                            value={activeSpec.values.pocLang ?? 'bash'}
                            onChange={(e) => patchSpec(activeSpec.id, { pocLang: e.target.value })}
                            className="h-6 rounded border border-border bg-background px-1.5 font-mono text-[11px] text-foreground outline-none"
                          >
                            {POC_LANGS.map((lang) => (
                              <option key={lang} value={lang}>
                                {lang}
                              </option>
                            ))}
                          </select>
                          <input
                            aria-label="Affected target or version"
                            value={activeSpec.values.target ?? ''}
                            onChange={(e) => patchSpec(activeSpec.id, { target: e.target.value })}
                            placeholder="Target / version"
                            className="h-6 w-36 rounded border border-border bg-background px-2 font-mono text-[11px] text-foreground outline-none"
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => copyText(activeSpec.values.pocCode ?? '', 'poc')}
                          >
                            {copiedKey === 'poc' ? (
                              <Check className="size-3 text-success" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                            <span>{copiedKey === 'poc' ? 'Copied' : 'Copy PoC'}</span>
                          </Button>
                        </div>
                      </div>
                      <textarea
                        aria-label="PoC reproduction script"
                        value={activeSpec.values.pocCode ?? ''}
                        onChange={(e) => patchSpec(activeSpec.id, { pocCode: e.target.value })}
                        placeholder="# Paste minimal reproducer, curl request, harness command, or crash payload…"
                        className="min-h-[160px] w-full resize-y bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50"
                      />
                    </section>
                  )}

                  {/* ATTACHED ARTIFACTS STRIP (all domains) */}
                  <section className="space-y-3 rounded-xl border border-border bg-surface/30 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Code2 className="size-4 text-primary" />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          Attached {preset.artifactNoun}s ({attachedArtifacts.length})
                        </h3>
                      </div>
                    </div>

                    {attachedArtifacts.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {attachedArtifacts.map((art) => {
                          const url = safeExternalUrl(art.url);
                          return (
                            <div
                              key={art.id}
                              className="flex flex-col justify-between gap-1.5 rounded-lg border border-border/80 bg-background p-2.5 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-foreground">{art.name}</div>
                                  <div className="text-[10px] text-muted-foreground">{art.kind}</div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeAttachedArtifact(art.id)}
                                  aria-label={`Remove artifact ${art.name}`}
                                  className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                {art.metric ? (
                                  <span className="truncate font-mono text-muted-foreground">{art.metric}</span>
                                ) : (
                                  <span />
                                )}
                                {url ? (
                                  <a
                                    href={url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
                                  >
                                    <span>Open</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                ) : art.url ? (
                                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                                    {art.url}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Inline attach bar */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.5fr)_140px_120px_minmax(0,1.5fr)_auto]">
                      <Input
                        value={artName}
                        onChange={(e) => setArtName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addAttachedArtifact();
                          }
                        }}
                        placeholder={`Attach ${preset.artifactNoun.toLowerCase()} name…`}
                        aria-label="Artifact name"
                        className="h-8 bg-background text-xs"
                      />
                      <select
                        aria-label="Artifact kind"
                        value={artKind}
                        onChange={(e) => setArtKind(e.target.value)}
                        className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                      >
                        {preset.artifactKinds.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <Input
                        value={artMetric}
                        onChange={(e) => setArtMetric(e.target.value)}
                        placeholder="Hash / metric"
                        aria-label="Artifact metric or digest"
                        className="h-8 bg-background font-mono text-xs"
                      />
                      <Input
                        value={artUrl}
                        onChange={(e) => setArtUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addAttachedArtifact();
                          }
                        }}
                        placeholder="https://… or path"
                        aria-label="Artifact URL or path"
                        className="h-8 bg-background font-mono text-xs"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8"
                        disabled={!artName.trim()}
                        onClick={addAttachedArtifact}
                      >
                        <Plus className="size-3.5" />
                        Attach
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
