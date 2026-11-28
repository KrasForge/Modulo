import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BriefcaseBusiness, Download, ExternalLink, FileText, History, Paperclip, Plus, Star, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea, cn } from '@/ui';
import {
  Choice,
  ChoiceInline,
  ConfirmDelete,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  LinkOut,
  ListRow,
  ListRows,
  MetricStrip,
  Panel,
  RecordSheet,
  SearchInput,
  Toolbar,
  ViewShell,
} from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { isoDate } from './planner';
import { useJobApplicationsStore } from './usePluginDataStores';
import {
  APPLICATION_STAGES,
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
  toggleStar,
  type Sort,
  type SortKey,
  timeline,
  upsertApplication,
  type ApplicationDocument,
  type ApplicationStatus,
  type DocumentKind,
  type EmploymentType,
  type EventKind,
  type JobApplication,
  type JobApplicationsData,
  type WorkModel,
} from './jobApplications';

type Persist = (update: (current: JobApplicationsData) => JobApplicationsData) => boolean;
type Scope = 'open' | 'starred' | 'closed' | 'all';
type Layout = 'table' | 'board';

const formatBytes = (bytes: number): string => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

const STATUS_VARIANT: Record<ApplicationStatus, 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info'> = {
  Saved: 'outline', Preparing: 'warning', Applied: 'info', Interviewing: 'default', Offer: 'success', Accepted: 'success', Rejected: 'destructive', Withdrawn: 'secondary', Expired: 'secondary',
};

function DeadlineBadge({ application, today }: { application: JobApplication; today: string }) {
  const state = deadlineState(application, today);
  if (state === 'none' || !application.deadline) return null;
  const days = daysUntil(application.deadline, today);
  const text = state === 'passed' ? 'Deadline passed' : state === 'today' ? 'Deadline today' : `Deadline in ${plural(days, 'day')}`;
  return <Badge variant={state === 'later' ? 'outline' : state === 'soon' ? 'warning' : 'destructive'}>{text}</Badge>;
}

/** CV ✓ · Anschreiben ✓ chips; a missing one is flagged once the application is being prepared. */
function DocumentChips({ application }: { application: JobApplication }) {
  const missing = missingDocuments(application);
  return (
    <span className="flex flex-wrap gap-1">
      {(['CV', 'Anschreiben'] as const).map((kind) => {
        const has = documentsOf(application, kind).length > 0;
        return <span key={kind} className={cn('inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xxs', has ? 'border-success/40 text-success' : missing.includes(kind) ? 'border-warning/50 text-warning' : 'border-border text-muted-foreground')}><Paperclip className="size-3" aria-hidden="true" />{kind}{has || !missing.includes(kind) ? '' : ' missing'}</span>;
      })}
    </span>
  );
}

