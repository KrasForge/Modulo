import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Eye,
  FileText,
  FileUp,
  FolderGit2,
  ListTree,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { ENCLAVES } from '../../praxis/enclaves';
import { praxisApi, type TaskEnclave } from '../../praxis/praxisApi';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { taskRef, useTaskRuns } from '../../praxis/taskRuns';
import type { WorkspaceViewProps } from '../plugins/types';
import { useServerWorkspaceStore } from '../useWorkspaceStore';
import { syncCompletedSpecPlan } from './swePlanImport';
import { useSwe } from './useSwe';
import {
  SWE_SPECS_STORE_KEY,
  buildSpecPlanInputs,
  buildSpecPlanPrompt,
  defaultSpecRepo,
  effectiveSpecRepo,
  emptySweSpecsData,
  extractSpecMeta,
  isValidSweRepo,
  newSpecId,
  parseSweSpecsData,
  type ImportedSpec,
} from './sweSpecs';

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('`')) {
      parts.push(
        <code key={key++} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-xs text-foreground">
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      parts.push(
        <strong key={key++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    }
    last = regex.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function SpecMarkdownPreview({ source }: { source: string }) {
  if (!source.trim()) {
    return (
      <div className="rounded-md border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
        Empty specification. Switch to Edit or import a Markdown file.
      </div>
    );
  }
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        code.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <div key={key++} className="my-2.5 overflow-hidden rounded-md border border-border bg-surface/50">
          {lang && <div className="border-b border-border/70 px-3 py-1 font-mono text-[11px] text-muted-foreground">{lang}</div>}
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
            <code>{code.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const lvl = heading[1].length;
      const content = renderInline(heading[2]);
      if (lvl === 1) {
        blocks.push(<h2 key={key++} className="mt-4 mb-2 border-b border-border/70 pb-1 text-base font-semibold text-foreground first:mt-0">{content}</h2>);
      } else if (lvl === 2) {
        blocks.push(<h3 key={key++} className="mt-3.5 mb-1.5 text-sm font-semibold text-foreground first:mt-0">{content}</h3>);
      } else {
        blocks.push(<h4 key={key++} className="mt-3 mb-1 text-xs font-semibold text-muted-foreground first:mt-0">{content}</h4>);
      }
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      let k = 0;
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(<li key={k++} className="ml-4 list-disc">{renderInline(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>);
        i++;
      }
      blocks.push(<ul key={key++} className="my-2 space-y-1 text-sm leading-relaxed text-foreground">{items}</ul>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(<p key={key++} className="my-2 text-sm leading-relaxed text-foreground/95">{renderInline(para.join(' '))}</p>);
  }
  return <div className="space-y-1">{blocks}</div>;
}

export function SweSpecsView({ navigateView }: Partial<WorkspaceViewProps> = {}) {
  const { choice, choose, reload } = useSwe();
  const { runs } = useTaskRuns();
  const [data, setData] = useServerWorkspaceStore(
    'swe-specs',
    'specs',
    'modulo.workspace.swe-specs',
    emptySweSpecsData(),
    parseSweSpecsData,
    SWE_SPECS_STORE_KEY,
    'Engineering Specs',
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const syncingProcesses = useRef<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [dragOver, setDragOver] = useState(false);
  const [importError, setImportError] = useState('');
  const [planSyncingId, setPlanSyncingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const specs = useMemo(
    () => [...data.specs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [data.specs],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return specs;
    return specs.filter((s) =>
      [s.title, s.fileName, s.repo, s.content].filter(Boolean).join(' ').toLowerCase().includes(q),
    );
  }, [specs, query]);

  const selected = useMemo(() => {
    if (selectedId) {
      const exact = specs.find((s) => s.id === selectedId);
      if (exact) return exact;
    }
    return filtered[0] ?? specs[0] ?? null;
  }, [specs, filtered, selectedId]);

  const importFiles = async (files: FileList | File[]) => {
    setImportError('');
    const list = [...files];
    if (!list.length) return;
    const created: ImportedSpec[] = [];
    for (const file of list) {
      if (file.size > 2 * 1024 * 1024) {
        setImportError(`${file.name} exceeds the 2 MB limit.`);
        continue;
      }
      try {
        const text = await file.text();
        const meta = extractSpecMeta(text, file.name);
        const now = new Date().toISOString();
        const resolvedRepo =
          meta.repo ||
          (isValidSweRepo(choice.repo) ? choice.repo.trim() : defaultSpecRepo(meta.title, file.name));
        created.push({
          id: newSpecId(),
          title: meta.title,
          fileName: file.name,
          repo: resolvedRepo,
          enclave: choice.enclave,
          content: text,
          importedAt: now,
          updatedAt: now,
        });
      } catch {
        setImportError(`Could not read ${file.name}.`);
      }
    }
    if (created.length > 0) {
      setData((cur) => ({ ...cur, specs: [...created, ...cur.specs] }));
      setSelectedId(created[0].id);
      setMode('preview');
      setConfirmDeleteId(null);
      if (!isValidSweRepo(choice.repo)) {
        choose({ enclave: created[0].enclave, repo: created[0].repo, release: '' });
      }
    }
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void importFiles(e.target.files);
    e.target.value = '';
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) void importFiles(e.dataTransfer.files);
  };

  const createBlankSpec = () => {
    const now = new Date().toISOString();
    const id = newSpecId();
    const resolvedRepo = isValidSweRepo(choice.repo)
      ? choice.repo.trim()
      : defaultSpecRepo('feature-spec', id.slice(0, 8));
    const spec: ImportedSpec = {
      id,
      title: 'Untitled specification',
      repo: resolvedRepo,
      enclave: choice.enclave,
      content: '# Feature Specification\n\n## Goals\n\n- \n\n## Requirements\n\n- \n',
      importedAt: now,
      updatedAt: now,
    };
    setData((cur) => ({ ...cur, specs: [spec, ...cur.specs] }));
    setSelectedId(spec.id);
    setMode('edit');
    setConfirmDeleteId(null);
    if (!isValidSweRepo(choice.repo)) {
      choose({ enclave: spec.enclave, repo: resolvedRepo, release: '' });
    }
  };

  const patchSpec = (id: string, patch: Partial<ImportedSpec>) => {
    const now = new Date().toISOString();
    setData((cur) => ({
      ...cur,
      specs: cur.specs.map((item) =>
        item.id === id ? { ...item, ...patch, updatedAt: now } : item,
      ),
    }));
  };

  const removeSpec = (id: string) => {
    setData((cur) => ({ ...cur, specs: cur.specs.filter((item) => item.id !== id) }));
    if (selectedId === id) setSelectedId(null);
    setConfirmDeleteId(null);
  };

  const selectedMeta = useMemo(
    () => (selected ? extractSpecMeta(selected.content, selected.fileName || selected.title) : null),
    [selected],
  );

  // Automatically point the Plan tab at an active spec run and materialize any completed spec plan into Plan (`swe-scope`).
  useEffect(() => {
    for (const spec of specs) {
      const run = runs.get(taskRef('spec', spec.id));
      if (!run) continue;
      const targetRepo = effectiveSpecRepo(spec, choice.repo);
      if (run.active) {
        if (choice.repo !== targetRepo || choice.enclave !== spec.enclave) {
          choose({ enclave: spec.enclave, repo: targetRepo, release: '' });
        }
        continue;
      }
      if (spec.planProcessId === run.processId || syncingProcesses.current.has(run.processId)) continue;
      syncingProcesses.current.add(run.processId);
      setPlanSyncingId(spec.id);
      void (async () => {
        try {
          const view = await praxisApi.inspect(run.processId);
          const stdout = view.result?.outcome?.stdout?.trim() ?? '';
          if (view.state !== 'completed' || !stdout) return;
          const result = await syncCompletedSpecPlan({
            processId: run.processId,
            stdout,
            enclave: spec.enclave,
            targetRepo,
            fallbackTitle: spec.title,
          });
          if (result.packageCount > 0) {
            const now = new Date().toISOString();
            setData((cur) => ({
              ...cur,
              specs: cur.specs.map((item) =>
                item.id === spec.id
                  ? {
                      ...item,
                      repo: isValidSweRepo(item.repo) ? item.repo : targetRepo,
                      planProcessId: run.processId,
                      planRepo: targetRepo,
                      planPackageCount: result.packageCount,
                      planAppliedAt: now,
                    }
                  : item,
              ),
            }));
            choose({ enclave: spec.enclave, repo: targetRepo, release: '' });
            reload();
          }
        } catch (err) {
          syncingProcesses.current.delete(run.processId);
          setImportError(err instanceof Error ? err.message : 'Could not write generated plan into the Plan tab.');
        } finally {
          setPlanSyncingId((cur) => (cur === spec.id ? null : cur));
        }
      })();
    }
  }, [specs, runs, choice.repo, choice.enclave, choose, reload, setData]);

  const openInPlan = (spec: ImportedSpec) => {
    const targetRepo = spec.planRepo || effectiveSpecRepo(spec, choice.repo);
    choose({ enclave: spec.enclave, repo: targetRepo, release: '' });
    reload();
    navigateView?.('swe-scope');
  };

  return (
    <div
      data-testid="swe-specs-view"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={cn(
        'flex h-full min-h-0 flex-1 overflow-hidden bg-background',
        dragOver && 'ring-2 ring-inset ring-primary',
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        aria-label="Import Markdown spec file"
        className="sr-only"
        onChange={onFileChange}
      />

      {/* LEFT RAIL (`w-72`): Spec List + Import Markdown */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-border bg-surface/25">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-foreground">Specs</span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{specs.length}</span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>Import .md</span>
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="New Markdown spec"
              title="New Markdown spec"
              className="h-7 w-7"
              onClick={createBlankSpec}
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div className="border-b border-border/70 p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter specs…"
              aria-label="Filter specs"
              className="h-8 bg-background pl-8 text-xs"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted-foreground">
              {specs.length === 0
                ? 'Import a .md file or drop one here to turn a spec into a full plan.'
                : 'No specs match this filter.'}
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((spec) => {
                const isSelected = selected?.id === spec.id;
                const meta = extractSpecMeta(spec.content, spec.fileName || spec.title);
                const specTargetRepo = effectiveSpecRepo(spec, choice.repo);
                return (
                  <div
                    key={spec.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedId(spec.id);
                      setConfirmDeleteId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(spec.id);
                        setConfirmDeleteId(null);
                      }
                    }}
                    className={cn(
                      'flex cursor-pointer flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors',
                      isSelected
                        ? 'bg-primary/10 text-foreground'
                        : 'text-foreground/85 hover:bg-surface',
                    )}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">{spec.title}</span>
                      <TaskAgentButton
                        source="spec"
                        id={spec.id}
                        title={`Create plan for ${spec.title}`}
                        caption="Plan"
                        enclave={spec.enclave}
                        inputs={buildSpecPlanInputs(spec, specTargetRepo)}
                        details={buildSpecPlanPrompt(spec, specTargetRepo)}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="truncate font-mono">{spec.fileName || 'markdown'}</span>
                      <span>·</span>
                      <span className="shrink-0 font-mono tabular-nums">{meta.words}w</span>
                      {spec.planPackageCount ? (
                        <>
                          <span>·</span>
                          <span className="shrink-0 font-medium text-primary">{spec.planPackageCount} pkgs</span>
                        </>
                      ) : (
                        spec.repo && (
                          <>
                            <span>·</span>
                            <span className="truncate font-mono">{spec.repo}</span>
                          </>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* MAIN SPEC CANVAS */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {importError && (
          <div role="alert" className="border-b border-destructive/40 bg-destructive/10 px-5 py-2 text-xs text-destructive">
            {importError}
          </div>
        )}

        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex max-w-md flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-surface/20 px-8 py-10">
              <FileUp className="size-7 text-muted-foreground" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">Import a Markdown spec</h2>
                <p className="text-xs text-muted-foreground">
                  Drop a <code className="rounded bg-surface-2 px-1">.md</code> specification here or pick a file, then click{' '}
                  <strong>Create plan</strong> to send an agent to build the full implementation plan.
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" className="gap-1.5" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="size-3.5" aria-hidden="true" />
                  Import Markdown spec
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={createBlankSpec}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Write new spec
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Top Spec Action Bar */}
            <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/30 px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Input
                  aria-label="Spec title"
                  value={selected.title}
                  onChange={(e) => patchSpec(selected.id, { title: e.target.value })}
                  className="h-8 max-w-md border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none hover:border-border focus-visible:border-primary focus-visible:bg-background"
                />
                {selected.fileName && (
                  <span className="hidden truncate font-mono text-xs text-muted-foreground md:inline">
                    {selected.fileName}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {(() => {
                  const selectedTargetRepo = effectiveSpecRepo(selected, choice.repo);
                  const selectedRun = runs.get(taskRef('spec', selected.id));
                  return (
                    <>
                      {(selected.planPackageCount || selectedRun?.active) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 px-2.5 text-xs"
                          onClick={() => openInPlan(selected)}
                        >
                          <ListTree className="size-3.5 text-primary" aria-hidden="true" />
                          <span>
                            {selected.planPackageCount
                              ? `Open in Plan (${selected.planPackageCount})`
                              : 'Open Plan'}
                          </span>
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </Button>
                      )}
                      <TaskAgentButton
                        source="spec"
                        id={selected.id}
                        title={`Create full plan from ${selected.title}`}
                        caption="Create plan"
                        enclave={selected.enclave}
                        inputs={buildSpecPlanInputs(selected, selectedTargetRepo)}
                        details={buildSpecPlanPrompt(selected, selectedTargetRepo)}
                        className="h-8 border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/15"
                      />
                    </>
                  );
                })()}

                <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
                  <button
                    type="button"
                    onClick={() => setMode('preview')}
                    className={cn(
                      'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                      mode === 'preview' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Eye className="size-3.5" aria-hidden="true" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('edit')}
                    className={cn(
                      'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                      mode === 'edit' ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Edit
                  </button>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    void navigator.clipboard?.writeText(selected.content);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                </Button>

                {confirmDeleteId === selected.id ? (
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => removeSpec(selected.id)}
                      className="font-medium text-destructive hover:underline"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${selected.title}`}
                    className="h-8 px-2 text-muted-foreground hover:text-destructive"
                    onClick={() => setConfirmDeleteId(selected.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </header>

            {/* Target Repo & Enclave Context Strip */}
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border/70 bg-surface/15 px-5 py-2 text-xs">
              <label className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1">
                <FolderGit2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <input
                  aria-label="Target repository"
                  value={selected.repo}
                  onChange={(e) => patchSpec(selected.id, { repo: e.target.value })}
                  placeholder="owner/repo (optional)"
                  className="w-44 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                />
              </label>

              <label className="inline-flex items-center gap-1.5">
                <span className="text-muted-foreground">Enclave</span>
                <select
                  aria-label="Spec enclave"
                  value={selected.enclave}
                  onChange={(e) => patchSpec(selected.id, { enclave: e.target.value as TaskEnclave })}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                >
                  {Object.entries(ENCLAVES).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              {planSyncingId === selected.id && (
                <span className="inline-flex items-center gap-1.5 text-primary">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>Adding packages to Plan…</span>
                </span>
              )}
              {selected.planPackageCount && planSyncingId !== selected.id && (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Check className="size-3.5 text-success" aria-hidden="true" />
                  <span>
                    {selected.planPackageCount} work packages in <code className="font-mono text-foreground">{selected.planRepo || effectiveSpecRepo(selected, choice.repo)}</code>
                  </span>
                </span>
              )}

              {selectedMeta && (
                <span className="ml-auto font-mono text-xs text-muted-foreground">
                  {selectedMeta.words} words · {selectedMeta.headings.length} sections
                </span>
              )}
            </div>

            {/* Spec Body (Preview or Markdown Editor) */}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-4xl">
                {mode === 'edit' ? (
                  <Textarea
                    aria-label="Spec Markdown content"
                    value={selected.content}
                    onChange={(e) => patchSpec(selected.id, { content: e.target.value })}
                    rows={24}
                    className="min-h-[480px] w-full bg-surface/20 font-mono text-xs leading-relaxed"
                  />
                ) : (
                  <div className="rounded-lg border border-border bg-surface/15 p-5">
                    <SpecMarkdownPreview source={selected.content} />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
