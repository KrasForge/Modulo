import { useMemo, useState } from 'react';
import {
  Cpu,
  ExternalLink,
  FileCode2,
  FileText,
  FolderGit2,
  Package,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  LinkOut,
  RecordSheet,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

interface DomainPreset {
  title: string;
  subtitle: string;
  icon: typeof FileCode2;
  planNoun: string;
  planKinds: readonly string[];
  planStatuses: readonly string[];
  artifactNoun: string;
  artifactKinds: readonly string[];
}

const PRESETS: Record<string, DomainPreset> = {
  'hobby-full-stack': {
    title: 'Software Specs & Plans',
    subtitle: 'Architecture specs, ADRs, API contracts, migration plans, and release artifacts.',
    icon: FileCode2,
    planNoun: 'Spec / Plan',
    planKinds: ['Architecture Spec', 'ADR / RFC', 'API Contract', 'Migration Plan', 'Release Plan'],
    planStatuses: ['Draft', 'In Review', 'Approved', 'Implemented', 'Superseded'],
    artifactNoun: 'Artifact',
    artifactKinds: ['Diagram', 'Schema / OpenAPI', 'Benchmark', 'Release Bundle', 'Postmortem'],
  },
  'hobby-low-level': {
    title: 'Systems Specs & Benchmarks',
    subtitle: 'Low-level design records, memory & ISA plans, flamegraphs, and benchmark artifacts.',
    icon: Cpu,
    planNoun: 'Design Record',
    planKinds: ['Kernel / Runtime Spec', 'Memory Layout', 'Compiler / ISA Note', 'Optimization Plan'],
    planStatuses: ['Draft', 'Prototyping', 'Verified', 'Shipped'],
    artifactNoun: 'Trace / Benchmark',
    artifactKinds: ['Perf / Flamegraph', 'Benchmark Run', 'Disassembly', 'Memory Profile', 'Binary Artifact'],
  },
  'hobby-security-research': {
    title: 'Security Research & PoCs',
    subtitle: 'Threat models, vulnerability research notes, PoC artifacts, and fuzzing harnesses.',
    icon: ShieldAlert,
    planNoun: 'Research Record',
    planKinds: ['Threat Model', 'Vulnerability Note', 'Fuzzing Plan', 'Mitigation Spec'],
    planStatuses: ['Exploring', 'Reproduced', 'Reported', 'Mitigated', 'Disclosed'],
    artifactNoun: 'PoC / Artifact',
    artifactKinds: ['PoC Exploit', 'Crash Trace', 'Fuzz Harness', 'Advisory Draft', 'Patch Diff'],
  },
};

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  );

function statusTone(status?: string): string {
  switch (status) {
    case 'Implemented':
    case 'Shipped':
    case 'Verified':
    case 'Approved':
    case 'Mitigated':
    case 'Disclosed':
      return 'bg-success/15 text-success';
    case 'In Review':
    case 'Prototyping':
    case 'Reproduced':
    case 'Reported':
      return 'bg-primary/15 text-primary';
    default:
      return 'bg-surface-2 text-muted-foreground';
  }
}

/**
 * Plans, Specs, Records & Artifacts workbench for Software, Systems, and Security Research.
 * Stores real user-authored specs (`collection: 'specs'`) and artifacts (`collection: 'artifacts'`)
 * cleanly inside the kit's server-persisted store (zero fake demo data, zero hobby-minutes clutter).
 */