function ApplicationFields({ draft, setDraft }: { draft: JobApplication; setDraft: (next: JobApplication) => void }) {
  const set = <K extends keyof JobApplication>(key: K, value: JobApplication[K]) => setDraft({ ...draft, [key]: value });
  const str = (value: string) => value.trim() ? value : undefined;
  return (
    <>
      <FieldGroup legend="Vacancy" columns={2}>
        <Field label="Vacancy URL" className="sm:col-span-2"><Input type="url" inputMode="url" value={draft.vacancyUrl ?? ''} placeholder="https://…" onChange={(event) => set('vacancyUrl', str(event.target.value))} /></Field>
        <Field label="Company"><Input value={draft.company} onChange={(event) => set('company', event.target.value)} /></Field>
        <Field label="Role"><Input value={draft.role} onChange={(event) => set('role', event.target.value)} /></Field>
        <Field label="Reference (Kennziffer)"><Input value={draft.reference ?? ''} onChange={(event) => set('reference', str(event.target.value))} /></Field>
        <Field label="Location"><Input value={draft.location ?? ''} onChange={(event) => set('location', str(event.target.value))} /></Field>
        <Choice label="Work model" value={draft.workModel} clearable clearLabel="Not set" placeholder="Not set" options={WORK_MODELS} onChange={(value) => set('workModel', (value || undefined) as WorkModel | undefined)} />
        <Choice label="Employment" value={draft.employmentType} clearable clearLabel="Not set" placeholder="Not set" options={EMPLOYMENT_TYPES} onChange={(value) => set('employmentType', (value || undefined) as EmploymentType | undefined)} />
        <Choice label="Found via" value={draft.source} clearable clearLabel="Not set" placeholder="Not set" options={SOURCES} onChange={(value) => set('source', value || undefined)} />
        <Field label="Salary / range"><Input value={draft.salary ?? ''} onChange={(event) => set('salary', str(event.target.value))} /></Field>
        <Field label="Posting text" hint="Paste the ad; postings go offline once the role is filled." className="sm:col-span-2"><Textarea rows={4} value={draft.vacancyText ?? ''} onChange={(event) => set('vacancyText', str(event.target.value))} /></Field>
      </FieldGroup>
      <FieldGroup legend="Progress" columns={2}>
        <Choice label="Status" value={draft.status} options={APPLICATION_STATUSES} onChange={(value) => set('status', value as ApplicationStatus)} />
        <Field label="Application deadline"><Input type="date" value={draft.deadline ?? ''} onChange={(event) => set('deadline', event.target.value || undefined)} /></Field>
        <Field label="Applied on"><Input type="date" value={draft.appliedOn ?? ''} onChange={(event) => set('appliedOn', event.target.value || undefined)} /></Field>
        <Field label="Next step on"><Input type="date" value={draft.nextActionOn ?? ''} onChange={(event) => set('nextActionOn', event.target.value || undefined)} /></Field>
        <Field label="Next step" className="sm:col-span-2"><Input value={draft.nextAction ?? ''} placeholder="Send follow-up, prepare interview…" onChange={(event) => set('nextAction', str(event.target.value))} /></Field>
        <Choice label="Day block" hint="Shows the next step in the calendar on its day." value={draft.blockId} clearable clearLabel="Not in calendar" placeholder="Not in calendar" options={DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }))} onChange={(value) => set('blockId', (value || undefined) as DayBlockId | undefined)} />
      </FieldGroup>
      <FieldGroup legend="Contact" columns={2}>
        <Field label="Name"><Input value={draft.contactName ?? ''} onChange={(event) => set('contactName', str(event.target.value))} /></Field>
        <Field label="Email"><Input type="email" value={draft.contactEmail ?? ''} onChange={(event) => set('contactEmail', str(event.target.value))} /></Field>
        <Field label="Phone"><Input type="tel" value={draft.contactPhone ?? ''} onChange={(event) => set('contactPhone', str(event.target.value))} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => set('notes', str(event.target.value))} /></Field>
      </FieldGroup>
    </>
  );
}

const valid = (draft: JobApplication): boolean => Boolean(draft.company.trim() || draft.role.trim());
const tidy = (draft: JobApplication): JobApplication => ({ ...draft, company: draft.company.trim(), role: draft.role.trim(), vacancyUrl: draft.vacancyUrl?.trim() || undefined });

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

function DocumentSlot({ application, kind, persist }: { application: JobApplication; kind: DocumentKind; persist: Persist }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const files = documentsOf(application, kind);
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await task(); } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Something went wrong.'); } finally { setBusy(false); }
  };
  const upload = (file: File) => run(async () => {
    const { putAttachment } = await import('./attachmentBlobs');
    const id = newApplicationId('doc');
    const fileId = documentFileId(application.id, id);
    const stored = await putAttachment(fileId, file);
    const saved = persist(addDocument(application.id, { id, kind, fileId, name: stored.name || file.name, contentType: stored.type || file.type, size: stored.size || file.size, uploadedAt: new Date().toISOString() }));
    if (!saved) { const { deleteAttachment } = await import('./attachmentBlobs'); await deleteAttachment(fileId).catch(() => undefined); throw new Error('Could not save the application; the upload was discarded.'); }
  });
  const remove = (document: ApplicationDocument) => run(async () => {
    const { deleteAttachment } = await import('./attachmentBlobs');
    await deleteAttachment(document.fileId);
    persist(removeDocument(application.id, document.id));
  });
  const missing = missingDocuments(application).includes(kind);
  return (
    <div className={cn('flex flex-col gap-2 rounded-sm border p-3', missing ? 'border-warning/50' : 'border-border')} data-testid={`slot-${kind}`}>
      <div className="flex items-center gap-2">
        <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
        <h4 className="flex-1 text-sm font-medium">{DOCUMENT_LABEL[kind]}</h4>
        <Button size="sm" variant={files.length ? 'ghost' : 'outline'} disabled={busy} onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden="true" />{busy ? 'Uploading…' : files.length ? 'Add version' : 'Upload'}</Button>
        <input ref={input} type="file" className="sr-only" aria-label={`Upload ${DOCUMENT_LABEL[kind]}`} accept=".pdf,.doc,.docx,.odt,.txt,.md,.png,.jpg,.jpeg" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file); }} />
      </div>
      {files.length === 0 ? <p className={cn('text-xs', missing ? 'text-warning' : 'text-muted-foreground')}>{missing ? `No ${kind} attached yet.` : 'Nothing attached.'}</p> : (
        <ul className="flex flex-col gap-1">
          {[...files].reverse().map((document, index) => (
            <li key={document.id} className="flex items-center gap-2 text-sm">
              <button type="button" className="min-w-0 flex-1 truncate text-left text-primary hover:underline" onClick={() => void run(() => openDocument(document))}>{document.name}</button>
              <span className="shrink-0 text-xs text-muted-foreground">{[index === 0 && files.length > 1 ? 'latest' : '', formatBytes(document.size), document.uploadedAt.slice(0, 10)].filter(Boolean).join(' · ')}</span>
              <Button size="icon-sm" variant="ghost" aria-label={`Download ${document.name}`} onClick={() => void run(() => downloadDocument(document))}><Download className="size-4" /></Button>
              <ConfirmDelete size="icon-sm" itemName={document.name} itemLabel="file" onDelete={() => void remove(document)} consequence="The file is deleted from the server." />
            </li>
          ))}
        </ul>
      )}
      {message && <p className="text-xs text-destructive" role="alert">{message}</p>}
    </div>
  );
}

