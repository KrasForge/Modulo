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
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Button, Input, Progress, cn } from '@/ui';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';
import { SPEC_TEMPLATES, type SpecTemplate } from './engineeringParsers';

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
    subtitle: 'Architecture specs, ADRs, API contracts, acceptance checklists, and release artifacts.',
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
    subtitle: 'Low-level design records, memory & ISA specs, benchmark deltas, and trace artifacts.',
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
    subtitle: 'Threat models, vulnerability findings, PoC reproducers, and evidence artifacts.',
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

function statusDot(status?: string): string {
  switch (status) {
    case 'Implemented':
    case 'Shipped':
    case 'Verified':
    case 'Approved':
    case 'Mitigated':
    case 'Disclosed':
      return 'bg-success';
    case 'In Review':
    case 'Prototyping':
    case 'Reproduced':
    case 'Reported':
      return 'bg-primary';
    default:
      return 'bg-muted-foreground/50';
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
          className="rounded bg-surface-2 px-1 py-0.5 font-mono text-xs text-foreground"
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
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-md border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
        <FileText className="mb-1.5 size-5 opacity-60" />
        Start writing Markdown or pick a starter template above.
      </div>
    );
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <div key={blockKey++} className="my-2.5 overflow-hidden rounded-md border border-border bg-surface/60">
          {lang && (
            <div className="border-b border-border/70 px-3 py-1 font-mono text-[11px] text-muted-foreground">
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
          <h4 key={blockKey++} className="mt-3 mb-1 text-xs font-semibold text-muted-foreground first:mt-0">
            {content}
          </h4>,
        );
      }
      i++;
      continue;
    }

    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={blockKey++}
          className="my-2 border-l-2 border-primary/50 bg-surface/40 px-3 py-1.5 text-sm italic text-muted-foreground"
        >
          {renderInlineMarkdown(quoteLines.join(' '))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      let itemKey = 0;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*[-*]\s+/, '');
        const checkMatch = /^\[( |x|X)\]\s+(.*)$/.exec(raw);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === 'x';
          items.push(
            <li key={itemKey++} className="flex list-none items-start gap-2">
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
        <ul key={blockKey++} className="my-2 space-y-1 text-sm leading-relaxed text-foreground">
          {items}
        </ul>,
      );
      continue;
    }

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
        <ol key={blockKey++} className="my-2 space-y-1 text-sm leading-relaxed text-foreground">
          {items}
        </ol>,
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
      <p key={blockKey++} className="my-2 text-sm leading-relaxed text-foreground/95">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="space-y-1">{blocks}</div>;
}