export function SoftwareSpecsView({
  kit,
  data,
  persist,
  laneBanner,
}: BespokeKitViewProps) {
  const preset = PRESETS[kit.id] ?? PRESETS['hobby-full-stack'];
  const HeaderIcon = preset.icon;
  const today = isoDate(new Date());

  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [query, setQuery] = useState('');

  const blankPlan = (): KitItem => ({
    id: newKitId('item'),
    collection: 'specs',
    values: {
      kind: preset.planKinds[0],
      status: preset.planStatuses[0],
      revision: 'v1',
      updated: today,
    },
    createdAt: new Date().toISOString(),
  });

  const blankArtifact = (): KitItem => ({
    id: newKitId('item'),
    collection: 'artifacts',
    values: {
      kind: preset.artifactKinds[0],
      revision: 'v1',
      date: today,
    },
    createdAt: new Date().toISOString(),
  });

  const [planDraft, setPlanDraft] = useState<KitItem>(blankPlan);
  const [artifactDraft, setArtifactDraft] = useState<KitItem>(blankArtifact);
  const [openPlanId, setOpenPlanId] = useState<string | null>(null);
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(null);

  // Include both new 'specs' items and any pre-existing kit items that aren't artifacts
  const plans = useMemo(
    () =>
      data.items
        .filter((item) => item.collection !== 'artifacts')
        .sort((a, b) => (b.values.updated ?? b.createdAt).localeCompare(a.values.updated ?? a.createdAt)),
    [data.items],
  );

  const artifacts = useMemo(
    () =>
      data.items
        .filter((item) => item.collection === 'artifacts')
        .sort((a, b) => (b.values.date ?? b.createdAt).localeCompare(a.values.date ?? a.createdAt)),
    [data.items],
  );

  const visiblePlans = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plans.filter((p) => {
      if (statusFilter !== 'All' && p.values.status !== statusFilter) return false;
      if (!q) return true;
      return [p.values.name, p.values.title, p.values.kind, p.values.repo, p.values.summary, p.values.body]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [plans, statusFilter, query]);

  const addPlan = () => {
    const title = (planDraft.values.name ?? '').trim();
    if (!title) return;
    persist((cur) => ({
      ...cur,
      items: [{ ...planDraft, values: cleanValues({ ...planDraft.values, updated: today }) }, ...cur.items],
    }));
    setPlanDraft(blankPlan());
  };

  const addArtifact = () => {
    const title = (artifactDraft.values.name ?? '').trim();
    if (!title) return;
    persist((cur) => ({
      ...cur,
      items: [{ ...artifactDraft, values: cleanValues({ ...artifactDraft.values, date: today }) }, ...cur.items],
    }));
    setArtifactDraft(blankArtifact());
  };

  const saveItem = (next: KitItem) =>
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === next.id ? { ...next, values: cleanValues({ ...next.values, updated: today }) } : item,
      ),
    }));

  const removeItem = (id: string) =>
    persist((cur) => ({ ...cur, items: cur.items.filter((item) => item.id !== id) }));

  const openPlan = plans.find((p) => p.id === openPlanId) ?? null;
  const openArtifact = artifacts.find((a) => a.id === openArtifactId) ?? null;

  return (
    <div
      data-testid={`software-specs-view-${kit.id}`}
      className="min-h-0 flex-1 overflow-y-auto bg-background"
    >
      {/* Calm h-12 Header Bar */}
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <HeaderIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">{preset.title}</h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px text-xxs tabular-nums text-muted-foreground sm:inline">
            {plans.length} specs · {artifacts.length} artifacts
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <PopoverEditor title={`Add ${preset.artifactNoun.toLowerCase()}`}>
            <ArtifactFields draft={artifactDraft} setDraft={setArtifactDraft} kinds={preset.artifactKinds} />
            <Button onClick={addArtifact} disabled={!(artifactDraft.values.name ?? '').trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Save {preset.artifactNoun}
            </Button>
          </PopoverEditor>
          <PopoverEditor title={`New ${preset.planNoun.toLowerCase()}`}>
            <PlanFields
              draft={planDraft}
              setDraft={setPlanDraft}
              kinds={preset.planKinds}
              statuses={preset.planStatuses}
            />
            <Button onClick={addPlan} disabled={!(planDraft.values.name ?? '').trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Save {preset.planNoun}
            </Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Left: Plans, Specs & Design Records */}
        <main className="min-w-0 space-y-4">
          {laneBanner}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center rounded-lg border border-border/80 bg-surface/60 p-0.5">
              {['All', ...preset.planStatuses].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    statusFilter === st
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter specs & records…"
              aria-label="Filter specs"
              className="h-8 w-48 bg-background text-xs"
            />
          </div>

          {visiblePlans.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-surface/30 p-8 text-center">
              <FileText className="size-6 text-muted-foreground" />
              <div className="text-sm font-medium text-foreground">
                No {preset.planNoun.toLowerCase()}s yet
              </div>
              <p className="max-w-md text-xs text-muted-foreground">{preset.subtitle}</p>
            </div>
          ) : (
            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/40">
              {visiblePlans.map((plan) => {
                const title = plan.values.name || plan.values.title || 'Untitled';
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setOpenPlanId(plan.id)}
                    className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {title}
                        </span>
                        {plan.values.kind && (
                          <span className="rounded bg-surface-2 px-1.5 py-px text-xxs text-muted-foreground">
                            {plan.values.kind}
                          </span>
                        )}
                        {plan.values.revision && (
                          <span className="font-mono text-xxs text-muted-foreground">
                            {plan.values.revision}
                          </span>
                        )}
                      </div>
                      {plan.values.summary && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {plan.values.summary}
                        </p>
                      )}
                      {plan.values.repo && (
                        <div className="inline-flex items-center gap-1 font-mono text-xxs text-muted-foreground">
                          <FolderGit2 className="size-3" />
                          <span>{plan.values.repo}</span>
                        </div>
                      )}
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium',
                        statusTone(plan.values.status),
                      )}
                    >
                      {plan.values.status || 'Draft'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </main>

        {/* Right: Artifacts, Benchmarks, Schemas & Bundles */}
        <aside className="min-w-0 space-y-3">
          <div className="space-y-3 rounded-xl border border-border bg-surface/40 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Package className="size-3.5 text-primary" />
                <span>{preset.artifactNoun}s ({artifacts.length})</span>
              </div>
            </div>

            {artifacts.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Store diagrams, schemas, benchmark dumps, traces, or release bundles here.
              </p>
            ) : (
              <div className="space-y-2">
                {artifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => setOpenArtifactId(art.id)}
                    className="flex w-full flex-col gap-1 rounded-lg border border-border/80 bg-background p-3 text-left text-xs transition-colors hover:border-primary/40 hover:bg-surface"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">
                        {art.values.name || 'Untitled artifact'}
                      </span>
                      {art.values.revision && (
                        <span className="shrink-0 font-mono text-xxs text-muted-foreground">
                          {art.values.revision}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xxs text-muted-foreground">
                      <span>{art.values.kind}</span>
                      {art.values.metric && (
                        <span className="font-mono text-foreground">{art.values.metric}</span>
                      )}
                    </div>
                    {art.values.url && (
                      <div className="inline-flex items-center gap-1 truncate font-mono text-[10px] text-primary">
                        <ExternalLink className="size-2.5 shrink-0" />
                        <span className="truncate">{art.values.url}</span>
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Plan / Spec Reader & Editor Sheet */}
      <RecordSheet
        record={openPlan}
        onClose={() => setOpenPlanId(null)}
        contentClassName="sm:w-[min(94vw,760px)]"
        title={openPlan?.values.name || openPlan?.values.title || preset.planNoun}
        subtitle={
          openPlan
            ? [openPlan.values.kind, openPlan.values.revision, openPlan.values.updated]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        renderEdit={(current, setCurrent) => (
          <PlanFields
            draft={current}
            setDraft={setCurrent}
            kinds={preset.planKinds}
            statuses={preset.planStatuses}
          />
        )}
        onSave={saveItem}
        actions={
          openPlan && (
            <ConfirmDelete
              itemName={openPlan.values.name || preset.planNoun}
              itemLabel={preset.planNoun.toLowerCase()}
              onDelete={() => {
                removeItem(openPlan.id);
                setOpenPlanId(null);
              }}
            />
          )
        }
      >
        {openPlan && (
          <div className="space-y-4">
            <FactGrid>
              <Fact label="Status" value={openPlan.values.status} />
              <Fact label="Type" value={openPlan.values.kind} />
              <Fact label="Revision" value={openPlan.values.revision} />
              <Fact label="Repository / Branch" value={openPlan.values.repo} />
              <Fact label="Link" value={openPlan.values.url ? <LinkOut url={openPlan.values.url} /> : undefined} wide />
              <Fact label="Summary" value={openPlan.values.summary} wide />
            </FactGrid>
            {openPlan.values.body && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  Specification &amp; Notes
                </div>
                <pre className="whitespace-pre-wrap rounded-lg border border-border bg-surface/40 p-3 font-sans text-xs leading-relaxed text-foreground">
                  {openPlan.values.body}
                </pre>
              </div>
            )}
          </div>
        )}
      </RecordSheet>

      {/* Artifact Reader & Editor Sheet */}
      <RecordSheet
        record={openArtifact}
        onClose={() => setOpenArtifactId(null)}
        title={openArtifact?.values.name || preset.artifactNoun}
        subtitle={
          openArtifact
            ? [openArtifact.values.kind, openArtifact.values.revision, openArtifact.values.date]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        renderEdit={(current, setCurrent) => (
          <ArtifactFields draft={current} setDraft={setCurrent} kinds={preset.artifactKinds} />
        )}
        onSave={saveItem}
        actions={
          openArtifact && (
            <ConfirmDelete
              itemName={openArtifact.values.name || preset.artifactNoun}
              itemLabel={preset.artifactNoun.toLowerCase()}
              onDelete={() => {
                removeItem(openArtifact.id);
                setOpenArtifactId(null);
              }}
            />
          )
        }
      >
        {openArtifact && (
          <FactGrid>
            <Fact label="Kind" value={openArtifact.values.kind} />
            <Fact label="Revision / Hash" value={openArtifact.values.revision} />
            <Fact label="Measurement / Result" value={openArtifact.values.metric} />
            <Fact
              label="Artifact URL / Path"
              value={openArtifact.values.url ? <LinkOut url={openArtifact.values.url} /> : undefined}
              wide
            />
            <Fact label="Notes" value={openArtifact.values.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}

function PlanFields({
  draft,
  setDraft,
  kinds,
  statuses,
}: {
  draft: KitItem;
  setDraft: (next: KitItem) => void;
  kinds: readonly string[];
  statuses: readonly string[];
}) {
  const set = (k: string, v: string) => setDraft({ ...draft, values: { ...draft.values, [k]: v } });
  return (
    <FieldGroup legend="Specification details" columns={2}>
      <Field label="Title" className="sm:col-span-2">
        <Input
          value={draft.values.name ?? ''}
          onChange={(e) => set('name', e.target.value)}
          placeholder="e.g. Storage engine v2 spec"
        />
      </Field>
      <Choice label="Type" value={draft.values.kind ?? ''} options={[...kinds]} onChange={(v) => set('kind', v)} />
      <Choice label="Status" value={draft.values.status ?? ''} options={[...statuses]} onChange={(v) => set('status', v)} />
      <Field label="Repository / Branch">
        <Input value={draft.values.repo ?? ''} onChange={(e) => set('repo', e.target.value)} placeholder="owner/repo @ main" />
      </Field>
      <Field label="Revision">
        <Input value={draft.values.revision ?? ''} onChange={(e) => set('revision', e.target.value)} placeholder="v1" />
      </Field>
      <Field label="Doc / PR URL" className="sm:col-span-2">
        <Input value={draft.values.url ?? ''} onChange={(e) => set('url', e.target.value)} placeholder="https://…" />
      </Field>
      <Field label="Summary" className="sm:col-span-2">
        <Input value={draft.values.summary ?? ''} onChange={(e) => set('summary', e.target.value)} placeholder="One-line goal or decision" />
      </Field>
      <Field label="Specification / Plan Body" className="sm:col-span-2">
        <Textarea rows={5} value={draft.values.body ?? ''} onChange={(e) => set('body', e.target.value)} placeholder="Architecture, constraints, rollout steps…" />
      </Field>
    </FieldGroup>
  );
}

function ArtifactFields({
  draft,
  setDraft,
  kinds,
}: {
  draft: KitItem;
  setDraft: (next: KitItem) => void;
  kinds: readonly string[];
}) {
  const set = (k: string, v: string) => setDraft({ ...draft, values: { ...draft.values, [k]: v } });
  return (
    <FieldGroup legend="Specification details" columns={2}>
      <Field label="Name" className="sm:col-span-2">
        <Input value={draft.values.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="e.g. OpenAPI v3 schema or perf flamegraph" />
      </Field>
      <Choice label="Kind" value={draft.values.kind ?? ''} options={[...kinds]} onChange={(v) => set('kind', v)} />
      <Field label="Revision / Digest">
        <Input value={draft.values.revision ?? ''} onChange={(e) => set('revision', e.target.value)} placeholder="v1.0 / sha256…" />
      </Field>
      <Field label="Metric / Result" className="sm:col-span-2">
        <Input value={draft.values.metric ?? ''} onChange={(e) => set('metric', e.target.value)} placeholder="Optional e.g. p99 12.4ms, 42 MB" />
      </Field>
      <Field label="Artifact URL / File Path" className="sm:col-span-2">
        <Input value={draft.values.url ?? ''} onChange={(e) => set('url', e.target.value)} placeholder="https://… or path/to/artifact" />
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Textarea rows={3} value={draft.values.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder="Context, environment, verification notes…" />
      </Field>
    </FieldGroup>
  );
}
