import { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BriefcaseBusiness,
  Columns3,
  Download,
  ExternalLink,
  FileText,
  History,
  Paperclip,
  Plus,
  Search,
  Star,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Badge, Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea, cn } from '@/ui';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { CareerAutomation, PrepareApplication } from './CareerAutomation';
import { isoDate } from './planner';
import { useJobApplicationsStore } from './usePluginDataStores';
import {
  APPLICATION_STAGES,
  FUNNEL_STAGES,
  APPLICATION_STATUSES,
  CLOSED_STATUSES,
  DOCUMENT_KINDS,
  DOCUMENT_LABEL,
  EMPLOYMENT_TYPES,
  EVENT_KINDS,
  SOURCES,
  WORK_MODELS,
  addDocument,
  addEvent,
  applicationStats,
  blankApplication,
  daysUntil,
  deadlineState,
  documentFileId,
  documentsOf,
  funnelStage,
  isClosed,
  label,
  missingDocuments,
  needsFollowUp,
  newApplicationId,
  removeApplication,
  removeDocument,
  removeEvent,
  setStatus,
  sortApplications,
  timeline,
  toggleStar,
  upsertApplication,
  type ApplicationDocument,
  type ApplicationStatus,
  type DocumentKind,
  type EmploymentType,
  type EventKind,
  type JobApplication,
  type JobApplicationsData,
  type Sort,
  type SortKey,
  type WorkModel,
} from './jobApplications';

/** As in com.modulo.career. */
const BEFORE_SENDING: readonly string[] = ['Saved', 'Preparing'];

type Persist = (update: (current: JobApplicationsData) => JobApplicationsData) => boolean;
type Scope = 'open' | 'starred' | 'closed' | 'all';
type Layout = 'table' | 'board' | 'funnel';

const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

const STATUS_TONE: Record<ApplicationStatus, string> = {
  Saved: 'border-border bg-surface-2 text-muted-foreground',
  Preparing: 'border-warning/35 bg-warning/15 text-warning',
  Applied: 'border-primary/35 bg-primary/15 text-primary',
  Interviewing: 'border-primary/45 bg-primary/20 text-primary',
  Offer: 'border-success/35 bg-success/15 text-success',
  Accepted: 'border-success/45 bg-success/20 text-success',
  Rejected: 'border-destructive/35 bg-destructive/15 text-destructive',
  Withdrawn: 'border-border bg-surface-2 text-muted-foreground',
  Expired: 'border-border bg-surface-2 text-muted-foreground',
};

const STAGE_DOT: Record<(typeof APPLICATION_STAGES)[number], string> = {
  Saved: 'bg-muted-foreground',
  Preparing: 'bg-warning',
  Applied: 'bg-primary/80',
  Interviewing: 'bg-primary',
  Offer: 'bg-success',
};

const nextPipelineStage = (status: ApplicationStatus): ApplicationStatus | null => {
  const index = (APPLICATION_STAGES as readonly string[]).indexOf(status);
  if (index < 0 || index >= APPLICATION_STAGES.length - 1) return null;
  return APPLICATION_STAGES[index + 1];
};

function DeadlineBadge({ application, today }: { application: JobApplication; today: string }) {
  const state = deadlineState(application, today);
  if (state === 'none' || !application.deadline) return null;
  const days = daysUntil(application.deadline, today);
  const text =
    state === 'passed'
      ? 'Deadline passed'
      : state === 'today'
        ? 'Deadline today'
        : `Deadline in ${plural(days, 'day')}`;
  return (
    <Badge variant={state === 'later' ? 'outline' : state === 'soon' ? 'warning' : 'destructive'} className="text-[10px]">
      {text}
    </Badge>
  );
}

/** CV & Anschreiben readiness chips; flags missing docs once an application is being prepared. */
function DocumentChips({ application }: { application: JobApplication }) {
  const missing = missingDocuments(application);
  return (
    <span className="flex flex-wrap gap-1">
      {(['CV', 'Anschreiben'] as const).map((kind) => {
        const has = documentsOf(application, kind).length > 0;
        return (
          <span
            key={kind}
            className={cn(
              'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium',
              has
                ? 'border-success/35 bg-success/10 text-success'
                : missing.includes(kind)
                  ? 'border-warning/45 bg-warning/10 text-warning'
                  : 'border-border bg-surface/60 text-muted-foreground',
            )}
          >
            <Paperclip className="size-2.5" aria-hidden="true" />
            {kind}
            {has || !missing.includes(kind) ? '' : ' missing'}
          </span>
        );
      })}
    </span>
  );
}

// ── Documents ──────────────────────────────────────────────────────────────