export function SoftwareSpecsView({ kit, data, persist, laneBanner }: BespokeKitViewProps) {
  const preset = PRESETS[kit.id] ?? PRESETS['hobby-full-stack'];
  const templates = SPEC_TEMPLATES[kit.id] ?? SPEC_TEMPLATES['hobby-full-stack'];
  const HeaderIcon = preset.icon;
  const today = isoDate(new Date());

  const specs = useMemo(
    () =>
      data.items
        .filter((item) => item.collection !== 'artifacts')
        .sort((a, b) => (b.values.updated ?? b.createdAt).localeCompare(a.values.updated ?? a.createdAt)),
    [data.items],
  );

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

  const createSpec = (rawTitle?: string, template?: SpecTemplate) => {
    const name = (rawTitle ?? newTitle).trim();
    if (!name) return;
    const item: KitItem = {
      id: newKitId('item'),
      collection: 'specs',
      values: {
        name,
        kind: template?.kind ?? preset.planKinds[0],
        status: preset.planStatuses[0],
        revision: 'v1',
        summary: template?.summary ?? '',
        body: template?.body ?? '',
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

  const applyTemplate = (template: SpecTemplate) => {
    if (!activeSpec) {
      createSpec(template.label, template);
      return;
    }
    patchSpec(activeSpec.id, {
      kind: template.kind,
      summary: activeSpec.values.summary || template.summary,
      body: activeSpec.values.body ? `${activeSpec.values.body}\n\n${template.body}` : template.body,
    });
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
    patchSpec(activeSpec.id, { body: cur ? `${cur}\n\n${snippet}` : snippet });
  };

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
    patchSpec(activeSpec.id, {
      checklistJson: JSON.stringify(checklist.map((c) => (c.id === cid ? { ...c, done: !c.done } : c))),
    });
  };

  const removeChecklistItem = (cid: string) => {
    if (!activeSpec) return;
    patchSpec(activeSpec.id, {
      checklistJson: JSON.stringify(checklist.filter((c) => c.id !== cid)),
    });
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

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto sm:flex-row sm:overflow-hidden">
        {/* LEFT RAIL (`w-60`): Slim document list */}
        <aside className="flex max-h-72 w-full shrink-0 flex-col border-b sm:max-h-none sm:w-60 sm:border-b-0 sm:border-r border-border bg-surface/25">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
            <div className="flex min-w-0 items-center gap-2">
              <HeaderIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-foreground">{preset.title}</span>
            </div>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{specs.length}</span>
          </div>

          <div className="space-y-2 border-b border-border/70 p-2.5">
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
                className="h-8 bg-background text-xs"
              />
              <Button
                size="sm"
                className="h-8 shrink-0 px-2"
                disabled={!newTitle.trim()}
                onClick={() => createSpec()}
                aria-label={`Create ${preset.planNoun}`}
              >
                <Plus className="size-3.5" />
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter…"
                  aria-label="Filter documents"
                  className="h-7 bg-background pl-7 text-xs"
                />
              </div>
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-7 max-w-24 rounded-md border border-border bg-background px-1.5 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="All">All</option>
                {preset.planStatuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visibleSpecs.length === 0 ? (
              <div className="px-2 py-8 text-center text-xs text-muted-foreground">
                {specs.length === 0
                  ? `Create your first ${preset.planNoun.toLowerCase()} above.`
                  : 'No documents match.'}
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
                        'flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors',
                        isSelected
                          ? 'bg-primary/10 text-foreground'
                          : 'text-foreground/85 hover:bg-surface',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={cn('size-1.5 shrink-0 rounded-full', statusDot(spec.values.status))}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">{title}</span>
                        {spec.values.revision && (
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {spec.values.revision}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 pl-3.5 text-[11px] text-muted-foreground">
                        <span className="truncate">{spec.values.status || preset.planStatuses[0]}</span>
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
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {legacyArtifacts.length > 0 && (
              <div className="mt-4 border-t border-border/70 pt-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground">
                  <Package className="size-3.5" />
                  <span>Saved artifacts ({legacyArtifacts.length})</span>
                </div>
                <div className="space-y-1">
                  {legacyArtifacts.map((art) => {
                    const url = safeExternalUrl(art.values.url);
                    return (
                      <div
                        key={art.id}
                        className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">
                            {art.values.name || 'Artifact'}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">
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

        {/* MAIN DOCUMENT STUDIO */}
        <main className="flex min-w-0 min-h-96 flex-1 flex-col overflow-hidden sm:min-h-0">
          {!activeSpec ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <HeaderIcon className="mb-3 size-7 text-muted-foreground" />
              <h2 className="text-base font-semibold text-foreground">{preset.title}</h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">{preset.subtitle}</p>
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
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <span className="text-xs text-muted-foreground">Or start from a template:</span>
                {templates.map((tpl) => (
                  <Button
                    key={tpl.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => createSpec(tpl.label, tpl)}
                  >
                    <Sparkles className="size-3" />
                    {tpl.label}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Calm Single-Row Document Toolbar */}
              <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/30 px-5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <select
                    aria-label="Document type"
                    value={activeSpec.values.kind ?? preset.planKinds[0]}
                    onChange={(e) => patchSpec(activeSpec.id, { kind: e.target.value })}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary"
                  >
                    {preset.planKinds.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Document status"
                    value={activeSpec.values.status ?? preset.planStatuses[0]}
                    onChange={(e) => patchSpec(activeSpec.id, { status: e.target.value })}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary"
                  >
                    {preset.planStatuses.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  <input
                    aria-label="Revision"
                    value={activeSpec.values.revision ?? ''}
                    onChange={(e) => patchSpec(activeSpec.id, { revision: e.target.value })}
                    placeholder="v1"
                    className="h-8 w-16 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus:border-primary"
                  />

                  {kit.id === 'hobby-security-research' && (
                    <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
                      {SEVERITIES.map((sev: Severity) => {
                        const active = (activeSpec.values.severity ?? 'Medium') === sev;
                        return (
                          <button
                            key={sev}
                            type="button"
                            onClick={() => patchSpec(activeSpec.id, { severity: sev })}
                            className={cn(
                              'rounded px-2 py-0.5 text-xs font-medium transition-colors',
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

                <div className="flex shrink-0 items-center gap-1.5">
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
                          'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                          mode === id
                            ? 'bg-surface-2 text-foreground'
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
                    className="h-8 px-2.5 text-xs"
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
                    <div className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1">
                      <button
                        type="button"
                        onClick={() => deleteItem(activeSpec.id)}
                        className="text-xs font-medium text-destructive hover:underline"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${activeTitle}`}
                      onClick={() => setConfirmDeleteId(activeSpec.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Scrollable Primary Document Stage */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <div className="mx-auto max-w-5xl space-y-6">
                  {/* Title, Summary & Links */}
                  <div className="space-y-2.5">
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
                      className="w-full bg-transparent text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
                    />

                    <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs">
                      <label className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface/30 px-2.5 py-1.5">
                        <FolderGit2 className="size-3.5 text-muted-foreground" />
                        <input
                          aria-label="Repository or branch"
                          value={activeSpec.values.repo ?? ''}
                          onChange={(e) => patchSpec(activeSpec.id, { repo: e.target.value })}
                          placeholder="owner/repo @ branch"
                          className="w-44 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                        />
                      </label>

                      <label className="inline-flex min-w-[220px] flex-1 items-center gap-1.5 rounded-md border border-border bg-surface/30 px-2.5 py-1.5">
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
                        <span className="font-mono text-xs text-muted-foreground">
                          Updated {activeSpec.values.updated}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Quick Template Bar when body is empty */}
                  {!(activeSpec.values.body ?? '').trim() && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/25 px-3.5 py-2.5 text-xs">
                      <span className="text-muted-foreground">Insert template:</span>
                      {templates.map((tpl) => (
                        <Button
                          key={tpl.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1.5 text-xs"
                          onClick={() => applyTemplate(tpl)}
                        >
                          <Sparkles className="size-3" />
                          {tpl.label}
                        </Button>
                      ))}
                    </div>
                  )}

                  {/* Live Markdown Studio */}
                  <section className="overflow-hidden rounded-lg border border-border bg-surface/20">
                    {mode !== 'preview' && (
                      <div className="flex items-center justify-between border-b border-border/70 bg-surface/40 px-3 py-1.5 text-xs">
                        <div className="flex items-center gap-1">
                          <span className="mr-1.5 font-medium text-muted-foreground">Markdown</span>
                          <button
                            type="button"
                            onClick={() => insertSnippet('## Architecture\n- ')}
                            className="rounded px-2 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Section
                          </button>
                          <button
                            type="button"
                            onClick={() => insertSnippet('```ts\n// snippet\n```')}
                            className="rounded px-2 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Code
                          </button>
                          <button
                            type="button"
                            onClick={() => insertSnippet('- [ ] First step\n- [ ] Verify edge cases')}
                            className="rounded px-2 py-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            + Checklist
                          </button>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
                          {(activeSpec.values.body ?? '').split(/\s+/).filter(Boolean).length} words
                        </span>
                      </div>
                    )}

                    <div
                      className={cn(
                        'grid min-h-[320px]',
                        mode === 'split'
                          ? 'grid-cols-1 divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0'
                          : 'grid-cols-1',
                      )}
                    >
                      {mode !== 'preview' && (
                        <textarea
                          aria-label="Specification Markdown"
                          value={activeSpec.values.body ?? ''}
                          onChange={(e) => patchSpec(activeSpec.id, { body: e.target.value })}
                          placeholder="# Context & Goals\n\nDescribe architecture, interfaces, constraints, invariants, and rollout plan…"
                          className="min-h-[320px] w-full resize-y bg-transparent p-4 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50"
                        />
                      )}
                      {mode !== 'edit' && (
                        <div className="min-h-[320px] overflow-y-auto bg-background/70 p-4">
                          <MarkdownPreview source={activeSpec.values.body ?? ''} />
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Full-Stack: Acceptance & Rollout Checklist */}
                  {kit.id === 'hobby-full-stack' && (
                    <section className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ListChecks className="size-4 text-primary" />
                          <h3 className="text-sm font-medium text-foreground">
                            Acceptance &amp; rollout checklist
                          </h3>
                        </div>
                        {checklist.length > 0 && (
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {doneChecks}/{checklist.length} ({checkPct}%)
                            </span>
                            <Progress value={checkPct} className="h-1.5 w-24" />
                          </div>
                        )}
                      </div>

                      {checklist.length > 0 && (
                        <div className="divide-y divide-border/60 rounded-md border border-border bg-background">
                          {checklist.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                            >
                              <button
                                type="button"
                                onClick={() => toggleChecklistItem(item.id)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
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
                                className="rounded p-1 text-muted-foreground hover:text-destructive"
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
                          variant="outline"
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

                  {/* Low-Level: Benchmark Delta Table + Comparison Bars */}
                  {kit.id === 'hobby-low-level' && (
                    <section className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BarChart3 className="size-4 text-primary" />
                          <h3 className="text-sm font-medium text-foreground">
                            Benchmark deltas
                          </h3>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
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
                                className="rounded-md border border-border bg-background p-3 text-xs"
                              >
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-foreground">{row.metric}</span>
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      ({row.lowerIsBetter ? 'lower is better' : 'higher is better'})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={cn(
                                        'rounded px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums',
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
                                    rx="2"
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
                                    rx="2"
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
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                          title="Toggle whether lower or higher numbers are better"
                        >
                          {benchLowerBetter ? '↓ Lower' : '↑ Higher'}
                        </button>
                        <Button
                          size="sm"
                          variant="outline"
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

                  {/* Security Research: PoC / Reproduction Canvas */}
                  {kit.id === 'hobby-security-research' && (
                    <section className="overflow-hidden rounded-lg border border-border bg-surface/25">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/40 px-4 py-2">
                        <div className="flex items-center gap-2">
                          <Terminal className="size-4 text-primary" />
                          <h3 className="text-sm font-medium text-foreground">
                            PoC / reproducer
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="PoC language"
                            value={activeSpec.values.pocLang ?? 'bash'}
                            onChange={(e) => patchSpec(activeSpec.id, { pocLang: e.target.value })}
                            className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none"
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
                            className="h-7 w-36 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none"
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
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

                  {/* Attached Artifacts */}
                  <section className="space-y-3 rounded-lg border border-border bg-surface/25 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Code2 className="size-4 text-primary" />
                        <h3 className="text-sm font-medium text-foreground">
                          Attached {preset.artifactNoun.toLowerCase()}s ({attachedArtifacts.length})
                        </h3>
                      </div>
                    </div>

                    {attachedArtifacts.length > 0 && (
                      <div className="divide-y divide-border/60 rounded-md border border-border bg-background">
                        {attachedArtifacts.map((art) => {
                          const url = safeExternalUrl(art.url);
                          return (
                            <div
                              key={art.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="truncate font-medium text-foreground">{art.name}</span>
                                <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                  {art.kind}
                                </span>
                                {art.metric && (
                                  <span className="font-mono text-muted-foreground">{art.metric}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {url ? (
                                  <a
                                    href={url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                  >
                                    <span>Open</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                ) : art.url ? (
                                  <span className="font-mono text-muted-foreground">{art.url}</span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => removeAttachedArtifact(art.id)}
                                  aria-label={`Remove artifact ${art.name}`}
                                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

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
                        variant="outline"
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
