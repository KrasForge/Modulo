import { useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import {
  ArrowLeft,
  GitMerge,
  Link2,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Unlink,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Checkbox, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  ListRow,
  ListRows,
  Panel,
  SearchInput,
  useDeepLink,
} from '../workspace/viewkit';
import type { WorkspaceViewProps } from '../workspace/plugins/types';
import {
  INFERENCE_RULES,
  SAVED_VIEWS,
  TAXONOMY,
  TLP_LEVELS,
  TLP_TONE,
  allowedRelationships,
  cleanAttributes,
  ctiApi,
  defang,
  outgoingTypes,
  relativeAge,
  scoreTone,
  targetKinds,
  type AttributeSpec,
  type CtiDetail,
  type CtiKind,
  type CtiObject,
  type ObjectInput,
  type SavedView,
  type Tlp,
} from './ctiApi';
import { KIND_ICONS, attributeSummary, kindView } from './kinds';
import { searchTechniques, techniqueName, techniqueUrl } from './attack';
import { ConnectorsPanel, HistoryPanel, NotesPanel, SightingsPanel } from './CtiDetailPanels';

export interface CtiDetailExtraProps {
  object: CtiDetail;
  reload: () => Promise<void>;
}

export interface CtiObjectsViewProps extends WorkspaceViewProps {
  kind: CtiKind;
  /** Extra panel shown in the detail pane (e.g. the disclosure capsule builder). */
  extraPanel?: ComponentType<CtiDetailExtraProps>;
}

const PAGE = 50;

export function TlpBadge({ tlp }: { tlp: Tlp }) {
  return (
    <Badge className={cn('font-mono text-[10px] uppercase', TLP_TONE[tlp])} title="Traffic Light Protocol">
      TLP:{tlp}
    </Badge>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const run = useCallback(async (work: () => Promise<string | void>) => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const message = await work();
      if (message) setNotice(message);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  const alert = (error || notice) && (
    <p
      role={error ? 'alert' : 'status'}
      className={cn(
        'rounded-md border px-3 py-1.5 text-xs',
        error ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-border bg-surface/50 text-muted-foreground',
      )}
    >
      {error ?? notice}
    </p>
  );
  return { busy, run, alert, setError };
}

/** Full-bleed CTI Intelligence Studio for one CTI kind. Every CTI object plugin renders this. */
export function CtiObjectsView({ kind, extraPanel, ...props }: CtiObjectsViewProps) {
  const spec = TAXONOMY.kinds[kind];
  const Icon = KIND_ICONS[kind];
  const views = (Object.keys(SAVED_VIEWS) as SavedView[]).filter((v) => SAVED_VIEWS[v].kind === kind);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [tlp, setTlp] = useState('');
  const [view, setView] = useState<'all' | SavedView>('all');
  const [items, setItems] = useState<CtiObject[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const action = useAction();
  const { run } = action;

  const load = useCallback(
    async (nextPage = 0) => {
      await run(async () => {
        const result = await ctiApi.list({
          kind,
          q: q || undefined,
          status: status || undefined,
          tlp: (tlp || undefined) as Tlp | undefined,
          view: view === 'all' ? undefined : view,
          page: nextPage,
          limit: PAGE,
        });
        setItems((previous) => (nextPage === 0 ? result.items : [...previous, ...result.items]));
        setTotal(result.total);
        setPage(nextPage);
      });
    },
    [run, kind, q, status, tlp, view],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(0), q ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [load, q]);

  useDeepLink('object', (id) => {
    setCreating(false);
    setSelected(id);
  });

  const showDetail = creating || selected !== null;
  const hasFilters = Boolean(q || status || tlp || view !== 'all');

  const resetFilters = () => {
    setQ('');
    setStatus('');
    setTlp('');
    setView('all');
  };

  return (
    <div
      data-testid={`cti-studio-${kind}`}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Compact h-11 Studio Header Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-border bg-surface/40 px-4">
        <div className="flex min-w-0 shrink-0 items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h1 className="text-xs font-semibold tracking-tight text-foreground">{spec.title}</h1>
          </div>
          <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
            {total}
          </span>
          {spec.private ? (
            <span
              className="hidden items-center gap-1 rounded border border-destructive/35 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive xl:inline-flex"
              title="Privacy-gated: victims default to TLP:RED and are redacted in every export."
            >
              <Shield className="size-2.5" aria-hidden="true" />
              Privacy-gated
            </span>
          ) : (
            <span className="hidden font-mono text-[10px] text-muted-foreground xl:inline">
              {spec.stixType ? `STIX ${spec.stixType}` : 'workflow'}
            </span>
          )}

          {/* Saved-View Filter Pills */}
          {views.length > 0 && (
            <div
              role="group"
              aria-label="Saved view"
              className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
            >
              <button
                type="button"
                aria-pressed={view === 'all'}
                onClick={() => setView('all')}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  view === 'all' ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                All
              </button>
              {views.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={view === id}
                  title={SAVED_VIEWS[id].description}
                  onClick={() => setView(id)}
                  className={cn(
                    'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                    view === id ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {SAVED_VIEWS[id].label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Search, Refresh, Inline + New Toggle */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="relative w-44 sm:w-56">
            <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" aria-hidden="true" />
            <Input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder={`Search ${spec.title.toLowerCase()}…`}
              aria-label={`Search ${spec.title}`}
              className="h-7 bg-background pr-6 pl-7 text-xs"
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQ('')}
                className="absolute top-1 right-1 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>

          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh"
            onClick={() => void load(0)}
            disabled={action.busy}
          >
            <RefreshCw className={cn('size-3.5', action.busy && 'animate-spin')} />
          </Button>

          <Button
            size="sm"
            variant={creating ? 'secondary' : 'primary'}
            className="h-7 px-2.5 text-xs"
            onClick={() => {
              if (creating) {
                setCreating(false);
              } else {
                setSelected(null);
                setCreating(true);
              }
            }}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New {spec.singular}
          </Button>
        </div>
      </header>

      {action.alert && <div className="shrink-0 border-b border-border px-4 py-2">{action.alert}</div>}

      {/* Full-Height 2-Pane Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane: Scrollable Entity List */}
        <aside
          aria-label={`${spec.title} list`}
          className={cn(
            'flex w-full shrink-0 flex-col border-r border-border bg-surface/30 lg:w-80 xl:w-96',
            showDetail && 'phone:hidden',
          )}
        >
          {/* Compact Inline Status & TLP Filters */}
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border/70 px-2.5 py-2">
            <select
              aria-label="Filter by status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
            >
              <option value="">Any status</option>
              {spec.statuses.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by TLP"
              value={tlp}
              onChange={(event) => setTlp(event.target.value)}
              className="h-7 w-28 shrink-0 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
            >
              <option value="">Any TLP</option>
              {TLP_LEVELS.map((level) => (
                <option key={level} value={level}>
                  TLP:{level.toUpperCase()}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                aria-label="Reset filters"
                className="rounded px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface hover:text-foreground"
              >
                Reset
              </button>
            )}
          </div>

          {view !== 'all' && (
            <div className="shrink-0 border-b border-border/60 bg-primary/[0.04] px-3 py-1.5 text-[11px] text-muted-foreground">
              {SAVED_VIEWS[view].description}
            </div>
          )}

          {/* Entity List */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {items.length === 0 && !action.busy ? (
              <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                <Icon className="mb-2 size-5 text-muted-foreground/60" aria-hidden="true" />
                <p className="text-xs font-medium text-foreground">
                  {hasFilters ? 'No matching records' : `No ${spec.title.toLowerCase()} yet`}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {view !== 'all'
                    ? SAVED_VIEWS[view].description
                    : 'Create one from the header, or let a watch or the ingest API deliver them.'}
                </p>
                {hasFilters && (
                  <Button variant="outline" size="sm" className="mt-3 h-7 text-xs" onClick={resetFilters}>
                    Reset filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                {items.map((item) => {
                  const isSelected = !creating && selected === item.id;
                  const summary = attributeSummary(kind, item.attributes) || item.naturalKey;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={`Open ${item.name}`}
                      onClick={() => {
                        setCreating(false);
                        setSelected(item.id);
                      }}
                      className={cn(
                        'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                        isSelected
                          ? 'bg-primary/10 text-foreground ring-1 ring-primary/30'
                          : 'text-foreground/90 hover:bg-surface',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold">{item.name}</span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                          {relativeAge(item.updatedAt)}
                        </span>
                      </div>
                      {summary && (
                        <span className="truncate text-[11px] text-muted-foreground">{summary}</span>
                      )}
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <TlpBadge tlp={item.tlp} />
                        {item.kind === 'indicator' && item.score !== undefined && item.score !== null ? (
                          <Badge
                            className={cn('font-mono text-[10px]', scoreTone(item.score))}
                            title="Indicator score"
                          >
                            {item.score}
                          </Badge>
                        ) : item.confidence !== null ? (
                          <span
                            className="rounded border border-border/80 bg-background px-1 py-px font-mono text-[10px] tabular-nums text-muted-foreground"
                            title="Confidence"
                          >
                            {item.confidence}%
                          </span>
                        ) : null}
                        <Badge variant="outline" className="text-[10px]">
                          {item.status}
                        </Badge>
                        {item.degree ? (
                          <span className="ml-auto font-mono text-[10px] text-muted-foreground" title="Relationships">
                            {item.degree} links
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {items.length < total && (
              <div className="p-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 w-full text-xs"
                  disabled={action.busy}
                  onClick={() => void load(page + 1)}
                >
                  Load more ({total - items.length} left)
                </Button>
              </div>
            )}
          </div>
        </aside>

        {/* Right Pane: Live Detail & Graph-Relations Inspector */}
        <main
          aria-label="Entity inspector"
          className={cn(
            'flex min-w-0 flex-1 flex-col overflow-hidden bg-background',
            !showDetail && 'phone:hidden',
          )}
        >
          {creating ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <div className="mx-auto max-w-4xl">
                <ObjectEditor
                  kind={kind}
                  onCancel={() => setCreating(false)}
                  onSaved={async (object) => {
                    setCreating(false);
                    setSelected(object.id);
                    await load(0);
                  }}
                />
              </div>
            </div>
          ) : selected ? (
            <ObjectDetail
              id={selected}
              kind={kind}
              extraPanel={extraPanel}
              onClose={() => setSelected(null)}
              onChanged={() => load(0)}
              onDeleted={async () => {
                setSelected(null);
                await load(0);
              }}
              navigateView={props.navigateView}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-xl border border-border bg-surface/60 text-primary">
                <Icon className="size-5" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-foreground">Select a {spec.singular}</h2>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Its attributes, relationships, sightings, enrichment connectors, notes, and history open here.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ── Detail ───────────────────────────────────────────────────────────────────

function formatValue(spec: AttributeSpec, value: unknown): ReactNode {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value) && spec.format === 'attack-technique') {
    return value.length ? (
      <span className="flex flex-wrap gap-1">
        {value.map((item) => (
          <a
            key={String(item)}
            href={techniqueUrl(String(item))}
            target="_blank"
            rel="noreferrer noopener"
            title="Open in MITRE ATT&CK"
          >
            <Badge variant="secondary">
              <span className="font-mono">{String(item)}</span>
              {techniqueName(String(item)) ? (
                <span className="ml-1">{techniqueName(String(item))}</span>
              ) : (
                <span className="ml-1 text-warning">not in ATT&CK library</span>
              )}
            </Badge>
          </a>
        ))}
      </span>
    ) : undefined;
  }
  if (Array.isArray(value)) {
    return value.length ? (
      <span className="flex flex-wrap gap-1">
        {value.map((item) => (
          <Badge key={String(item)} variant="secondary" className="font-mono">
            {String(item)}
          </Badge>
        ))}
      </span>
    ) : undefined;
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (spec.type === 'datetime') return `${new Date(String(value)).toLocaleString()} (${relativeAge(String(value))})`;
  if (spec.observable) {
    return (
      <code className="break-all" title="Shown defanged; stored refanged">
        {defang(String(value))}
      </code>
    );
  }
  return String(value);
}

function ObjectDetail({
  id,
  kind,
  extraPanel: Extra,
  onClose,
  onChanged,
  onDeleted,
  navigateView,
}: {
  id: string;
  kind: CtiKind;
  extraPanel?: ComponentType<CtiDetailExtraProps>;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
  navigateView: (view: string) => void;
}) {
  const [object, setObject] = useState<CtiDetail>();
  const [editing, setEditing] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const action = useAction();
  const navigate = useNavigate();
  const { run } = action;

  const reload = useCallback(async () => {
    await run(async () => setObject(await ctiApi.get(id)));
  }, [run, id]);

  useEffect(() => {
    setEditing(false);
    void reload();
  }, [reload]);

  // Opened via a deep link for another kind: hand over to the view that owns it.
  useEffect(() => {
    if (object && object.kind !== kind) {
      navigate(`/app/${kindView(object.kind)}?object=${encodeURIComponent(object.id)}`);
    }
  }, [object, kind, navigate]);

  if (!object) {
    return (
      <div className="p-5">
        <Panel title="Loading…">{action.alert ?? <p className="text-xs text-muted-foreground">Loading record…</p>}</Panel>
      </div>
    );
  }

  const spec = TAXONOMY.kinds[object.kind];
  const KindIcon = KIND_ICONS[object.kind];

  if (editing) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-4xl">
          <ObjectEditor
            kind={object.kind}
            existing={object}
            onCancel={() => setEditing(false)}
            onSaved={async () => {
              setEditing(false);
              await reload();
              await onChanged();
            }}
          />
        </div>
      </div>
    );
  }

  const updateTlp = (nextTlp: Tlp) => {
    if (nextTlp === object.tlp) return;
    void action.run(async () => {
      await ctiApi.update(object.id, {
        kind: object.kind,
        name: object.name,
        status: object.status,
        tlp: nextTlp,
        confidence: object.confidence,
        description: object.description,
        labels: object.labels,
        firstSeen: object.firstSeen,
        lastSeen: object.lastSeen,
        attributes: object.attributes,
        revision: object.revision,
      });
      await reload();
      await onChanged();
    });
  };

  // Known facts first; empty ones are counted and folded away behind the toggle.
  const facts = [
    ...Object.entries(spec.attributes).map(([key, attribute]) => ({
      key,
      label: attribute.label,
      value: formatValue(attribute, object.attributes[key]),
      wide: attribute.type === 'list' || key === 'value',
    })),
    {
      key: '__firstSeen',
      label: 'First seen',
      value: object.firstSeen ? new Date(object.firstSeen).toLocaleDateString() : undefined,
      wide: false,
    },
    {
      key: '__lastSeen',
      label: 'Last seen',
      value: object.lastSeen ? new Date(object.lastSeen).toLocaleDateString() : undefined,
      wide: false,
    },
  ];
  const known = facts.filter((fact) => fact.value !== undefined);
  const empty = facts.filter((fact) => fact.value === undefined);

  const open = (target: { id: string; kind: CtiKind }) =>
    navigate(`/app/${kindView(target.kind)}?object=${encodeURIComponent(target.id)}`);

  const groups = new Map<string, typeof object.relationships>();
  for (const rel of object.relationships) {
    const key = `${rel.direction === 'outgoing' ? '' : '← '}${rel.type}`;
    groups.set(key, [...(groups.get(key) ?? []), rel]);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Sticky Detail Header Bar */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface/35 px-5 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              className="lg:hidden"
              aria-label="Back to list"
              onClick={onClose}
            >
              <ArrowLeft />
            </Button>
            <KindIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="truncate text-base font-semibold tracking-tight text-foreground">{object.name}</h2>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {spec.group === 'knowledge' || object.relationships.length ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Open in graph"
                title="Open in graph"
                onClick={() => navigateView(`cti-graph?focus=${encodeURIComponent(object.id)}`)}
              >
                <Network className="size-4" />
              </Button>
            ) : null}
            <Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => setEditing(true)}>
              <Pencil className="size-4" />
            </Button>
            <ConfirmDelete
              itemName={object.name}
              itemLabel={spec.singular}
              consequence="Its relationships are removed too. The change journal keeps a deletion entry."
              onDelete={() =>
                void action.run(async () => {
                  await ctiApi.remove(object.id, object.revision);
                  await onDeleted();
                })
              }
            />
          </div>
        </div>

        {/* Status, Score, Labels + Inline TLP Pill Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <TlpBadge tlp={object.tlp} />
            <Badge variant="outline">{object.status}</Badge>
            {object.confidence !== null && <Badge variant="secondary">confidence {object.confidence}</Badge>}
            {object.kind === 'indicator' && object.score !== undefined && object.score !== null && (
              <Badge
                className={cn('font-mono', scoreTone(object.score))}
                title={`Decaying score; half-life ${object.halfLifeDays} days`}
              >
                score {object.score}
              </Badge>
            )}
            {object.labels.map((tag) => (
              <Badge key={tag} variant="secondary">
                #{tag}
              </Badge>
            ))}
          </div>

          <div
            role="group"
            aria-label="Switch TLP"
            className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
          >
            {TLP_LEVELS.map((level) => {
              const active = object.tlp === level;
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  disabled={action.busy}
                  onClick={() => updateTlp(level)}
                  className={cn(
                    'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase transition-colors',
                    active ? TLP_TONE[level] : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {level}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <div className="mx-auto max-w-4xl space-y-4">
          {action.alert}

          {/* Attributes & Description */}
          <Panel title="Attributes" bodyClassName="p-3.5">
            <FactGrid>
              {known.map((fact) => (
                <Fact key={fact.key} label={fact.label} value={fact.value} wide={fact.wide} />
              ))}
              {showEmpty &&
                empty.map((fact) => <Fact key={fact.key} label={fact.label} value={undefined} wide={fact.wide} />)}
              <Fact label="Dedupe key" value={<code className="break-all">{object.naturalKey}</code>} wide />
              <Fact label="Source" value={object.source} />
              <Fact label="Updated" value={`${relativeAge(object.updatedAt)} · revision ${object.revision}`} />
            </FactGrid>
            {empty.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-1 h-7 px-2 text-xs text-muted-foreground"
                aria-expanded={showEmpty}
                onClick={() => setShowEmpty((value) => !value)}
              >
                {showEmpty ? 'Hide empty fields' : `Show ${empty.length} empty field${empty.length === 1 ? '' : 's'}`}
                <span className="ml-1 truncate">
                  {showEmpty ? '' : `(${empty.map((fact) => fact.label).join(', ')})`}
                </span>
              </Button>
            )}
            {object.description && <p className="mt-3 whitespace-pre-wrap text-[13px]">{object.description}</p>}
          </Panel>

          {Extra && <Extra object={object} reload={reload} />}

          {/* Relationships & Quick-Link Creator */}
          <Panel
            title="Relationships"
            icon={Link2}
            description={`${object.relationships.length} typed edges. Click a record to open it.`}
          >
            {object.relationships.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No relationships yet.</p>
            ) : (
              <div className="space-y-3">
                {[...groups.entries()].map(([type, rels]) => (
                  <div key={type}>
                    <h4 className="mb-1 font-mono text-xs text-muted-foreground">{type}</h4>
                    <ListRows className="max-h-80 overflow-y-auto overscroll-contain">
                      {rels.map((rel) => (
                        <ListRow
                          key={rel.id}
                          title={rel.other.name}
                          leading={(() => {
                            const RelIcon = KIND_ICONS[rel.other.kind];
                            return <RelIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />;
                          })()}
                          detail={[
                            TAXONOMY.kinds[rel.other.kind].singular,
                            rel.inferredBy
                              ? INFERENCE_RULES[rel.inferredBy] ?? `Inferred (${rel.inferredBy})`
                              : rel.description,
                            rel.confidence !== null ? `confidence ${rel.confidence}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          onOpen={() => open(rel.other)}
                          meta={
                            <>
                              {rel.inferredBy && (
                                <Badge variant="outline" title={INFERENCE_RULES[rel.inferredBy]}>
                                  inferred
                                </Badge>
                              )}
                              <TlpBadge tlp={rel.tlp} />
                            </>
                          }
                          actions={
                            rel.inferredBy ? undefined : (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove ${rel.type} ${rel.other.name}`}
                                onClick={() =>
                                  void action.run(async () => {
                                    await ctiApi.unlink(rel.id);
                                    await reload();
                                  })
                                }
                              >
                                <Unlink />
                              </Button>
                            )
                          }
                        />
                      ))}
                    </ListRows>
                  </div>
                ))}
              </div>
            )}
            <LinkForm object={object} onLinked={reload} />
          </Panel>

          <SightingsPanel object={object} reload={reload} />
          {spec.group === 'knowledge' && <ConnectorsPanel object={object} reload={reload} />}
          {spec.group === 'knowledge' && <EnrichmentForm object={object} onLogged={reload} />}
          <NotesPanel object={object} reload={reload} />
          <MergePanel
            object={object}
            onMerged={async (target) => {
              await onChanged();
              open({ id: target, kind: object.kind });
            }}
          />
          <HistoryPanel history={object.history} />
        </div>
      </div>
    </div>
  );
}

function ObjectSearch({
  kinds,
  exclude,
  onPick,
  label,
}: {
  kinds: CtiKind[];
  exclude: string;
  onPick: (object: CtiObject) => void;
  label: string;
}) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<CtiKind>(kinds[0]);
  const [results, setResults] = useState<CtiObject[]>([]);
  useEffect(() => {
    if (!kinds.includes(kind)) setKind(kinds[0]);
  }, [kinds, kind]);
  useEffect(() => {
    if (!kind) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void ctiApi
        .list({ kind, q: q || undefined, limit: 8 })
        .then((page) => {
          if (live) setResults(page.items.filter((item) => item.id !== exclude));
        })
        .catch(() => {
          if (live) setResults([]);
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [kind, q, exclude]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {kinds.length > 1 && (
          <Choice
            label="Kind"
            value={kind}
            onChange={(value) => setKind(value as CtiKind)}
            options={kinds.map((value) => ({ value, label: TAXONOMY.kinds[value].singular }))}
            layout="stacked"
            className="w-44"
          />
        )}
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder={`Find a ${TAXONOMY.kinds[kind]?.singular ?? 'record'}…`}
          label={label}
        />
      </div>
      <ListRows className="max-h-72 overflow-y-auto overscroll-contain">
        {results.map((result) => (
          <ListRow
            key={result.id}
            title={result.name}
            detail={attributeSummary(result.kind, result.attributes)}
            onOpen={() => onPick(result)}
            openLabel={`${label}: ${result.name}`}
            meta={<TlpBadge tlp={result.tlp} />}
          />
        ))}
      </ListRows>
    </div>
  );
}

function LinkForm({ object, onLinked }: { object: CtiDetail; onLinked: () => Promise<void> }) {
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [type, setType] = useState('');
  const [confidence, setConfidence] = useState('');
  const [open, setOpen] = useState(false);
  const action = useAction();
  const types = useMemo(() => {
    if (direction === 'outgoing') return outgoingTypes(object.kind);
    return Object.keys(TAXONOMY.relationships).filter((candidate) =>
      (Object.keys(TAXONOMY.kinds) as CtiKind[]).some((k) => allowedRelationships(k, object.kind).includes(candidate)),
    );
  }, [direction, object.kind]);
  const kinds = useMemo(() => {
    if (!type) return [];
    if (direction === 'outgoing') return targetKinds(object.kind, type).filter((k) => k !== undefined);
    return (Object.keys(TAXONOMY.kinds) as CtiKind[]).filter((k) => allowedRelationships(k, object.kind).includes(type));
  }, [direction, object.kind, type]);
  if (!open) {
    return (
      <Button variant="outline" size="sm" className="mt-3" onClick={() => setOpen(true)}>
        <Link2 /> Add relationship
      </Button>
    );
  }
  return (
    <FieldGroup legend="Add relationship" className="mt-4">
      <Choice
        label="Direction"
        value={direction}
        onChange={(value) => {
          setDirection(value as 'outgoing' | 'incoming');
          setType('');
        }}
        options={[
          { value: 'outgoing', label: `${object.name} → other` },
          { value: 'incoming', label: `other → ${object.name}` },
        ]}
      />
      <Choice label="Type" value={type} onChange={setType} options={types} placeholder="Relationship type" />
      <Field label="Confidence (0–100)">
        <Input type="number" min={0} max={100} value={confidence} onChange={(event) => setConfidence(event.target.value)} />
      </Field>
      {action.alert}
      {type && kinds.length > 0 && (
        <ObjectSearch
          kinds={kinds}
          exclude={object.id}
          label="Link"
          onPick={(other) =>
            void action.run(async () => {
              const result = await ctiApi.link({
                sourceId: direction === 'outgoing' ? object.id : other.id,
                targetId: direction === 'outgoing' ? other.id : object.id,
                type,
                confidence: confidence === '' ? null : Number(confidence),
              });
              await onLinked();
              return result.created
                ? `Linked ${other.name}.`
                : 'That relationship already existed; its details were refreshed.';
            })
          }
        />
      )}
      <div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>
    </FieldGroup>
  );
}

/** Logs an OSINT lookup against this record. Re-logging the same provider + query updates the existing entry instead of duplicating work. */
function EnrichmentForm({ object, onLogged }: { object: CtiDetail; onLogged: () => Promise<void> }) {
  const providers = TAXONOMY.kinds.enrichment.attributes.provider.options ?? [];
  const value =
    typeof object.attributes.value === 'string'
      ? object.attributes.value
      : typeof object.attributes.sha256 === 'string'
        ? object.attributes.sha256
        : object.name;
  const [provider, setProvider] = useState('');
  const [query, setQuery] = useState(value);
  const [summary, setSummary] = useState('');
  const [url, setUrl] = useState('');
  const action = useAction();
  const prior = object.relationships.filter((rel) => rel.type === 'enriches' && rel.direction === 'incoming');
  useEffect(() => {
    setQuery(value);
  }, [value]);
  return (
    <Panel
      title="Enrichment"
      description={
        prior.length
          ? `${prior.length} lookups logged — check them before repeating work.`
          : 'Log every OSINT lookup here so it is never re-derived.'
      }
    >
      {prior.length > 0 && (
        <ul className="mb-3 space-y-0.5 text-[13px]">
          {prior.map((rel) => (
            <li key={rel.id}>{rel.other.name}</li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Choice label="Provider" value={provider} onChange={setProvider} options={providers} layout="stacked" />
        <Field label="Query" layout="stacked">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} />
        </Field>
        <Field label="Result summary" layout="stacked" className="sm:col-span-2">
          <Textarea rows={2} value={summary} onChange={(event) => setSummary(event.target.value)} />
        </Field>
        <Field label="Result URL" layout="stacked" className="sm:col-span-2">
          <Input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" />
        </Field>
      </div>
      {action.alert}
      <Button
        className="mt-3"
        size="sm"
        disabled={!provider || !query.trim() || action.busy}
        onClick={() =>
          void action.run(async () => {
            const result = await ctiApi.ingest({
              source: 'manual',
              objects: [
                {
                  ref: 'e',
                  kind: 'enrichment',
                  status: 'done',
                  tlp: object.tlp,
                  attributes: cleanAttributes('enrichment', {
                    provider,
                    query,
                    resultSummary: summary,
                    resultUrl: url,
                    performedAt: new Date().toISOString(),
                  }),
                },
              ],
              relationships: [{ source: 'e', target: object.id, type: 'enriches' }],
            });
            setSummary('');
            setUrl('');
            await onLogged();
            return result.created
              ? 'Lookup logged.'
              : 'This provider and query were already logged; the entry was updated.';
          })
        }
      >
        Log lookup
      </Button>
    </Panel>
  );
}

function MergePanel({ object, onMerged }: { object: CtiDetail; onMerged: (target: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  if (!open) {
    return (
      <div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          <GitMerge /> Merge duplicate into another {TAXONOMY.kinds[object.kind].singular}…
        </Button>
      </div>
    );
  }
  return (
    <Panel
      title="Merge duplicate"
      icon={GitMerge}
      description={`Folds “${object.name}” into the record you pick: relationships move over, lists are unioned, its name becomes an alias and this record is deleted.`}
    >
      {action.alert}
      <ObjectSearch
        kinds={[object.kind]}
        exclude={object.id}
        label="Merge into"
        onPick={(target) => {
          if (!window.confirm(`Merge “${object.name}” into “${target.name}”? This cannot be undone.`)) return;
          void action.run(async () => {
            await ctiApi.merge(object.id, target.id);
            await onMerged(target.id);
          });
        }}
      />
      <Button variant="ghost" size="sm" className="mt-2" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </Panel>
  );
}

// ── Editor ───────────────────────────────────────────────────────────────────

type Draft = {
  name: string;
  status: string;
  tlp: Tlp;
  confidence: string;
  description: string;
  labels: string;
  firstSeen: string;
  lastSeen: string;
  attributes: Record<string, unknown>;
};

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

export function ObjectEditor({
  kind,
  existing,
  onCancel,
  onSaved,
}: {
  kind: CtiKind;
  existing?: CtiObject;
  onCancel: () => void;
  onSaved: (object: CtiObject) => Promise<void>;
}) {
  const spec = TAXONOMY.kinds[kind];
  const [draft, setDraft] = useState<Draft>(() => ({
    name: existing?.name ?? '',
    status: existing?.status ?? spec.statuses[0],
    tlp: existing?.tlp ?? (spec.private ? 'red' : TAXONOMY.defaultTlp),
    confidence: existing?.confidence === null || existing?.confidence === undefined ? '' : String(existing.confidence),
    description: existing?.description ?? '',
    labels: existing?.labels.join(', ') ?? '',
    firstSeen: day(existing?.firstSeen),
    lastSeen: day(existing?.lastSeen),
    attributes: { ...(kind === 'victim' && !existing ? { redacted: true } : {}), ...(existing?.attributes ?? {}) },
  }));
  const action = useAction();
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const setAttribute = (key: string, value: unknown) =>
    setDraft((current) => ({ ...current, attributes: { ...current.attributes, [key]: value } }));
  const nameOptional = spec.naturalKey !== 'name' && !spec.naturalKey.includes('name');

  const save = () =>
    action.run(async () => {
      const input: ObjectInput = {
        kind,
        name: draft.name.trim() || undefined,
        status: draft.status,
        tlp: draft.tlp,
        confidence: draft.confidence === '' ? null : Number(draft.confidence),
        description: draft.description,
        labels: draft.labels
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        firstSeen: draft.firstSeen || null,
        lastSeen: draft.lastSeen || null,
        attributes: cleanAttributes(kind, draft.attributes),
        revision: existing?.revision,
      };
      const saved = existing ? await ctiApi.update(existing.id, input) : await ctiApi.create(input);
      await onSaved(saved);
    });

  return (
    <Panel
      title={existing ? `Edit ${existing.name}` : `New ${spec.singular}`}
      actions={
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {spec.private && (
          <p className="rounded-md border border-warning/40 px-3 py-2 text-[13px]">
            Victim records are privacy-gated. Keep “Redact in every export” on unless the victim agreed to be named; the
            contact channel is never exported.
          </p>
        )}
        <FieldGroup legend="Record" columns={2}>
          <Field label={nameOptional ? 'Name (defaults to the value)' : 'Name'}>
            <Input value={draft.name} required={!nameOptional} onChange={(event) => set({ name: event.target.value })} />
          </Field>
          <Choice label="Status" value={draft.status} onChange={(status) => set({ status })} options={spec.statuses} />
          <Choice
            label="TLP"
            value={draft.tlp}
            onChange={(tlp) => set({ tlp: tlp as Tlp })}
            options={TLP_LEVELS}
            hint="Exports only include records at or below the TLP you choose."
          />
          <Field label="Confidence (0–100)">
            <Input
              type="number"
              min={0}
              max={100}
              value={draft.confidence}
              onChange={(event) => set({ confidence: event.target.value })}
            />
          </Field>
          <Field label="First seen">
            <Input type="date" value={draft.firstSeen} onChange={(event) => set({ firstSeen: event.target.value })} />
          </Field>
          <Field label="Last seen">
            <Input type="date" value={draft.lastSeen} onChange={(event) => set({ lastSeen: event.target.value })} />
          </Field>
        </FieldGroup>
        <FieldGroup legend={`${spec.singular[0].toUpperCase()}${spec.singular.slice(1)} details`} columns={2}>
          {Object.entries(spec.attributes)
            .filter(([, attribute]) => !attribute.readOnly)
            .map(([key, attribute]) => (
              <AttributeInput
                key={key}
                name={key}
                spec={attribute}
                value={draft.attributes[key]}
                onChange={(value) => setAttribute(key, value)}
              />
            ))}
        </FieldGroup>
        <FieldGroup legend="Notes">
          <Field label="Labels (comma-separated)">
            <Input
              value={draft.labels}
              onChange={(event) => set({ labels: event.target.value })}
              placeholder="tron-branch, npm"
            />
          </Field>
          <Field label="Description">
            <Textarea
              rows={4}
              value={draft.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Field>
        </FieldGroup>
        {action.alert}
        <div className="flex gap-2">
          <Button type="submit" disabled={action.busy}>
            {existing ? 'Save changes' : `Create ${spec.singular}`}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function AttributeInput({
  name,
  spec,
  value,
  onChange,
}: {
  name: string;
  spec: AttributeSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const label = spec.required ? `${spec.label} *` : spec.label;
  switch (spec.type) {
    case 'select':
      return (
        <Choice
          label={label}
          value={value ? String(value) : ''}
          onChange={onChange}
          options={spec.options ?? []}
          clearable={!spec.required}
        />
      );
    case 'boolean':
      return (
        <Field label={label}>
          <Checkbox
            aria-label={spec.label}
            checked={value === true}
            onCheckedChange={(checked) => onChange(checked === true)}
          />
        </Field>
      );
    case 'list':
      if (spec.format === 'attack-technique') return <TechniqueInput label={label} value={value} onChange={onChange} />;
      return (
        <Field label={label} hint="Comma or newline separated" className="sm:col-span-2">
          <Textarea
            rows={2}
            value={Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value)}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      );
    case 'date':
      return (
        <Field label={label}>
          <Input
            type="date"
            value={value ? String(value).slice(0, 10) : ''}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      );
    case 'datetime':
      return (
        <Field label={label}>
          <Input
            type="datetime-local"
            value={value ? String(value).slice(0, 16) : ''}
            onChange={(event) => onChange(event.target.value ? new Date(event.target.value).toISOString() : '')}
          />
        </Field>
      );
    case 'number':
      return (
        <Field label={label}>
          <Input
            type="number"
            value={value === undefined ? '' : String(value)}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      );
    default:
      return (
        <Field
          label={label}
          hint={spec.observable ? 'Defanged input (evil[.]com, hxxps://) is refanged on save.' : undefined}
          className={name === 'value' || spec.type === 'url' ? 'sm:col-span-2' : undefined}
        >
          <Input
            type={spec.type === 'url' ? 'url' : 'text'}
            required={spec.required}
            value={value === undefined ? '' : String(value)}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      );
  }
}

/** ATT&CK technique list with a name search over the bundled MITRE library. */
function TechniqueInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [query, setQuery] = useState('');
  const ids = (Array.isArray(value) ? value.map(String) : String(value ?? '').split(/[,\n]/))
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  const matches = searchTechniques(query, 8).filter((entry) => !ids.includes(entry.id));
  return (
    <Field label={label} hint="Search by ID or name; unknown IDs are kept but flagged." className="sm:col-span-2">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1">
          {ids.map((id) => (
            <Badge key={id} variant="secondary" className="gap-1">
              <span className="font-mono">{id}</span>
              {techniqueName(id) ?? <span className="text-warning">unknown</span>}
              <button
                type="button"
                aria-label={`Remove ${id}`}
                className="ml-1"
                onClick={() => onChange(ids.filter((item) => item !== id))}
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="T1059, JavaScript, phishing…"
          aria-label="Search ATT&CK techniques"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && /^T\d{4}(\.\d{3})?$/i.test(query.trim())) {
              event.preventDefault();
              onChange([...ids, query.trim().toUpperCase()]);
              setQuery('');
            }
          }}
        />
        {matches.length > 0 && (
          <ul className="max-h-48 overflow-y-auto rounded-md border border-border text-[13px]">
            {matches.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="w-full px-2 py-1 text-left hover:bg-muted/30"
                  onClick={() => {
                    onChange([...ids, entry.id]);
                    setQuery('');
                  }}
                >
                  <span className="font-mono">{entry.id}</span> {techniqueName(entry.id)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}
