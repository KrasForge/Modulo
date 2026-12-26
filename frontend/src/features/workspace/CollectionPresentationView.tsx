// Overview layouts for collections whose records have a natural shape: a board of stages for work
// that moves (manuscripts, claims), a catalogue for references (sources, citations, bookmarks), and
// quote cards for annotations. The generic overview in LifeCollectionView stays for everything else.
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, CalendarClock, ChevronDown, ExternalLink, Plus } from 'lucide-react';
import { Button, Progress, ScrollArea, cn } from '@/ui';
import type { CollectionPresentation, LifePluginConfig } from './lifeConfigs';
import type { LifeRecord } from './lifeStore';
import { isoDate } from './planner';
import { SearchInput, StatusBadge } from './viewkit';
import { useInHubTopBar } from './plugins/hubChrome';
import { bylineOf, matchesQuery, progressOf } from './collectionPresentation';

interface Props {
  config: LifePluginConfig & { presentation: CollectionPresentation };
  records: LifeRecord[];
  query: string;
  setQuery: (value: string) => void;
  statusFilter: string;
  setStatusFilter: (value: string) => void;
  open: (id: string) => void;
  create: () => void;
  /** Tool-specific controls (lookup, imports, handoffs) shown under the header. */
  band?: ReactNode;
  /** Extra per-record control in list rows, e.g. opening a saved snapshot. */
  rowAction?: (record: LifeRecord) => ReactNode;
}


function host(value: string) {
  try { return new URL(value).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function shortDate(value: string) {
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parsed);
}



export function CollectionPresentationView(props: Props) {
  const { config, records, query, setQuery, create, band } = props;
  const inHubTopBar = useInHubTopBar();
  const Icon = config.icon;
  const matching = useMemo(() => records.filter((record) => matchesQuery(record, query)), [records, query]);
  const openCount = records.filter((record) => !config.completedStatuses.includes(record.status)).length;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {inHubTopBar ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-5 pb-1 pt-4">
          <div className="min-w-0">
            <h2 className="sr-only">{config.title}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {records.length ? `${records.length} ${records.length === 1 ? config.singular : 'items'} · ${openCount} open` : config.description}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {records.length > 0 && <SearchInput value={query} onChange={setQuery} label={`Search ${config.title.toLocaleLowerCase()}`} />}
            <Button size="sm" onClick={create}><Plus />Add {config.singular}</Button>
          </div>
        </div>
      ) : (
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{config.title}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {records.length ? `${records.length} ${records.length === 1 ? config.singular : 'items'} · ${openCount} open` : config.description}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {records.length > 0 && <SearchInput value={query} onChange={setQuery} label={`Search ${config.title.toLocaleLowerCase()}`} />}
            <Button size="sm" onClick={create}><Plus />Add {config.singular}</Button>
          </div>
        </header>
      )}
      {band}

      {records.length === 0 ? (
        <EmptyCollection config={config} create={create} />
      ) : config.presentation.layout === 'board' ? (
        <Board {...props} records={matching} />
      ) : (
        <Catalogue {...props} records={matching} total={records} />
      )}
    </div>
  );
}

function EmptyCollection({ config, create }: { config: Props['config']; create: () => void }) {
  const Icon = config.icon;
  const stages = config.statuses.filter((status) => !config.completedStatuses.includes(status));
  const finish = config.completedStatuses[0];
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-md text-center">
        <span className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon className="size-5" /></span>
        <h3 className="mt-3 text-sm font-semibold">No {config.singular}s yet</h3>
        <p className="mt-1 text-sm text-muted-foreground">{config.description}</p>
        {config.presentation.layout === 'board' && (
          <p className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground" aria-label="Stages">
            {[...stages, ...(finish ? [finish] : [])].map((stage, index) => (
              <span key={stage} className="flex items-center gap-1.5">
                {index > 0 && <ArrowRight className="size-3" aria-hidden="true" />}
                <span className="rounded border border-border px-1.5 py-0.5">{stage}</span>
              </span>
            ))}
          </p>
        )}
        <Button size="sm" className="mt-5" onClick={create}><Plus />Add {config.singular}</Button>
      </div>
    </div>
  );
}