// ── Timeline ───────────────────────────────────────────────────────────────

function Timeline({ application, persist, today }: { application: JobApplication; persist: Persist; today: string }) {
  const [kind, setKind] = useState<EventKind>('Interview');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const add = () => { if (persist(addEvent(application.id, { id: newApplicationId('event'), date, kind, note: note.trim() || undefined }))) setNote(''); };
  const events = timeline(application);
  return (
    <Panel title="Timeline" icon={History} bodyClassName="p-3">
      <div className="grid gap-2 sm:grid-cols-[9rem_10rem_1fr_auto] sm:items-end">
        <Choice label="Event" value={kind} options={EVENT_KINDS} onChange={(value) => setKind(value as EventKind)} />
        <Field label="Date"><Input type="date" value={date} onChange={(event) => setDate(event.target.value || today)} /></Field>
        <Field label="Note"><Input value={note} placeholder="Who, what was said, what's next" onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') add(); }} /></Field>
        <Button size="sm" variant="outline" onClick={add}><Plus className="size-4" aria-hidden="true" />Add</Button>
      </div>
      {events.length > 0 && (
        <ol className="mt-3 flex flex-col border-l border-border pl-3">
          {events.map((event) => (
            <li key={event.id} className="group relative flex items-start gap-2 py-1 text-sm">
              <span className="absolute -left-[17px] top-2.5 size-2 rounded-full bg-border-strong" aria-hidden="true" />
              <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{event.date}</span>
              <span className="w-24 shrink-0 font-medium">{event.kind}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">{event.note}</span>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${event.kind} on ${event.date}`} onClick={() => persist(removeEvent(application.id, event.id))}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

// ── Board ──────────────────────────────────────────────────────────────────

function BoardCard({ application, today, onOpen }: { application: JobApplication; today: string; onOpen: () => void }) {
  const followUp = needsFollowUp(application, today);
  return (
    <article className="group flex flex-col gap-1.5 rounded-sm border border-border bg-background p-2.5 hover:border-border-strong" data-testid="application-card">
      <button type="button" onClick={onOpen} className="flex flex-col gap-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="truncate text-sm font-medium">{application.company || 'Unknown company'}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground">{[application.role, application.location, application.workModel].filter(Boolean).join(' · ')}</span>
      </button>
      <div className="flex flex-wrap gap-1">
        <DeadlineBadge application={application} today={today} />
        {followUp && <Badge variant="warning">Follow up</Badge>}
        {application.nextActionOn && !followUp && <Badge variant="outline">{application.nextAction ? `${application.nextAction} · ` : 'Next: '}{application.nextActionOn}</Badge>}
      </div>
      <div className="flex items-center gap-2">
        <DocumentChips application={application} />
        {application.vacancyUrl && <a href={application.vacancyUrl} target="_blank" rel="noreferrer noopener" className="ml-auto text-muted-foreground hover:text-foreground" aria-label={`Open vacancy for ${label(application)}`}><ExternalLink className="size-3.5" /></a>}
      </div>
    </article>
  );
}

const sortForStage = (a: JobApplication, b: JobApplication) => (a.deadline ?? a.nextActionOn ?? '9999').localeCompare(b.deadline ?? b.nextActionOn ?? '9999') || b.createdAt.localeCompare(a.createdAt);

function Board({ applications, today, onOpen }: { applications: JobApplication[]; today: string; onOpen: (id: string) => void }) {
  return (
    <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2" role="list" aria-label="Application pipeline">
      {APPLICATION_STAGES.map((stage) => {
        const items = applications.filter((item) => item.status === stage).sort(sortForStage);
        return (
          <section key={stage} role="listitem" aria-label={stage} className="flex w-64 shrink-0 snap-start flex-col gap-2 rounded-sm bg-muted/20 p-2 xl:w-auto xl:min-w-0 xl:flex-1 xl:shrink">
            <header className="flex items-center gap-2 px-0.5">
              <Badge variant={STATUS_VARIANT[stage]}>{stage}</Badge>
              <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
            </header>
            {items.length === 0 ? <p className="px-0.5 py-3 text-xs text-muted-foreground">—</p> : items.map((item) => <BoardCard key={item.id} application={item} today={today} onOpen={() => onOpen(item.id)} />)}
          </section>
        );
      })}
    </div>
  );
}

// ── Table ──────────────────────────────────────────────────────────────────

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'starred', label: 'Starred', className: 'w-9' },
  { key: 'company', label: 'Company' },
  { key: 'role', label: 'Role' },
  { key: 'location', label: 'Location' },
  { key: 'status', label: 'Status', className: 'w-40' },
  { key: 'deadline', label: 'Deadline', className: 'w-32' },
  { key: 'documents', label: 'Documents', className: 'w-48' },
  { key: 'next', label: 'Next step' },
];

function SortHead({ column, sort, onSort }: { column: typeof COLUMNS[number]; sort: Sort; onSort: (key: SortKey) => void }) {
  const active = sort.key === column.key;
  const Arrow = sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <TableHead className={cn('h-9 whitespace-nowrap px-2', column.className)} aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(column.key)} className={cn('inline-flex items-center gap-1 rounded-sm text-xs font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', active ? 'text-foreground' : 'text-muted-foreground')}>
        {column.key === 'starred' ? <><Star className="size-3.5" aria-hidden="true" /><span className="sr-only">{column.label}</span></> : column.label}
        {active && <Arrow className="size-3" aria-hidden="true" />}
      </button>
    </TableHead>
  );
}

function ApplicationsTable({ applications, today, persist, onOpen }: { applications: JobApplication[]; today: string; persist: Persist; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState<Sort>({ key: 'status', direction: 'asc' });
  const rows = useMemo(() => sortApplications(applications, sort), [applications, sort]);
  const onSort = (key: SortKey) => setSort((current) => current.key === key ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' });
  if (rows.length === 0) return <p className="py-6 text-sm text-muted-foreground">No applications match.</p>;
  return (
    <div className="rounded-sm border border-border">
      <Table className="text-[13px]" aria-label="Applications">
        <TableHeader className="sticky top-0 z-10 bg-background">
          <TableRow>
            {COLUMNS.map((column) => <SortHead key={column.key} column={column} sort={sort} onSort={onSort} />)}
            <TableHead className="h-9 w-9 px-2"><span className="sr-only">Vacancy link</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((item) => {
            const followUp = needsFollowUp(item, today);
            return (
              <TableRow key={item.id} data-testid="application-row" className={cn('cursor-pointer', isClosed(item) && 'text-muted-foreground')} onClick={(event) => { if (!(event.target as HTMLElement).closest('button,a,[role="combobox"],[role="option"]')) onOpen(item.id); }}>
                <TableCell className="px-2 py-1.5">
                  <Button size="icon-sm" variant="ghost" aria-pressed={Boolean(item.starred)} aria-label={`${item.starred ? 'Unstar' : 'Star'} ${label(item)}`} onClick={() => persist(toggleStar(item.id))}>
                    <Star className={cn('size-4', item.starred ? 'fill-warning text-warning' : 'text-muted-foreground')} />
                  </Button>
                </TableCell>
                <TableCell className="max-w-[14rem] px-2 py-1.5">
                  <button type="button" onClick={() => onOpen(item.id)} className="block max-w-full truncate text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.company || '—'}</button>
                </TableCell>
                <TableCell className="max-w-[20rem] px-2 py-1.5"><span className="line-clamp-2">{item.role}</span></TableCell>
                <TableCell className="max-w-[14rem] px-2 py-1.5 text-muted-foreground"><span className="line-clamp-2">{[item.location, item.workModel && !item.location?.includes(item.workModel) ? item.workModel : undefined].filter(Boolean).join(' · ')}</span></TableCell>
                <TableCell className="px-2 py-1">
                  <ChoiceInline label={`Status of ${label(item)}`} value={item.status} options={APPLICATION_STATUSES} onChange={(value) => persist(setStatus(item.id, value as ApplicationStatus, today))} className="h-7 min-w-[8.5rem] text-xs" />
                </TableCell>
                <TableCell className="whitespace-nowrap px-2 py-1.5 tabular-nums">{deadlineState(item, today) !== 'none' ? <DeadlineBadge application={item} today={today} /> : <span className="text-muted-foreground">{item.deadline ?? '—'}</span>}</TableCell>
                <TableCell className="px-2 py-1.5"><DocumentChips application={item} /></TableCell>
                <TableCell className="max-w-[16rem] px-2 py-1.5">{followUp ? <Badge variant="warning">Follow up</Badge> : <span className="line-clamp-2 text-muted-foreground">{[item.nextAction, item.nextActionOn].filter(Boolean).join(' · ') || '—'}</span>}</TableCell>
                <TableCell className="px-2 py-1.5">{item.vacancyUrl ? <a href={item.vacancyUrl} target="_blank" rel="noreferrer noopener" className="inline-flex text-muted-foreground hover:text-foreground" aria-label={`Open vacancy for ${label(item)}`}><ExternalLink className="size-4" /></a> : null}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

// ── View ───────────────────────────────────────────────────────────────────

export function JobApplicationsView() {
  const [data, setData] = useJobApplicationsStore();
  const persist: Persist = (update) => setData(update);
  const today = isoDate(new Date());
  const [draft, setDraft] = useState(() => blankApplication(today));
  const [openId, setOpenId] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('open');
  const [layout, setLayout] = useState<Layout>('table');
  const [query, setQuery] = useState('');
  const open = data.applications.find((item) => item.id === openId) ?? null;
  const stats = applicationStats(data, today);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.applications.filter((item) => !needle || [item.company, item.role, item.location, item.reference, item.contactName, item.notes].some((value) => value?.toLowerCase().includes(needle)));
  }, [data.applications, query]);
  const active = matches.filter((item) => !isClosed(item));
  const starred = matches.filter((item) => item.starred);
  const inScope = scope === 'open' ? active : scope === 'starred' ? starred : scope === 'closed' ? matches.filter(isClosed) : matches;
  const closed = matches.filter(isClosed).sort((a, b) => (b.appliedOn ?? b.createdAt).localeCompare(a.appliedOn ?? a.createdAt));

  const add = () => {
    if (!valid(draft)) return;
    const application = tidy(draft);
    if (persist(upsertApplication(application))) { setDraft(blankApplication(today)); setOpenId(application.id); }
  };
  const deleteWithFiles = async (application: JobApplication) => {
    const { deleteAttachment } = await import('./attachmentBlobs');
    await Promise.all(application.documents.map((document) => deleteAttachment(document.fileId).catch(() => undefined)));
    persist(removeApplication(application.id));
    setOpenId(null);
  };
  const responseRate = stats.applied ? Math.round((stats.responded / stats.applied) * 100) : undefined;

  return (
    <ViewShell
      title="Applications"
      icon={BriefcaseBusiness}
      subtitle="Every vacancy you apply to, with its link, posting, stage, and the exact CV and Anschreiben you sent."
      actions={
        <PopoverEditor title="Add application">
          <ApplicationFields draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!valid(draft)}><Plus className="size-4" aria-hidden="true" />Add application</Button>
        </PopoverEditor>
      }
    >
      <div className="flex flex-col gap-4">
        <MetricStrip stats={[
          { label: 'active', value: stats.active },
          { label: 'due this week', value: stats.dueThisWeek, tone: stats.dueThisWeek ? 'warning' : undefined },
          { label: 'missing CV / Anschreiben', value: stats.missingDocs, tone: stats.missingDocs ? 'warning' : undefined },
          { label: 'to follow up', value: stats.followUps, tone: stats.followUps ? 'warning' : undefined },
          { label: 'sent', value: stats.applied },
          { label: 'response rate', value: responseRate === undefined ? '—' : `${responseRate}%` },
          { label: 'interviews', value: stats.interviews },
          { label: 'offers', value: stats.offers },
        ]} />
        <Toolbar>
          <SearchInput value={query} onChange={setQuery} placeholder="Search company, role, contact…" />
          <FilterChips label="Show" value={scope} onChange={setScope} options={[{ value: 'open', label: 'Open', count: active.length }, { value: 'starred', label: 'Starred', count: starred.length }, { value: 'closed', label: 'Closed', count: closed.length }, { value: 'all', label: 'All', count: matches.length }]} />
          <FilterChips label="Layout" value={layout} onChange={setLayout} className="ml-auto" options={[{ value: 'table', label: 'Table' }, { value: 'board', label: 'Board' }]} />
        </Toolbar>
        {data.applications.length === 0 ? (
          <EmptyPanel title="No applications yet" description="Add a vacancy with its URL, then upload the CV and Anschreiben you send for it." />
        ) : (
          <>
            {layout === 'table' && <ApplicationsTable applications={inScope} today={today} persist={persist} onOpen={setOpenId} />}
            {layout === 'board' && scope !== 'closed' && <Board applications={inScope.filter((item) => !isClosed(item))} today={today} onOpen={setOpenId} />}
            {layout === 'board' && (scope === 'closed' || scope === 'all') && (
              <Panel title="Closed" icon={History} bodyClassName="p-0">
                {closed.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No closed applications.</p> : (
                  <ListRows>
                    {closed.map((item) => <ListRow key={item.id} title={label(item)} onOpen={() => setOpenId(item.id)} detail={[item.appliedOn ? `applied ${item.appliedOn}` : undefined, item.location, plural(item.documents.length, 'file')].filter(Boolean).join(' · ')} meta={<Badge variant={STATUS_VARIANT[item.status]}>{item.status}</Badge>} />)}
                  </ListRows>
                )}
              </Panel>
            )}
          </>
        )}
      </div>
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? label(open) : ''}
        badges={open && <DeadlineBadge application={open} today={today} />}
        renderEdit={(current, setCurrent) => <ApplicationFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => valid(next) && persist(upsertApplication(tidy(next)))}
        contentClassName="sm:max-w-3xl"
        actions={open && <ConfirmDelete itemName={label(open)} itemLabel="application" onDelete={() => void deleteWithFiles(open)} consequence={open.documents.length ? `Also deletes ${plural(open.documents.length, 'stored file')} from the server.` : undefined} />}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Move to stage">
              {[...APPLICATION_STAGES, ...CLOSED_STATUSES].map((status) => (
                <Button key={status} size="sm" variant={open.status === status ? 'primary' : 'outline'} aria-pressed={open.status === status} onClick={() => persist(setStatus(open.id, status, today))}>{status}</Button>
              ))}
            </div>
            <section aria-label="Documents" className="flex flex-col gap-2">
              {DOCUMENT_KINDS.map((kind) => <DocumentSlot key={kind} application={open} kind={kind} persist={persist} />)}
            </section>
            <FactGrid>
              <Fact label="Vacancy" value={open.vacancyUrl && <LinkOut url={open.vacancyUrl} />} placeholder="No URL" wide emphasis />
              <Fact label="Reference" value={open.reference} />
              <Fact label="Where" value={[open.location, open.workModel, open.employmentType].filter(Boolean).join(' · ')} />
              <Fact label="Deadline" value={open.deadline} emphasis={deadlineState(open, today) === 'soon' || deadlineState(open, today) === 'today'} />
              <Fact label="Applied" value={open.appliedOn} />
              <Fact label="Next step" value={[open.nextAction, open.nextActionOn].filter(Boolean).join(' · ')} emphasis={needsFollowUp(open, today)} placeholder={needsFollowUp(open, today) ? 'No reply for two weeks — follow up' : undefined} />
              <Fact label="Found via" value={open.source} />
              <Fact label="Salary" value={open.salary} />
              <Fact label="Contact" value={[open.contactName, open.contactEmail, open.contactPhone].filter(Boolean).join(' · ')} />
              <Fact label="Notes" value={open.notes} wide />
            </FactGrid>
            {open.vacancyText && (
              <details className="rounded-sm border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Posting text</summary>
                <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{open.vacancyText}</p>
              </details>
            )}
            <Timeline application={open} persist={persist} today={today} />
          </div>
        )}
      </RecordSheet>
    </ViewShell>
  );
}