async function openDocument(document: ApplicationDocument) {
  const { attachmentUrl } = await import('./attachmentBlobs');
  const url = await attachmentUrl(document.fileId);
  if (!url) throw new Error('The file is no longer on the server.');
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function downloadDocument(document: ApplicationDocument) {
  const { getAttachment } = await import('./attachmentBlobs');
  const stored = await getAttachment(document.fileId);
  if (!stored) throw new Error('The file is no longer on the server.');
  const url = URL.createObjectURL(stored.blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = document.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function DocumentSlot({
  application,
  kind,
  persist,
}: {
  application: JobApplication;
  kind: DocumentKind;
  persist: Persist;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmDocId, setConfirmDocId] = useState<string | null>(null);
  const files = documentsOf(application, kind);
  const missing = missingDocuments(application).includes(kind);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File) =>
    run(async () => {
      const { putAttachment } = await import('./attachmentBlobs');
      const id = newApplicationId('doc');
      const fileId = documentFileId(application.id, id);
      const stored = await putAttachment(fileId, file);
      const saved = persist(
        addDocument(application.id, {
          id,
          kind,
          fileId,
          name: stored.name || file.name,
          contentType: stored.type || file.type,
          size: stored.size || file.size,
          uploadedAt: new Date().toISOString(),
        }),
      );
      if (!saved) {
        const { deleteAttachment } = await import('./attachmentBlobs');
        await deleteAttachment(fileId).catch(() => undefined);
        throw new Error('Could not save the application; the upload was discarded.');
      }
    });

  const remove = (document: ApplicationDocument) =>
    run(async () => {
      const { deleteAttachment } = await import('./attachmentBlobs');
      await deleteAttachment(document.fileId);
      persist(removeDocument(application.id, document.id));
      setConfirmDocId(null);
    });

  return (
    <div
      className={cn(
        'flex flex-col gap-1.5 rounded-lg border bg-background/70 p-2.5',
        missing ? 'border-warning/45' : 'border-border/80',
      )}
      data-testid={`slot-${kind}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h4 className="truncate text-xs font-medium text-foreground">{DOCUMENT_LABEL[kind]}</h4>
        </div>
        <Button
          size="sm"
          variant={files.length ? 'ghost' : 'outline'}
          className="h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <Upload className="size-3" aria-hidden="true" />
          {busy ? 'Uploading…' : files.length ? 'Add version' : 'Upload'}
        </Button>
        <input
          ref={input}
          type="file"
          className="sr-only"
          aria-label={`Upload ${DOCUMENT_LABEL[kind]}`}
          accept=".pdf,.doc,.docx,.odt,.txt,.md,.png,.jpg,.jpeg"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}
        />
      </div>

      {files.length === 0 ? (
        <p className={cn('text-[11px]', missing ? 'text-warning' : 'text-muted-foreground')}>
          {missing ? `No ${kind} attached yet.` : 'Nothing attached.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {[...files].reverse().map((document, index) => (
            <li key={document.id} className="flex items-center gap-1.5 rounded bg-surface/50 px-1.5 py-1 text-xs">
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left font-medium text-primary hover:underline"
                onClick={() => void run(() => openDocument(document))}
              >
                {document.name}
              </button>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {[index === 0 && files.length > 1 ? 'latest' : '', formatBytes(document.size)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <button
                type="button"
                aria-label={`Download ${document.name}`}
                onClick={() => void run(() => downloadDocument(document))}
                className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-foreground"
              >
                <Download className="size-3" />
              </button>
              {confirmDocId === document.id ? (
                <span className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void remove(document)}
                    className="text-[10px] font-semibold text-destructive hover:underline"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDocId(null)}
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Remove ${document.name}`}
                  onClick={() => setConfirmDocId(document.id)}
                  className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p className="text-[11px] text-destructive" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}

// ── Activity Timeline ──────────────────────────────────────────────────────

function InlineTimeline({
  application,
  persist,
  today,
}: {
  application: JobApplication;
  persist: Persist;
  today: string;
}) {
  const [kind, setKind] = useState<EventKind>('Interview');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');

  const add = () => {
    if (
      persist(
        addEvent(application.id, {
          id: newApplicationId('event'),
          date: date || today,
          kind,
          note: note.trim() || undefined,
        }),
      )
    ) {
      setNote('');
    }
  };

  const events = timeline(application);

  return (
    <section className="space-y-2" aria-label="Activity timeline">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <History className="size-3" aria-hidden="true" />
          <span>Activity Timeline</span>
        </div>
        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{events.length}</span>
      </div>

      <div className="space-y-1.5 rounded-lg border border-border/80 bg-background/70 p-2">
        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="Event type"
            value={kind}
            onChange={(event) => setKind(event.target.value as EventKind)}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
          >
            {EVENT_KINDS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <input
            type="date"
            aria-label="Event date"
            value={date}
            onChange={(event) => setDate(event.target.value || today)}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            value={note}
            placeholder="Who, what was said, next step…"
            aria-label="Event note"
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
            className="h-7 bg-background text-xs"
          />
          <Button size="sm" variant="outline" className="h-7 shrink-0 px-2 text-[11px]" onClick={add}>
            <Plus className="size-3" aria-hidden="true" />
            Log event
          </Button>
        </div>
      </div>

      {events.length === 0 ? (
        <p className="px-1 text-[11px] text-muted-foreground">No events logged yet.</p>
      ) : (
        <ol className="ml-1.5 flex flex-col gap-1.5 border-l border-border pl-3">
          {events.map((event) => (
            <li key={event.id} className="group relative flex items-start gap-2 text-xs">
              <span
                className="absolute -left-[17px] top-1.5 size-2 rounded-full border border-background bg-primary/70"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-foreground">{event.kind}</span>
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{event.date}</span>
                </div>
                {event.note && <p className="mt-0.5 break-words text-[11px] text-muted-foreground">{event.note}</p>}
              </div>
              <button
                type="button"
                aria-label={`Remove ${event.kind} on ${event.date}`}
                onClick={() => persist(removeEvent(application.id, event.id))}
                className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus:opacity-100"
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ── Kanban Board ───────────────────────────────────────────────────────────

const sortForStage = (a: JobApplication, b: JobApplication) =>
  (a.deadline ?? a.nextActionOn ?? '9999').localeCompare(b.deadline ?? b.nextActionOn ?? '9999') ||
  b.createdAt.localeCompare(a.createdAt);

function BoardCard({
  application,
  selected,
  today,
  persist,
  onSelect,
}: {
  application: JobApplication;
  selected: boolean;
  today: string;
  persist: Persist;
  onSelect: () => void;
}) {
  const followUp = needsFollowUp(application, today);
  const nextStage = nextPipelineStage(application.status);
  const url = safeExternalUrl(application.vacancyUrl);

  return (
    <article
      data-testid="application-card"
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest('button,a')) onSelect();
      }}
      className={cn(
        'group flex cursor-pointer flex-col gap-2 rounded-lg border bg-background p-2.5 transition-colors',
        selected
          ? 'border-primary/45 bg-primary/[0.04] ring-1 ring-primary/30'
          : 'border-border hover:border-border-strong',
      )}
    >
      <div className="flex items-start justify-between gap-1.5">
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="truncate text-xs font-semibold text-foreground">
            {application.company || 'Unknown company'}
          </div>
          <div className="line-clamp-2 text-[11px] text-muted-foreground">
            {[application.role, application.location, application.workModel].filter(Boolean).join(' · ') || '—'}
          </div>
        </button>
        <button
          type="button"
          aria-pressed={Boolean(application.starred)}
          aria-label={`${application.starred ? 'Unstar' : 'Star'} ${label(application)}`}
          onClick={(event) => {
            event.stopPropagation();
            persist(toggleStar(application.id));
          }}
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-surface hover:text-foreground"
        >
          <Star className={cn('size-3.5', application.starred ? 'fill-warning text-warning' : '')} />
        </button>
      </div>

      {(deadlineState(application, today) !== 'none' || followUp || application.nextActionOn) && (
        <div className="flex flex-wrap gap-1">
          <DeadlineBadge application={application} today={today} />
          {followUp && (
            <Badge variant="warning" className="text-[10px]">
              Follow up
            </Badge>
          )}
          {application.nextActionOn && !followUp && (
            <Badge variant="outline" className="text-[10px]">
              {application.nextAction ? `${application.nextAction} · ` : 'Next: '}
              {application.nextActionOn}
            </Badge>
          )}
        </div>
      )}

      {application.pipeline?.fitScore !== undefined && (
        <div className="flex flex-wrap gap-1">
          <Badge variant="outline" className="text-[10px]">
            Fit {Math.round(application.pipeline.fitScore * 100)} %
          </Badge>
          {application.pipeline.compUnverified && (
            <Badge variant="warning" className="text-[10px]">
              No salary given
            </Badge>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-1.5 pt-0.5">
        <DocumentChips application={application} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`Open vacancy for ${label(application)}`}
              onClick={(event) => event.stopPropagation()}
              className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-foreground"
            >
              <ExternalLink className="size-3" />
            </a>
          )}
          {nextStage && (
            <button
              type="button"
              title={`Move to ${nextStage}`}
              aria-label={`Advance ${label(application)} to ${nextStage}`}
              onClick={(event) => {
                event.stopPropagation();
                persist(setStatus(application.id, nextStage, today));
              }}
              className="inline-flex items-center gap-0.5 rounded border border-border bg-surface/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
            >
              <span>{nextStage}</span>
              <ArrowRight className="size-2.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function PipelineBoard({
  applications,
  funnel,
  selectedId,
  today,
  persist,
  onSelect,
}: {
  applications: JobApplication[];
  /** Columns of the automatic pipeline instead of the ones to work by hand. */
  funnel?: boolean;
  selectedId: string | null;
  today: string;
  persist: Persist;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      className="flex h-full min-h-[20rem] snap-x gap-3 overflow-x-auto pb-2"
      role="list"
      aria-label="Application pipeline"
    >
      {(funnel ? FUNNEL_STAGES : APPLICATION_STAGES).map((stage) => {
        const items = applications
          .filter((item) => (funnel ? funnelStage(item) : item.status) === stage)
          .sort(funnel ? (a, b) => (b.pipeline?.fitScore ?? -1) - (a.pipeline?.fitScore ?? -1) || sortForStage(a, b) : sortForStage);
        return (
          <section
            key={stage}
            role="listitem"
            aria-label={stage}
            className="flex w-60 shrink-0 snap-start flex-col rounded-xl border border-border/70 bg-surface/25 xl:w-auto xl:min-w-[13.5rem] xl:flex-1"
          >
            <header className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className={cn('size-2 rounded-full', (STAGE_DOT as Record<string, string>)[stage] ?? 'bg-primary/60')} aria-hidden="true" />
                <span className="text-xs font-semibold text-foreground">{stage}</span>
              </div>
              <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
                {items.length}
              </span>
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
              {items.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border/50 py-6 text-[11px] text-muted-foreground">
                  No roles
                </div>
              ) : (
                items.map((item) => (
                  <BoardCard
                    key={item.id}
                    application={item}
                    selected={selectedId === item.id}
                    today={today}
                    persist={persist}
                    onSelect={() => onSelect(item.id)}
                  />
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ── Sortable Pipeline Table ────────────────────────────────────────────────

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'starred', label: 'Starred', className: 'w-9' },
  { key: 'company', label: 'Company' },
  { key: 'role', label: 'Role' },
  { key: 'location', label: 'Location' },
  { key: 'status', label: 'Status', className: 'w-36' },
  { key: 'deadline', label: 'Deadline', className: 'w-32' },
  { key: 'documents', label: 'Documents', className: 'w-44' },
  { key: 'next', label: 'Next step' },
];

function SortHead({
  column,
  sort,
  onSort,
}: {
  column: (typeof COLUMNS)[number];
  sort: Sort;
  onSort: (key: SortKey) => void;
}) {
  const active = sort.key === column.key;
  const Arrow = sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <TableHead
      className={cn('h-9 whitespace-nowrap px-2.5', column.className)}
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(column.key)}
        className={cn(
          'inline-flex items-center gap-1 rounded text-[11px] font-semibold uppercase tracking-wide hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        {column.key === 'starred' ? (
          <>
            <Star className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{column.label}</span>
          </>
        ) : (
          column.label
        )}
        {active && <Arrow className="size-3" aria-hidden="true" />}
      </button>
    </TableHead>
  );
}

function PipelineTable({
  applications,
  selectedId,
  today,
  persist,
  onSelect,
}: {
  applications: JobApplication[];
  selectedId: string | null;
  today: string;
  persist: Persist;
  onSelect: (id: string) => void;
}) {
  const [sort, setSort] = useState<Sort>({ key: 'status', direction: 'asc' });
  const rows = useMemo(() => sortApplications(applications, sort), [applications, sort]);
  const onSort = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' },
    );

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12 text-xs text-muted-foreground">
        No applications match the current filter.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background">
      <Table className="text-xs" aria-label="Applications">
        <TableHeader className="sticky top-0 z-10 bg-surface/60">
          <TableRow>
            {COLUMNS.map((column) => (
              <SortHead key={column.key} column={column} sort={sort} onSort={onSort} />
            ))}
            <TableHead className="h-9 w-9 px-2">
              <span className="sr-only">Vacancy link</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((item) => {
            const followUp = needsFollowUp(item, today);
            const selected = selectedId === item.id;
            const url = safeExternalUrl(item.vacancyUrl);
            return (
              <TableRow
                key={item.id}
                data-testid="application-row"
                className={cn(
                  'cursor-pointer transition-colors',
                  selected ? 'bg-primary/[0.06]' : 'hover:bg-surface/40',
                  isClosed(item) && 'text-muted-foreground',
                )}
                onClick={(event) => {
                  if (!(event.target as HTMLElement).closest('button,a,select')) onSelect(item.id);
                }}
              >
                <TableCell className="px-2 py-1.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-pressed={Boolean(item.starred)}
                    aria-label={`${item.starred ? 'Unstar' : 'Star'} ${label(item)}`}
                    onClick={() => persist(toggleStar(item.id))}
                  >
                    <Star className={cn('size-3.5', item.starred ? 'fill-warning text-warning' : 'text-muted-foreground')} />
                  </Button>
                </TableCell>
                <TableCell className="max-w-[13rem] px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    className="block max-w-full truncate text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {item.company || '—'}
                  </button>
                </TableCell>
                <TableCell className="max-w-[18rem] px-2.5 py-1.5">
                  <span className="line-clamp-2 text-foreground/90">{item.role || '—'}</span>
                </TableCell>
                <TableCell className="max-w-[12rem] px-2.5 py-1.5 text-muted-foreground">
                  <span className="line-clamp-1">
                    {[
                      item.location,
                      item.workModel && !item.location?.includes(item.workModel) ? item.workModel : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </span>
                </TableCell>
                <TableCell className="px-2 py-1">
                  <select
                    aria-label={`Status of ${label(item)}`}
                    value={item.status}
                    onChange={(event) => persist(setStatus(item.id, event.target.value as ApplicationStatus, today))}
                    className={cn(
                      'h-7 w-full min-w-[7.75rem] rounded-md border px-2 text-[11px] font-medium outline-none focus:border-primary',
                      STATUS_TONE[item.status],
                    )}
                  >
                    {APPLICATION_STATUSES.map((status) => (
                      <option key={status} value={status} className="bg-background text-foreground">
                        {status}
                      </option>
                    ))}
                  </select>
                </TableCell>
                <TableCell className="whitespace-nowrap px-2.5 py-1.5 tabular-nums">
                  {deadlineState(item, today) !== 'none' ? (
                    <DeadlineBadge application={item} today={today} />
                  ) : (
                    <span className="text-muted-foreground">{item.deadline ?? '—'}</span>
                  )}
                </TableCell>
                <TableCell className="px-2.5 py-1.5">
                  <DocumentChips application={item} />
                </TableCell>
                <TableCell className="max-w-[14rem] px-2.5 py-1.5">
                  {followUp ? (
                    <Badge variant="warning" className="text-[10px]">
                      Follow up
                    </Badge>
                  ) : (
                    <span className="line-clamp-1 text-muted-foreground">
                      {[item.nextAction, item.nextActionOn].filter(Boolean).join(' · ') || '—'}
                    </span>
                  )}
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex text-muted-foreground hover:text-foreground"
                      aria-label={`Open vacancy for ${label(item)}`}
                    >
                      <ExternalLink className="size-3.5" />
                    </a>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

// ── Live Inspector ─────────────────────────────────────────────────────────

function ApplicationInspector({
  application,
  today,
  persist,
  onDelete,
}: {
  application: JobApplication;
  today: string;
  persist: Persist;
  onDelete: (application: JobApplication) => Promise<void>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const patch = (changes: Partial<JobApplication>) => {
    persist(upsertApplication({ ...application, ...changes }));
  };

  const opt = (value: string) => (value.length > 0 ? value : undefined);
  const url = safeExternalUrl(application.vacancyUrl);
  const followUp = needsFollowUp(application, today);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Inspector Header */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface/40 px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              aria-pressed={Boolean(application.starred)}
              aria-label={`${application.starred ? 'Unstar' : 'Star'} selected application`}
              onClick={() => persist(toggleStar(application.id))}
              className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-foreground"
            >
              <Star className={cn('size-4', application.starred ? 'fill-warning text-warning' : '')} />
            </button>
            <span
              className={cn(
                'rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                STATUS_TONE[application.status],
              )}
            >
              {application.status}
            </span>
            <DeadlineBadge application={application} today={today} />
            {followUp && (
              <Badge variant="warning" className="text-[10px]">
                Follow up
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label="Open posting URL"
                className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-primary"
              >
                <ExternalLink className="size-3.5" />
              </a>
            )}
            {confirmDelete ? (
              <div className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    void onDelete(application);
                  }}
                  className="text-[11px] font-semibold text-destructive hover:underline"
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label={`Delete ${label(application)}`}
                onClick={() => setConfirmDelete(true)}
                className="rounded p-1 text-muted-foreground hover:bg-surface hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <input
            aria-label="Edit company"
            value={application.company}
            onChange={(event) => patch({ company: event.target.value })}
            placeholder="Company name"
            className="w-full bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground/50 focus:underline"
          />
          <input
            aria-label="Edit role"
            value={application.role}
            onChange={(event) => patch({ role: event.target.value })}
            placeholder="Role title"
            className="w-full bg-transparent text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
          />
        </div>
      </div>

      {/* Scrollable Inspector Content */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3">
        {/* Stage Pill Switcher */}
        <section className="space-y-1.5" aria-label="Move to stage">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Stage</div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Move to stage">
            {[...APPLICATION_STAGES, ...CLOSED_STATUSES].map((status) => {
              const active = application.status === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  onClick={() => persist(setStatus(application.id, status, today))}
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                    active
                      ? STATUS_TONE[status]
                      : 'border-border/70 bg-background text-muted-foreground hover:bg-surface hover:text-foreground',
                  )}
                >
                  {status}
                </button>
              );
            })}
          </div>
        </section>

        {BEFORE_SENDING.includes(application.status) && (
          <PrepareApplication key={application.id} applicationId={application.id} hasText={Boolean(application.vacancyText)} cvId={application.cvId} onCv={(cvId) => patch({ cvId })} />
        )}

        {/* Documents */}
        <section className="space-y-2" aria-label="Documents">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Paperclip className="size-3" aria-hidden="true" />
              <span>Documents</span>
            </div>
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
              {plural(application.documents.length, 'file')}
            </span>
          </div>
          {DOCUMENT_KINDS.map((kind) => (
            <DocumentSlot key={kind} application={application} kind={kind} persist={persist} />
          ))}
        </section>

        {/* Vacancy Metadata */}
        <section className="space-y-2.5" aria-label="Application details">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Vacancy & Terms
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Work model</span>
              <select
                value={application.workModel ?? ''}
                onChange={(event) => patch({ workModel: (event.target.value || undefined) as WorkModel | undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="">Not set</option>
                {WORK_MODELS.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Employment</span>
              <select
                value={application.employmentType ?? ''}
                onChange={(event) =>
                  patch({ employmentType: (event.target.value || undefined) as EmploymentType | undefined })
                }
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="">Not set</option>
                {EMPLOYMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Salary</span>
              <Input
                value={application.salary ?? ''}
                placeholder="e.g. 75–85k €"
                onChange={(event) => patch({ salary: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Location</span>
              <Input
                value={application.location ?? ''}
                placeholder="City / Country"
                onChange={(event) => patch({ location: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Deadline</span>
              <input
                type="date"
                value={application.deadline ?? ''}
                onChange={(event) => patch({ deadline: event.target.value || undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Applied on</span>
              <input
                type="date"
                value={application.appliedOn ?? ''}
                onChange={(event) => patch({ appliedOn: event.target.value || undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              />
            </label>

            <label className="col-span-2 space-y-1 text-[11px]">
              <span className="flex items-center justify-between text-muted-foreground">
                <span>Posting URL</span>
                {url && (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-0.5 text-primary hover:underline"
                  >
                    Open
                    <ExternalLink className="size-2.5" />
                  </a>
                )}
              </span>
              <Input
                type="url"
                inputMode="url"
                value={application.vacancyUrl ?? ''}
                placeholder="https://…"
                onChange={(event) => patch({ vacancyUrl: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Next step</span>
              <Input
                value={application.nextAction ?? ''}
                placeholder="Follow up, prep…"
                onChange={(event) => patch({ nextAction: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Next step on</span>
              <input
                type="date"
                value={application.nextActionOn ?? ''}
                onChange={(event) => patch({ nextActionOn: event.target.value || undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Day block</span>
              <select
                value={application.blockId ?? ''}
                onChange={(event) => patch({ blockId: (event.target.value || undefined) as DayBlockId | undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="">Not in calendar</option>
                {DAY_BLOCKS.map((block) => (
                  <option key={block.id} value={block.id}>
                    {block.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Found via</span>
              <select
                value={application.source ?? ''}
                onChange={(event) => patch({ source: event.target.value || undefined })}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="">Not set</option>
                {SOURCES.map((source) => (
                  <option key={source} value={source}>
                    {source}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Reference</span>
              <Input
                value={application.reference ?? ''}
                placeholder="Kennziffer"
                onChange={(event) => patch({ reference: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Contact name</span>
              <Input
                value={application.contactName ?? ''}
                placeholder="Recruiter / Lead"
                onChange={(event) => patch({ contactName: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Contact email</span>
              <Input
                type="email"
                value={application.contactEmail ?? ''}
                onChange={(event) => patch({ contactEmail: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="text-muted-foreground">Contact phone</span>
              <Input
                type="tel"
                value={application.contactPhone ?? ''}
                onChange={(event) => patch({ contactPhone: opt(event.target.value) })}
                className="h-7 bg-background text-xs"
              />
            </label>
          </div>
        </section>

        {/* Activity Timeline */}
        <InlineTimeline application={application} persist={persist} today={today} />

        {/* Notes */}
        <section className="space-y-1.5">
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Notes</span>
            <Textarea
              rows={3}
              value={application.notes ?? ''}
              placeholder="Interview takeaways, compensation notes, questions to ask…"
              onChange={(event) => patch({ notes: opt(event.target.value) })}
              className="bg-background text-xs"
            />
          </label>

          <details className="rounded-lg border border-border/80 bg-background/60 p-2 text-xs">
            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
              Saved posting text {application.vacancyText ? `(${application.vacancyText.length} chars)` : ''}
            </summary>
            <Textarea
              rows={4}
              value={application.vacancyText ?? ''}
              placeholder="Paste the original posting text so it stays accessible if the ad goes offline…"
              onChange={(event) => patch({ vacancyText: opt(event.target.value) })}
              className="mt-2 bg-background text-xs"
            />
          </details>
        </section>
      </div>
    </div>
  );
}

// ── Studio View ────────────────────────────────────────────────────────────

export function JobApplicationsView() {
  const [data, setData] = useJobApplicationsStore();
  const persist: Persist = (update) => setData(update);
  const today = isoDate(new Date());

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('open');
  const [layout, setLayout] = useState<Layout>('table');
  const [query, setQuery] = useState('');
  const [automation, setAutomation] = useState(false);

  // Inline quick-add vacancy bar state
  const [quickCompany, setQuickCompany] = useState('');
  const [quickRole, setQuickRole] = useState('');
  const [quickUrl, setQuickUrl] = useState('');
  const companyInputRef = useRef<HTMLInputElement>(null);

  const stats = applicationStats(data, today);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.applications.filter(
      (item) =>
        !needle ||
        [item.company, item.role, item.location, item.reference, item.contactName, item.notes].some((value) =>
          value?.toLowerCase().includes(needle),
        ),
    );
  }, [data.applications, query]);

  const active = matches.filter((item) => !isClosed(item));
  const starred = matches.filter((item) => item.starred);
  const closed = matches
    .filter(isClosed)
    .sort((a, b) => (b.appliedOn ?? b.createdAt).localeCompare(a.appliedOn ?? a.createdAt));

  const inScope =
    scope === 'open' ? active : scope === 'starred' ? starred : scope === 'closed' ? closed : matches;

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return data.applications.find((item) => item.id === selectedId) ?? null;
  }, [data.applications, selectedId]);

  const addQuickApplication = () => {
    const company = quickCompany.trim();
    const role = quickRole.trim();
    if (!company && !role) {
      companyInputRef.current?.focus();
      return;
    }
    const application: JobApplication = {
      ...blankApplication(today),
      company,
      role,
      vacancyUrl: quickUrl.trim() || undefined,
    };
    if (persist(upsertApplication(application))) {
      setQuickCompany('');
      setQuickRole('');
      setQuickUrl('');
      setSelectedId(application.id);
      if (scope === 'closed') setScope('open');
    }
  };

  const deleteWithFiles = async (application: JobApplication) => {
    const { deleteAttachment } = await import('./attachmentBlobs');
    await Promise.all(application.documents.map((document) => deleteAttachment(document.fileId).catch(() => undefined)));
    persist(removeApplication(application.id));
    setSelectedId((current) => (current === application.id ? null : current));
  };

  const scopeOptions: { value: Scope; label: string; count: number }[] = [
    { value: 'open', label: 'Open', count: active.length },
    { value: 'starred', label: 'Starred', count: starred.length },
    { value: 'closed', label: 'Closed', count: closed.length },
    { value: 'all', label: 'All', count: matches.length },
  ];

  return (
    <div
      data-testid="job-applications-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Compact h-11 Studio Header Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 overflow-x-auto border-b border-border bg-surface/40 px-4">
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex items-center gap-2">
            <BriefcaseBusiness className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h1 className="text-xs font-semibold tracking-tight text-foreground">Applications</h1>
          </div>

          {/* Live Pipeline Metrics */}
          <div className="hidden items-center gap-1.5 sm:flex" aria-label="Pipeline metrics">
            <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px]">
              <span className="text-muted-foreground">Open</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">{stats.active}</span>
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]',
                stats.interviews > 0
                  ? 'border-primary/35 bg-primary/10 text-primary'
                  : 'border-border/80 bg-background text-muted-foreground',
              )}
            >
              <span>Interviewing</span>
              <span className="font-mono font-semibold tabular-nums">{stats.interviews}</span>
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]',
                stats.offers > 0
                  ? 'border-success/35 bg-success/10 text-success'
                  : 'border-border/80 bg-background text-muted-foreground',
              )}
            >
              <span>Offers</span>
              <span className="font-mono font-semibold tabular-nums">{stats.offers}</span>
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]',
                stats.followUps > 0
                  ? 'border-warning/45 bg-warning/10 text-warning'
                  : 'border-border/80 bg-background text-muted-foreground',
              )}
            >
              <span>Follow-ups due</span>
              <span className="font-mono font-semibold tabular-nums">{stats.followUps}</span>
            </span>
          </div>
        </div>

        {/* Scope Filter Pills & Board | Table Switcher */}
        <div className="flex shrink-0 items-center gap-2">
          <div
            role="group"
            aria-label="Show"
            className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
          >
            {scopeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={scope === option.value}
                onClick={() => setScope(option.value)}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  scope === option.value
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{option.label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-75">{option.count}</span>
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Layout"
            className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
          >
            <button
              type="button"
              aria-pressed={layout === 'board'}
              onClick={() => setLayout('board')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                layout === 'board'
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Columns3 className="size-3" aria-hidden="true" />
              <span>Board</span>
            </button>
            <button
              type="button"
              aria-pressed={layout === 'funnel'}
              onClick={() => setLayout('funnel')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xxs font-medium transition-colors',
                layout === 'funnel'
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Columns3 className="size-3" aria-hidden="true" />
              <span>Funnel</span>
            </button>
            <button
              type="button"
              aria-pressed={layout === 'table'}
              onClick={() => setLayout('table')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                layout === 'table'
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Table2 className="size-3" aria-hidden="true" />
              <span>Table</span>
            </button>
          </div>
        </div>
      </header>

      <details className="shrink-0 border-b border-border/80 px-4 py-2" onToggle={(event) => setAutomation(event.currentTarget.open)}>
        <summary className="cursor-pointer text-xs font-medium">Fill in and send applications</summary>
        {automation && <div className="mt-2 max-h-[60vh] overflow-auto"><CareerAutomation /></div>}
      </details>

      {/* Inline Quick-Add Vacancy Bar + Live Search */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/80 bg-surface/20 px-4 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <Input
            ref={companyInputRef}
            value={quickCompany}
            onChange={(event) => setQuickCompany(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addQuickApplication();
              }
            }}
            placeholder="Company…"
            aria-label="Company"
            className="h-7 w-36 bg-background text-xs sm:w-40"
          />
          <Input
            value={quickRole}
            onChange={(event) => setQuickRole(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addQuickApplication();
              }
            }}
            placeholder="Role…"
            aria-label="Role"
            className="h-7 w-40 bg-background text-xs sm:w-48"
          />
          <Input
            type="url"
            inputMode="url"
            value={quickUrl}
            onChange={(event) => setQuickUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addQuickApplication();
              }
            }}
            placeholder="Posting URL (https://…)"
            aria-label="Vacancy URL"
            className="h-7 min-w-[11rem] flex-1 bg-background text-xs sm:max-w-xs"
          />
          <Button size="sm" className="h-7 shrink-0 px-2.5 text-xs" onClick={addQuickApplication}>
            <Plus className="size-3.5" aria-hidden="true" />
            Add application
          </Button>
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search company, role, contact…"
            aria-label="Search applications"
            className="h-7 bg-background pr-7 pl-7 text-xs"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute top-1 right-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Main Split-Pane Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Main Area: Board or Table */}
        <main className="min-w-0 flex-1 overflow-auto p-4">
          {data.applications.length === 0 ? (
            <div className="flex h-full min-h-[16rem] flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface/15 p-8 text-center">
              <div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-border bg-surface/60 text-primary">
                <BriefcaseBusiness className="size-5" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-foreground">No applications yet</h2>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Add a vacancy with its company, role, and posting URL in the bar above, then attach the CV and
                Anschreiben you send for it.
              </p>
            </div>
          ) : (
            <div className="flex h-full flex-col gap-4">
              {layout === 'table' && (
                <PipelineTable
                  applications={inScope}
                  selectedId={selected?.id ?? null}
                  today={today}
                  persist={persist}
                  onSelect={setSelectedId}
                />
              )}

              {(layout === 'board' || layout === 'funnel') && scope !== 'closed' && (
                <PipelineBoard
                  funnel={layout === 'funnel'}
                  applications={inScope.filter((item) => !isClosed(item))}
                  selectedId={selected?.id ?? null}
                  today={today}
                  persist={persist}
                  onSelect={setSelectedId}
                />
              )}

              {layout !== 'table' && (scope === 'closed' || scope === 'all') && (
                <section className="rounded-xl border border-border bg-surface/20 p-3" aria-label="Closed applications">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <History className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Closed</span>
                    </div>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{closed.length}</span>
                  </div>
                  {closed.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No closed applications.</p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {closed.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2 text-left transition-colors',
                            selected?.id === item.id
                              ? 'border-primary/45 ring-1 ring-primary/30'
                              : 'border-border hover:border-border-strong',
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-foreground">{label(item)}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {[
                                item.appliedOn ? `applied ${item.appliedOn}` : undefined,
                                item.location,
                                plural(item.documents.length, 'file'),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <span
                            className={cn(
                              'shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium',
                              STATUS_TONE[item.status],
                            )}
                          >
                            {item.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </main>

        {/* Right Live Inspector */}
        <aside
          aria-label="Application inspector"
          className="flex w-80 shrink-0 flex-col overflow-hidden border-l border-border bg-surface/25 xl:w-96"
        >
          {selected ? (
            <ApplicationInspector
              key={selected.id}
              application={selected}
              today={today}
              persist={persist}
              onDelete={deleteWithFiles}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <div className="mb-2.5 flex size-9 items-center justify-center rounded-lg border border-border bg-surface/60 text-muted-foreground">
                <BriefcaseBusiness className="size-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-foreground">Select an application</p>
              <p className="mt-1 max-w-[15rem] text-[11px] text-muted-foreground">
                Click any row or Kanban card to edit terms, upload CV &amp; Anschreiben, and log activity inline.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