// ── Board ────────────────────────────────────────────────────────────────────

function Board({ config, records, open }: Props) {
  const [showClosed, setShowClosed] = useState(false);
  const columns = config.statuses.filter((status) => !config.completedStatuses.includes(status));
  const closed = records.filter((record) => config.completedStatuses.includes(record.status));
  const unknown = records.filter((record) => !config.statuses.includes(record.status));
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex min-h-full gap-3 p-4">
        {columns.map((status, index) => {
          const items = records.filter((record) => record.status === status || (index === 0 && unknown.includes(record)));
          return (
            <section key={status} aria-label={status} className="flex w-72 shrink-0 flex-col rounded-lg bg-muted/30">
              <h3 className="flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {status}<span className="tabular-nums">{items.length}</span>
              </h3>
              <div className="flex flex-col gap-2 px-2 pb-2">
                {items.map((record) => <BoardCard key={record.id} record={record} config={config} open={open} />)}
                {items.length === 0 && <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">Nothing here</p>}
              </div>
            </section>
          );
        })}
        {config.completedStatuses.length > 0 && (
          <section aria-label="Closed" className="flex w-72 shrink-0 flex-col rounded-lg border border-dashed border-border">
            <button type="button" onClick={() => setShowClosed((value) => !value)} aria-expanded={showClosed}
              className="flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground">
              <span>{config.completedStatuses.join(' / ')}</span>
              <span className="flex items-center gap-1 tabular-nums">{closed.length}<ChevronDown className={cn('size-3.5 transition-transform', showClosed && 'rotate-180')} /></span>
            </button>
            {showClosed && (
              <div className="flex flex-col gap-2 px-2 pb-2">
                {closed.map((record) => <BoardCard key={record.id} record={record} config={config} open={open} showStatus />)}
              </div>
            )}
          </section>
        )}
      </div>
    </ScrollArea>
  );
}

function BoardCard({ record, config, open, showStatus }: { record: LifeRecord; config: Props['config']; open: (id: string) => void; showStatus?: boolean }) {
  const presentation = config.presentation;
  const today = isoDate(new Date());
  const excerpt = presentation.excerpt ? record.values[presentation.excerpt]?.trim() : '';
  const byline = bylineOf(record, config);
  const progress = progressOf(record, presentation);
  const steps = record.checklist.length ? record.checklist.filter((item) => item.done).length : null;
  const overdue = Boolean(record.date && record.date < today && !config.completedStatuses.includes(record.status));
  return (
    <button type="button" onClick={() => open(record.id)} aria-label={`Open ${record.title}`}
      className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-3 text-left shadow-sm transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium leading-snug">{record.title}</span>
        {showStatus && <StatusBadge status={record.status} completedStatuses={config.completedStatuses} />}
      </span>
      {excerpt && <span className="line-clamp-2 text-xs text-muted-foreground">{excerpt}</span>}
      {progress && (
        <span className="flex items-center gap-2">
          <Progress value={progress.value} className="h-1 flex-1" />
          <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{progress.label}</span>
        </span>
      )}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xxs text-muted-foreground">
        <span className="rounded bg-muted px-1.5 py-0.5">{record.category}</span>
        {byline && <span className="truncate">{byline}</span>}
        {record.date && (
          <span className={cn('flex items-center gap-1', overdue && 'text-warning')}>
            <CalendarClock className="size-3" aria-hidden="true" />{shortDate(record.date)}
          </span>
        )}
        {steps != null && <span className="tabular-nums">{steps}/{record.checklist.length}</span>}
      </span>
    </button>
  );
}

// ── Library and quotes ───────────────────────────────────────────────────────

function Catalogue({ config, records, total, statusFilter, setStatusFilter, open, rowAction }: Props & { total: LifeRecord[] }) {
  const counts = new Map<string, number>();
  for (const record of total) counts.set(record.status, (counts.get(record.status) ?? 0) + 1);
  const shown = statusFilter === 'All' ? records : records.filter((record) => record.status === statusFilter);
  const tabs = ['All', ...config.statuses.filter((status) => counts.has(status))];
  return (
    <>
      <nav aria-label="Filter by status" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-1.5">
        {tabs.map((status) => (
          <button key={status} type="button" onClick={() => setStatusFilter(status)} aria-pressed={statusFilter === status}
            className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors',
              statusFilter === status ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {status}<span className="ml-1.5 tabular-nums text-muted-foreground">{status === 'All' ? total.length : counts.get(status)}</span>
          </button>
        ))}
      </nav>
      <ScrollArea className="min-h-0 flex-1">
        {shown.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">Nothing matches.</p>
        ) : config.presentation.layout === 'quotes' ? (
          <div className="grid gap-3 p-4 md:grid-cols-2 2xl:grid-cols-3">
            {shown.map((record) => <QuoteCard key={record.id} record={record} config={config} open={open} />)}
          </div>
        ) : (
          <ul className="mx-auto max-w-5xl divide-y divide-border">
            {shown.map((record) => <LibraryRow key={record.id} record={record} config={config} open={open} rowAction={rowAction} />)}
          </ul>
        )}
      </ScrollArea>
    </>
  );
}

function LibraryRow({ record, config, open, rowAction }: { record: LifeRecord; config: Props['config']; open: (id: string) => void; rowAction?: Props['rowAction'] }) {
  const presentation = config.presentation;
  const byline = bylineOf(record, config);
  const excerpt = presentation.excerpt ? record.values[presentation.excerpt]?.trim() : '';
  const url = presentation.link ? record.values[presentation.link]?.trim() ?? '' : '';
  const site = /^https?:\/\//i.test(url) ? host(url) : '';
  return (
    <li className="flex items-start gap-3 px-4 py-3 hover:bg-muted/20">
      <button type="button" onClick={() => open(record.id)} aria-label={`Open ${record.title}`} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate text-sm font-medium">{record.title}</span>
        {byline && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{byline}</span>}
        {excerpt && <span className="mt-1 line-clamp-1 text-xs italic text-muted-foreground">{excerpt}</span>}
      </button>
      <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-xxs text-muted-foreground sm:inline">{record.category}</span>
      {site && (
        <a href={url} target="_blank" rel="noreferrer" className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground md:flex">
          {site}<ExternalLink className="size-3" aria-hidden="true" />
        </a>
      )}
      {rowAction?.(record)}
      <StatusBadge status={record.status} completedStatuses={config.completedStatuses} />
    </li>
  );
}

function QuoteCard({ record, config, open }: { record: LifeRecord; config: Props['config']; open: (id: string) => void }) {
  const presentation = config.presentation;
  const excerpt = presentation.excerpt ? record.values[presentation.excerpt]?.trim() : '';
  const note = presentation.note ? record.values[presentation.note]?.trim() : '';
  const byline = bylineOf(record, config);
  return (
    <button type="button" onClick={() => open(record.id)} aria-label={`Open ${record.title}`}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <blockquote className="line-clamp-5 border-l-2 border-primary/60 pl-3 text-sm leading-relaxed">{excerpt || record.title}</blockquote>
      {note && <p className="line-clamp-2 text-xs text-muted-foreground">{note}</p>}
      <span className="mt-auto flex items-center gap-2 pt-1 text-xxs text-muted-foreground">
        <span className="rounded bg-muted px-1.5 py-0.5">{record.category}</span>
        <span className="min-w-0 flex-1 truncate">{byline || (excerpt ? record.title : '')}</span>
        <StatusBadge status={record.status} completedStatuses={config.completedStatuses} />
      </span>
    </button>
  );
}
