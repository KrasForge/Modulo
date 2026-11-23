import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BellRing, CalendarDays, Check, Rss, Clock3, ExternalLink, FilePlus2, FileText, Files,
  FolderOpen, FolderSearch, Inbox, Loader2, Newspaper, Play, RefreshCw, RotateCw,
  Scissors, Search, Send, Settings2, Star, Trash2, type LucideIcon,
} from 'lucide-react';
import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Input, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Separator,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea, cn,
} from '@/ui';
import { caldavServer, capabilityMessage, desktopServices as nativeDesktop, networkServices, runPdfOnServer, type CaldavCalendar } from '@/platform';
import { findDayBlockMismatches, localTime } from './caldavDayBlocks';
import { CALDAV_ZONE, recordInstance, useDayBlockEditor, useSelfHostedSetting } from './dayBlockEditor';
import { CALENDARS_SETTING, parseStoredCalendars } from './plannerCalendarEvents';
import { DayBlockTimeEditor } from './DayBlockTimeEditor';
import { DAY_BLOCKS } from './dayBlocks';
import type { WorkspaceViewProps } from './plugins/types';
import { HandOffMenu } from './FlowControls';
import { newLifeId, type LifeRecord } from './lifeStore';
import { useLifeCollection } from './useLifeCollection';
import { FeedSubscriptions } from './FeedSubscriptions';
import { useFeedSync } from './useFeedSync';
import { archiveStale, mergeInbox } from './feedSubscriptions';
import { EmptyPanel, Field, StatusBadge } from './viewkit';
import {
  CALDAV_SYNC_PLUGIN_ID, FEEDS_READING_PLUGIN_ID, MANAGED_FILES_PLUGIN_ID,
  PDF_TOOLKIT_PLUGIN_ID,
  type SelfHostedToolDefinition,
} from './selfHostedTools';

type Persist = ReturnType<typeof useLifeCollection>[1];
const useSetting = useSelfHostedSetting;

function makeRecord(definition: SelfHostedToolDefinition, title: string, category: string, values: Record<string, string>, update: Partial<LifeRecord> = {}): LifeRecord {
  return { id: newLifeId('record'), title, status: definition.config.statuses[0], category, recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [], ...update };
}
function mergeBy(current: LifeRecord[], incoming: LifeRecord[], key: string): LifeRecord[] {
  const ids = new Set(incoming.map((item) => item.values[key]).filter(Boolean));
  return [...incoming, ...current.filter((item) => !ids.has(item.values[key]))];
}
function patchOne(persist: Persist, id: string, update: Partial<LifeRecord>) {
  persist((data) => ({ ...data, records: data.records.map((item) => item.id === id ? { ...item, ...update } : item) }));
}
function removeOne(persist: Persist, id: string) {
  persist((data) => ({ ...data, records: data.records.filter((item) => item.id !== id) }));
}
function titleFromPath(value: string) { return value.split(/[\\/]/).pop() || value; }
function host(value: string) { try { return new URL(value).hostname; } catch { return value; } }
function formatDate(value?: string) {
  if (!value) return '-'; const date = new Date(value); if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: value.includes('T') ? '2-digit' : undefined, minute: value.includes('T') ? '2-digit' : undefined }).format(date);
}
function formatSize(value: string) {
  const bytes = Number(value); if (!Number.isFinite(bytes)) return value || '-';
  if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function AppFrame({ icon: Icon, title, meta, actions, children }: { icon: LucideIcon; title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"><header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2"><Icon className="size-4 text-muted-foreground"/><h1 className="text-sm font-semibold">{title}</h1>{meta && <span className="text-xs text-muted-foreground">{meta}</span>}<div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div></header>{children}</div>;
}
function Notice({ children, error = false }: { children?: ReactNode; error?: boolean }) { return children ? <div className={cn('border-b border-border px-4 py-2 text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>{children}</div> : null; }
function ServiceDialog({ open, onOpenChange, title, description, children, action, actionLabel, busy }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode; action: () => void; actionLabel: string; busy?: boolean }) {
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader><div className="space-y-1 border-y border-border py-2">{children}</div><DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={action} disabled={busy}>{busy && <Loader2 className="animate-spin"/>}{actionLabel}</Button></DialogFooter></DialogContent></Dialog>;
}
function RowActions({ children }: { children: ReactNode }) { return <div className="flex shrink-0 items-center gap-1">{children}</div>; }
function IconButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) { return <Button size="icon-sm" variant="ghost" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</Button>; }

export function SelfHostedToolView({ definition, workspace }: { definition: SelfHostedToolDefinition; workspace?: WorkspaceViewProps }) {
  if (definition.pluginId === FEEDS_READING_PLUGIN_ID) return <FeedsWorkspace definition={definition}/>;
  if (definition.pluginId === PDF_TOOLKIT_PLUGIN_ID) return <PdfWorkspace definition={definition}/>;
  if (definition.pluginId === MANAGED_FILES_PLUGIN_ID) return <FilesWorkspace definition={definition}/>;
  if (definition.pluginId === CALDAV_SYNC_PLUGIN_ID) return <CaldavWorkspace definition={definition} workspace={workspace}/>;
  return <NtfyWorkspace definition={definition}/>;
}

function FeedsWorkspace({ definition }: { definition: SelfHostedToolDefinition }) {
  const [data, persist] = useLifeCollection(definition.pluginId); const [filter, setFilter] = useState('Unread'); const [dialog, setDialog] = useState(false); const [kind, setKind] = useSetting('feedKind', 'RSS'); const [url, setUrl] = useSetting('feedUrl', 'http://homeserver.local:1200'); const [token, setToken] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  // Followed feeds (OPML import, per-feed status); Sync goes through all of them when there are any.
  const feedSync = useFeedSync(); const [feedsOpen, setFeedsOpen] = useState(false); const [topic, setTopic] = useState('All');
  // Unread items older than 72 hours are archived, also between syncs.
  const staleCount = archiveStale(data.records).archived;
  useEffect(() => { if (staleCount) persist((current) => ({ ...current, records: archiveStale(current.records).records })); }, [staleCount, persist]);
  const topics = [...new Set(data.records.map((item) => item.values.topic).filter((value): value is string => Boolean(value)))].sort();
  const visible = data.records.filter((item) => (filter === 'All' || item.status === filter) && (topic === 'All' || item.values.topic === topic));
  const syncFeeds = async (only?: LifeRecord[]) => { try { setNotice(await feedSync.sync(only)); } catch (error) { setNotice(error instanceof Error ? error.message : 'Feed sync failed.'); } };
  const sync = async () => { const desktop = networkServices(); setBusy(true); try { if (kind === 'Miniflux' && token) await desktop.credentials.set('minifluxToken', token); const items = await desktop.feeds.sync({ kind: kind === 'Miniflux' ? 'Miniflux' : 'RSS', url }); const incoming = items.map((item) => makeRecord(definition, item.title, 'Article', { ...item }, { status: 'Unread' })); persist((current) => ({ ...current, records: mergeInbox(current.records, incoming).records })); setNotice(`${items.length} items synchronized from ${kind}.`); setToken(''); setDialog(false); } catch (error) { setNotice(error instanceof Error ? error.message : 'Feed sync failed.'); } finally { setBusy(false); } };
  return <AppFrame icon={Newspaper} title="Reading Inbox" meta={`${data.records.filter((item) => item.status === 'Unread').length} unread`} actions={<><Button size="sm" variant="outline" onClick={() => setFeedsOpen(true)}><Rss/>Feeds{feedSync.subscriptions.length ? ` (${feedSync.subscriptions.length})` : ''}</Button><Button size="sm" variant="outline" onClick={() => setDialog(true)}><Settings2/>Source</Button><Button size="sm" onClick={() => void (feedSync.subscriptions.length ? syncFeeds() : sync())} disabled={busy || feedSync.busy}>{busy || feedSync.busy ? <Loader2 className="animate-spin"/> : <RefreshCw/>}{feedSync.progress ? `${feedSync.progress.done}/${feedSync.progress.total}` : 'Sync'}</Button></>}><div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-4">{['Unread', 'Saved', 'Archived', 'All'].map((value) => <Button key={value} size="sm" variant={filter === value ? 'secondary' : 'ghost'} onClick={() => setFilter(value)}>{value}<span className="text-xxs text-muted-foreground">{value === 'All' ? data.records.length : data.records.filter((item) => item.status === value).length}</span></Button>)}{topics.length > 0 && <div className="ml-auto w-64"><Select value={topic} onValueChange={setTopic}><SelectTrigger aria-label="Feed category" className="h-8 text-xs"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="All">All categories</SelectItem>{topics.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>}</div><Notice>{notice}</Notice><ScrollArea className="min-h-0 flex-1">{visible.length ? <div className="divide-y divide-border">{visible.map((item) => <article key={item.id} className="group flex gap-3 px-5 py-3 hover:bg-muted/20"><button type="button" className="mt-0.5" title={item.status === 'Archived' ? 'Mark unread' : 'Mark read'} onClick={() => patchOne(persist, item.id, { status: item.status === 'Archived' ? 'Unread' : 'Archived' })}>{item.status === 'Archived' ? <Check className="size-4 text-success"/> : <span className="block size-4 rounded-full border border-border-strong"/>}</button><div className="min-w-0 flex-1"><div className="flex items-baseline gap-2"><h2 className={cn('truncate text-sm font-medium', item.status === 'Archived' && 'text-muted-foreground')}>{item.title}</h2><span className="shrink-0 text-xxs text-muted-foreground">{formatDate(item.values.publishedAt)}</span></div><p className="mt-0.5 text-xs text-muted-foreground">{item.values.source || host(item.values.url)}</p>{item.values.summary && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.values.summary}</p>}</div><RowActions><HandOffMenu from="Awareness" origin="feeds" item={{ title: item.title, url: item.values.url, note: item.values.summary, ref: `feeds-reading-inbox:${item.id}`, kind: 'story' }} label="" size="icon-sm" /><IconButton label={item.status === 'Saved' ? 'Unsave' : 'Save'} onClick={() => patchOne(persist, item.id, { status: item.status === 'Saved' ? 'Unread' : 'Saved', favorite: item.status !== 'Saved' })}><Star className={cn(item.status === 'Saved' && 'fill-warning text-warning')}/></IconButton>{item.values.url && <Button size="icon-sm" variant="ghost" asChild><a href={item.values.url} target="_blank" rel="noreferrer" aria-label="Open article"><ExternalLink/></a></Button>}<IconButton label="Remove" onClick={() => removeOne(persist, item.id)}><Trash2/></IconButton></RowActions></article>)}</div> : <EmptyPanel icon={Inbox} title="Nothing here" description={filter === 'Unread' ? 'Sync a feed or connect Miniflux to fill the inbox.' : `No ${filter.toLocaleLowerCase()} items.`}/>}</ScrollArea><ServiceDialog open={dialog} onOpenChange={setDialog} title="Reading source" description="Use a Miniflux server or any RSS/Atom URL, including an RSSHub route." action={() => void sync()} actionLabel="Save and sync" busy={busy}><Field label="Source type"><Select value={kind} onValueChange={setKind}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="RSS">RSS / Atom / RSSHub</SelectItem><SelectItem value="Miniflux">Miniflux</SelectItem></SelectContent></Select></Field><Field label="Server or feed URL"><Input value={url} onChange={(event) => setUrl(event.target.value)}/></Field>{kind === 'Miniflux' && <Field label="API token" hint="Encrypted by the operating system"><Input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off"/></Field>}</ServiceDialog>
    <Dialog open={feedsOpen} onOpenChange={setFeedsOpen}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>Feeds</DialogTitle><DialogDescription>The RSS and Atom feeds this inbox follows. Sync fetches the newest 20 items of each active feed through the Modulo server. The server also syncs every day at 06:00 (Berlin time) unless you synced after that, even with Modulo closed.</DialogDescription></DialogHeader>
      <FeedSubscriptions busy={feedSync.busy} onSyncOne={(subscription) => void syncFeeds([subscription])} />
      <DialogFooter><Button variant="outline" onClick={() => setFeedsOpen(false)}>Close</Button><Button disabled={feedSync.busy || !feedSync.active.length} onClick={() => void syncFeeds()}>{feedSync.busy ? <Loader2 className="animate-spin"/> : <RefreshCw/>}Sync all {feedSync.active.length}</Button></DialogFooter></DialogContent></Dialog></AppFrame>;
}





const PDF_OPERATIONS = [{ id: 'Merge', icon: Files }, { id: 'Split', icon: Scissors }, { id: 'Rotate', icon: RotateCw }, { id: 'Extract text', icon: FileText }] as const;
function PdfWorkspace({ definition }: { definition: SelfHostedToolDefinition }) {
  const [data, persist] = useLifeCollection(definition.pluginId); const [files, setFiles] = useState<string[]>([]); const [operation, setOperation] = useState<(typeof PDF_OPERATIONS)[number]['id']>('Merge'); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  // Without the desktop shell, the chosen files are uploaded and processed on the Modulo server (#495).
  const local = nativeDesktop(); const [uploads, setUploads] = useState<File[]>([]); const picker = useRef<HTMLInputElement>(null);
  const choose = async () => { if (!local) { picker.current?.click(); return; } setFiles(await local.pdf.choose()); };
  const picked = (list: FileList | null) => { const chosen = Array.from(list ?? []).filter((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)); setUploads((current) => [...current, ...chosen]); setFiles((current) => [...current, ...chosen.map((file) => file.name)]); };
  const removeInput = (index: number) => { setFiles((current) => current.filter((_, position) => position !== index)); setUploads((current) => current.filter((_, position) => position !== index)); };
  const runOnServer = async () => { setBusy(true); try { const result = await runPdfOnServer(operation, uploads); const url = URL.createObjectURL(result.file); const link = document.createElement('a'); link.href = url; link.download = result.file.name; link.click(); URL.revokeObjectURL(url); persist((current) => ({ ...current, records: [makeRecord(definition, `${operation} · ${files.length} file${files.length === 1 ? '' : 's'}`, operation, { sourcePaths: files.join('\n'), outputPath: result.file.name, operation, details: result.details }, { status: 'Complete' }), ...current.records] })); setNotice(`${result.details} Downloaded ${result.file.name}.`); setFiles([]); setUploads([]); } catch (error) { setNotice(error instanceof Error ? error.message : 'PDF operation failed.'); } finally { setBusy(false); } };
  const run = async () => { const desktop = local; if (!desktop) return runOnServer(); setBusy(true); try { const result = await desktop.pdf.run(operation, files); if (result) { persist((current) => ({ ...current, records: [makeRecord(definition, `${operation} · ${files.length} file${files.length === 1 ? '' : 's'}`, operation, { sourcePaths: files.join('\n'), outputPath: result.outputPath, operation, details: result.details }, { status: 'Complete' }), ...current.records] })); setNotice(`Saved ${result.outputPath}`); setFiles([]); } } catch (error) { setNotice(error instanceof Error ? error.message : 'PDF operation failed.'); } finally { setBusy(false); } };
  return <AppFrame icon={Files} title="PDF Toolkit" meta={local ? 'Local processing' : 'Processed on your Modulo server'}><input ref={picker} type="file" accept="application/pdf,.pdf" multiple hidden aria-hidden="true" onChange={(event) => { picked(event.target.files); event.target.value = ''; }}/><div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[13rem_minmax(0,1fr)]"><aside className="border-r border-border p-3"><p className="mb-2 px-2 text-xs font-medium text-muted-foreground">Operation</p>{PDF_OPERATIONS.map(({ id, icon: Icon }) => <button type="button" key={id} onClick={() => setOperation(id)} className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm hover:bg-muted/40', operation === id && 'bg-muted font-medium')}><Icon className="size-4 text-muted-foreground"/>{id}</button>)}<Separator className="my-3"/><p className="px-2 text-xxs leading-relaxed text-muted-foreground">{local ? 'Files stay on this computer. Merge, split, and rotate use Modulo’s bundled PDF engine.' : 'Files are sent to your Modulo server, processed there and not kept. The result downloads to this device.'}</p></aside><div className="flex min-h-0 flex-col"><div className="flex h-12 items-center gap-2 border-b border-border px-4"><span className="text-sm font-medium">{operation}</span><span className="text-xs text-muted-foreground">{operation === 'Merge' ? 'Combine selected files in order' : operation === 'Split' ? 'Create one file per page' : operation === 'Rotate' ? 'Rotate every page clockwise' : 'Save searchable text'}</span><div className="ml-auto flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void choose()}><FilePlus2/>Choose PDFs</Button><Button size="sm" onClick={() => void run()} disabled={!files.length || busy}>{busy ? <Loader2 className="animate-spin"/> : <Play/>}Run</Button></div></div><Notice>{notice}</Notice><ScrollArea className="min-h-0 flex-1"><div className="p-5"><section className="border border-border"><header className="flex h-10 items-center border-b border-border px-3"><h2 className="text-xs font-medium">Input files</h2><span className="ml-auto text-xxs text-muted-foreground">{files.length} selected</span></header>{files.length ? <ol className="divide-y divide-border">{files.map((file, index) => <li key={`${index}:${file}`} className="flex items-center gap-3 px-3 py-2.5"><span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span><FileText className="size-4 text-muted-foreground"/><span className="min-w-0 flex-1 truncate text-sm">{titleFromPath(file)}</span><IconButton label="Remove input" onClick={() => removeInput(index)}><Trash2/></IconButton></li>)}</ol> : <button type="button" onClick={() => void choose()} className="flex h-36 w-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground hover:bg-muted/20"><FilePlus2 className="size-5"/>Choose one or more PDF files</button>}</section>{data.records.length > 0 && <section className="mt-5"><h2 className="mb-2 text-xs font-medium text-muted-foreground">Recent jobs</h2><div className="divide-y divide-border border-y border-border">{data.records.slice(0, 10).map((item) => <div key={item.id} className="flex items-center gap-3 py-2.5"><Check className="size-4 text-success"/><div className="min-w-0 flex-1"><p className="truncate text-sm">{item.title}</p><p className="truncate text-xs text-muted-foreground">{item.values.outputPath}</p></div><IconButton label="Remove history entry" onClick={() => removeOne(persist, item.id)}><Trash2/></IconButton></div>)}</div></section>}</div></ScrollArea></div></div></AppFrame>;
}

function FilesWorkspace({ definition }: { definition: SelfHostedToolDefinition }) {
  const [data, persist] = useLifeCollection(definition.pluginId); const [root, setRoot] = useSetting('managedRoot'); const [query, setQuery] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(''); const visible = data.records.filter((item) => item.title.toLowerCase().includes(query.toLowerCase()));
  const choose = async () => { const desktop = nativeDesktop(); if (!desktop) return setNotice(capabilityMessage('device.folders')); const value = await desktop.managedFiles.chooseRoot(); if (value) { setRoot(value); setNotice('Folder selected. Index it to refresh the file list.'); } };
  const index = async () => { const desktop = nativeDesktop(); if (!desktop || !root) return; setBusy(true); try { const result = await desktop.managedFiles.index(root); const incoming = result.files.map((item) => makeRecord(definition, item.name, item.category, { location: item.path, root: item.root, size: String(item.size), modifiedAt: item.modifiedAt, extension: item.extension, externalId: item.path }, { status: 'Available' })); persist((current) => ({ ...current, records: mergeBy(current.records, incoming, 'externalId') })); setNotice(`${result.files.length} files indexed${result.truncated ? ' · stopped at 5,000' : ''}.`); } catch (error) { setNotice(error instanceof Error ? error.message : 'Indexing failed.'); } finally { setBusy(false); } };
  return <AppFrame icon={FolderOpen} title="Managed Files" meta={root ? titleFromPath(root) : 'No folder selected'} actions={<><Button size="sm" variant="outline" onClick={() => void choose()}><FolderSearch/>Choose folder</Button><Button size="sm" onClick={() => void index()} disabled={!root || busy}>{busy ? <Loader2 className="animate-spin"/> : <RefreshCw/>}Index</Button></>}><div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4"><div className="relative w-80"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground"/><Input aria-label="Search files" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by filename" className="pl-8"/></div><span className="truncate text-xs text-muted-foreground">{root}</span></div><Notice>{notice}</Notice><ScrollArea className="min-h-0 flex-1">{visible.length ? <Table><TableHeader><TableRow><TableHead>Name</TableHead><TableHead className="w-28">Kind</TableHead><TableHead className="w-28 text-right">Size</TableHead><TableHead className="w-44">Modified</TableHead><TableHead className="w-12"/></TableRow></TableHeader><TableBody>{visible.map((item) => <TableRow key={item.id} className="cursor-pointer" onDoubleClick={() => void nativeDesktop()?.managedFiles.open(item.values.location)}><TableCell><div className="flex items-center gap-2"><FileText className="size-4 text-muted-foreground"/><span className="max-w-xl truncate font-medium">{item.title}</span></div></TableCell><TableCell className="text-xs text-muted-foreground">{item.category}</TableCell><TableCell className="text-right text-xs tabular-nums text-muted-foreground">{formatSize(item.values.size)}</TableCell><TableCell className="text-xs text-muted-foreground">{formatDate(item.values.modifiedAt)}</TableCell><TableCell><IconButton label="Open file" onClick={() => void nativeDesktop()?.managedFiles.open(item.values.location)}><ExternalLink/></IconButton></TableCell></TableRow>)}</TableBody></Table> : <EmptyPanel icon={FolderOpen} title="No indexed files" description="Choose a folder, then index it. Modulo ignores symlinks and never changes the source files."/>}</ScrollArea></AppFrame>;
}

type CaldavDraft = { href?: string; etag?: string; calendarUrl: string; originalCalendarUrl?: string; title: string; date: string; start: string; end: string; allDay: boolean; location: string; description: string };
function todayIso() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }
function addDays(day: string, days: number) { const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() + days); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function emptyDraft(calendarUrl: string, date = todayIso()): CaldavDraft { return { calendarUrl, title: '', date, start: '09:00', end: '10:00', allDay: false, location: '', description: '' }; }
function draftOf(item: LifeRecord): CaldavDraft {
  const v = item.values; const allDay = v.allDay === 'true';
  return { href: v.href, etag: v.etag, calendarUrl: v.calendarUrl, originalCalendarUrl: v.calendarUrl, title: item.title, date: (v.startsAt || '').slice(0, 10), start: localTime(v.startsAt || '') ?? '09:00', end: localTime(v.endsAt || '') ?? '10:00', allDay, location: v.location || '', description: v.description || '' };
}
const ALL_CALENDARS = 'all';

/** The day's eight blocks, the same board as in the Planner (items in the daily note, times and items mirrored to the calendar). */
function CaldavDayBlocks({ workspace, onError }: { workspace?: WorkspaceViewProps; onError: (message: string) => void }) {
  const [day, setDay] = useState(todayIso()); const [drafts, setDrafts] = useState<Record<string, string>>({});
  const editor = useDayBlockEditor(workspace?.data, day, onError);
  if (!workspace) return <EmptyPanel icon={CalendarDays} title="Day blocks need the workspace" description="Open this tool from the workspace to edit day blocks."/>;
  const add = (blockId: (typeof DAY_BLOCKS)[number]['id']) => { const text = drafts[blockId]?.trim(); if (!text) return; void editor.setItems(blockId, [...editor.plan[blockId], { text, done: false }]); setDrafts((current) => ({ ...current, [blockId]: '' })); };
  return <ScrollArea className="min-h-0 flex-1"><div className="mx-auto max-w-4xl px-5 py-4">
    <div className="mb-3 flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</Button><Input type="date" value={day} onChange={(event) => event.target.value && setDay(event.target.value)} className="h-8 w-40"/><Button size="sm" variant="outline" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</Button>{day !== todayIso() && <Button size="sm" variant="ghost" onClick={() => setDay(todayIso())}>Today</Button>}<span className="ml-auto text-xs text-muted-foreground">{formatDate(day)}</span></div>
    <div className="grid gap-3 md:grid-cols-2">{DAY_BLOCKS.map((block) => { const items = editor.plan[block.id]; const occurrence = editor.occurrences[block.id]; return <section key={block.id} className="rounded-md border border-border">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/70 px-3 py-2"><div><h3 className="text-sm font-medium">{block.label}</h3><p className="text-xs text-muted-foreground">{occurrence ? `In ${occurrence.calendarName}` : 'Not in the calendar on this day'}</p></div>
        <DayBlockTimeEditor start={editor.times[block.id].start} end={editor.times[block.id].end} synced={Boolean(occurrence)} onSave={(start, end) => editor.setTime(block.id, start, end)}/></header>
      <div className="flex flex-col gap-1.5 p-3">{items.map((item, index) => <div key={`${item.text}-${index}`} className="flex min-w-0 items-center gap-2">
        <input type="checkbox" checked={item.done} aria-label={`Mark ${item.text} ${item.done ? 'open' : 'done'}`} onChange={(event) => void editor.setItems(block.id, items.map((entry, i) => i === index ? { ...entry, done: event.target.checked } : entry))}/>
        <span className={cn('min-w-0 flex-1 truncate text-sm', item.done && 'text-muted-foreground line-through')}>{item.text}</span>
        <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`Delete ${item.text}`} onClick={() => void editor.setItems(block.id, items.filter((_, i) => i !== index))}><Trash2 className="size-3.5"/></button></div>)}
        <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); add(block.id); }}><Input value={drafts[block.id] ?? ''} onChange={(event) => setDrafts((current) => ({ ...current, [block.id]: event.target.value }))} placeholder="Add an item" className="h-8" aria-label={`Add an item to ${block.label}`}/><Button size="sm" variant="outline" type="submit" disabled={!drafts[block.id]?.trim()}>Add</Button></form>
      </div></section>; })}</div>
    <p className="mt-3 text-xs text-muted-foreground">Items are kept in the day’s note and copied into that day’s block in the calendar. Changing a time affects this day only.</p>
  </div></ScrollArea>;
}

function CaldavWorkspace({ definition, workspace }: { definition: SelfHostedToolDefinition; workspace?: WorkspaceViewProps }) {
  const [data, persist] = useLifeCollection(definition.pluginId); const [url, setUrl] = useSetting('caldavUrl', 'http://127.0.0.1:5232/');
  const [blocksCalendar, setBlocksCalendar] = useSetting('caldavBlocksCalendar', '');
  const [storedCalendars, setStoredCalendars] = useSetting(CALENDARS_SETTING, '');
  const [connection, setConnection] = useState(false); const [username, setUsername] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(''); const [error, setError] = useState(false);
  const [calendars, setCalendars] = useState<CaldavCalendar[]>([]); const [draft, setDraft] = useState<CaldavDraft | null>(null); const [confirmDelete, setConfirmDelete] = useState(false);
  const [filter, setFilter] = useState(ALL_CALENDARS); const [mode, setMode] = useState<'agenda' | 'blocks'>('agenda');
  const fail = (failure: unknown, fallback: string) => { setError(true); setNotice(failure instanceof Error ? failure.message : fallback); };
  const sync = useCallback(async (message?: string) => {
    setBusy(true); setError(false);
    try {
      const today = todayIso(); const result = await caldavServer.sync(url, { from: addDays(today, -14), to: addDays(today, 90), timezone: CALDAV_ZONE });
      const syncedAt = new Date().toISOString();
      const records = result.events.map((item) => makeRecord(definition, item.title, 'Event', {
        remoteId: item.remoteId, uid: item.uid, calendarUrl: item.calendarUrl, calendarName: item.calendarName, calendarColor: item.calendarColor,
        href: item.href, etag: item.etag, location: item.location, description: item.description, startsAt: item.startsAt, endsAt: item.endsAt,
        allDay: item.allDay, recurring: item.recurring, recurrenceId: item.recurrenceId, writable: item.writable, lastSynced: syncedAt,
      }, { status: 'Synced', date: item.startsAt.slice(0, 10) || undefined, endDate: item.endsAt.slice(0, 10) || undefined }));
      // The agenda mirrors the calendars for the window; nothing is kept that the server no longer has.
      persist((current) => ({ ...current, records }));
      setCalendars(result.calendars);
      // Kept on the server so Planner & Calendar lists every calendar, also ones without events.
      const list = JSON.stringify(result.calendars.map((calendar) => ({ url: calendar.url, name: calendar.name, color: calendar.color ?? '' })));
      setStoredCalendars(list);
      setNotice(message ?? `${result.events.length} events from ${result.calendars.length} calendars synchronized.`);
    } catch (failure) { fail(failure, 'CalDAV sync failed.'); } finally { setBusy(false); }
  }, [definition, persist, url, setStoredCalendars]);
  const connect = async () => {
    setBusy(true); setError(false);
    try { if (username || password) { if (!username || !password) throw new Error('Enter both username and password.'); await caldavServer.setCredentials(username, password); } setUsername(''); setPassword(''); setConnection(false); } catch (failure) { fail(failure, 'Saving the credentials failed.'); setBusy(false); return; }
    setBusy(false); await sync();
  };
  const knownCalendars = useMemo(() => {
    const byUrl = new Map<string, CaldavCalendar>(calendars.map((calendar) => [calendar.url, calendar]));
    for (const stored of parseStoredCalendars(storedCalendars)) if (!byUrl.has(stored.url)) byUrl.set(stored.url, { url: stored.url, name: stored.name, color: stored.color || null, writable: true });
    for (const item of data.records) if (item.values.calendarUrl && !byUrl.has(item.values.calendarUrl)) byUrl.set(item.values.calendarUrl, { url: item.values.calendarUrl, name: item.values.calendarName || item.values.calendarUrl, color: item.values.calendarColor || null, writable: item.values.writable !== 'false' });
    return [...byUrl.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [calendars, data.records, storedCalendars]);
  const writable = knownCalendars.filter((calendar) => calendar.writable);
  const blocksCalendarName = knownCalendars.find((calendar) => calendar.url === blocksCalendar)?.name;
  const mismatches = useMemo(() => findDayBlockMismatches(data.records.map(recordInstance), todayIso(), blocksCalendar || undefined), [data.records, blocksCalendar]);
  const align = async () => {
    setBusy(true); setError(false); let moved = 0;
    try { for (const mismatch of mismatches) { await caldavServer.retimeSeries({ href: mismatch.href, etag: mismatch.etag, start: mismatch.target.start, end: mismatch.target.end, from: todayIso(), timezone: CALDAV_ZONE }); moved += 1; } }
    catch (failure) { fail(failure, 'Aligning the day blocks failed.'); setBusy(false); if (moved) await sync(`${moved} of ${mismatches.length} day blocks aligned before an error.`); return; }
    setBusy(false); await sync(`${moved} day blocks aligned to Modulo from today on; earlier days keep their old times.`);
  };
  const save = async () => {
    if (!draft) return; setBusy(true); setError(false);
    try {
      const startsAt = draft.allDay ? draft.date : `${draft.date}T${draft.start}`;
      const endsAt = draft.allDay ? addDays(draft.date, 1) : `${draft.end <= draft.start ? addDays(draft.date, 1) : draft.date}T${draft.end}`;
      const saved = await caldavServer.save({ href: draft.href, etag: draft.etag, calendarUrl: draft.originalCalendarUrl ?? draft.calendarUrl, title: draft.title, startsAt, endsAt, location: draft.location, description: draft.description, timezone: CALDAV_ZONE });
      const moving = Boolean(draft.href && draft.originalCalendarUrl && draft.calendarUrl !== draft.originalCalendarUrl);
      if (moving) await caldavServer.move(saved.href, draft.calendarUrl, saved.etag || undefined);
      const target = knownCalendars.find((calendar) => calendar.url === draft.calendarUrl)?.name ?? 'the calendar';
      const message = !draft.href ? `“${draft.title}” added to ${target}.` : moving ? `“${draft.title}” saved and moved to ${target}.` : `“${draft.title}” updated.`;
      setDraft(null); setBusy(false); await sync(message);
    } catch (failure) { fail(failure, 'Saving the event failed.'); setBusy(false); }
  };
  const remove = async () => {
    if (!draft?.href) return; setBusy(true); setError(false);
    try { await caldavServer.remove(draft.href, draft.etag); const title = draft.title; setDraft(null); setConfirmDelete(false); setBusy(false); await sync(`“${title}” deleted from the calendar.`); }
    catch (failure) { fail(failure, 'Deleting the event failed.'); setBusy(false); }
  };
  const open = (item: LifeRecord) => {
    if (item.values.recurring === 'true') { setError(false); setNotice(`“${item.title}” repeats. Change one day’s times and items under Day blocks; edit the series itself in your calendar app.`); return; }
    if (item.values.writable === 'false') { setError(false); setNotice(`“${item.title}” is in a calendar this account may not write to.`); return; }
    setConfirmDelete(false); setDraft(draftOf(item));
  };
  const visible = useMemo(() => filter === ALL_CALENDARS ? data.records : data.records.filter((item) => item.values.calendarUrl === filter), [data.records, filter]);
  const groups = useMemo(() => Object.entries([...visible].sort((a, b) => (a.values.startsAt || a.date || '').localeCompare(b.values.startsAt || b.date || '')).reduce<Record<string, LifeRecord[]>>((result, item) => { const key = item.date || 'Unscheduled'; (result[key] ||= []).push(item); return result; }, {})), [visible]);
  const newEventCalendar = (filter !== ALL_CALENDARS && writable.some((calendar) => calendar.url === filter) ? filter : writable[0]?.url) ?? '';
  const summary = `${visible.length} events · ${knownCalendars.length} calendars`;
  return <AppFrame icon={CalendarDays} title="CalDAV Agenda" actions={<>
    <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="View"><Button size="sm" variant={mode === 'agenda' ? 'secondary' : 'ghost'} className="h-7" onClick={() => setMode('agenda')}>Agenda</Button><Button size="sm" variant={mode === 'blocks' ? 'secondary' : 'ghost'} className="h-7" onClick={() => setMode('blocks')}>Day blocks</Button></div>
    {mode === 'agenda'
      ? <Select value={filter} onValueChange={setFilter}><SelectTrigger className="h-8 w-52" aria-label="Calendar"><CalendarDays className="size-3.5 text-muted-foreground"/><SelectValue/></SelectTrigger><SelectContent><SelectItem value={ALL_CALENDARS}>All calendars</SelectItem>{knownCalendars.map((calendar) => <SelectItem key={calendar.url} value={calendar.url}>{calendar.name}</SelectItem>)}</SelectContent></Select>
      : <Select value={blocksCalendar || 'auto'} onValueChange={(value) => setBlocksCalendar(value === 'auto' ? '' : value)}><SelectTrigger className="h-8 w-56" aria-label="Day blocks calendar"><CalendarDays className="size-3.5 text-muted-foreground"/><SelectValue/></SelectTrigger><SelectContent><SelectItem value="auto">Automatic (“Time Blocks”)</SelectItem>{knownCalendars.map((calendar) => <SelectItem key={calendar.url} value={calendar.url}>{calendar.name}</SelectItem>)}</SelectContent></Select>}
    <Button size="sm" variant="outline" onClick={() => setConnection(true)}><Settings2/>Connection</Button>
    {mode === 'agenda' && <Button size="sm" variant="outline" disabled={busy || !writable.length} onClick={() => { setConfirmDelete(false); setDraft(emptyDraft(newEventCalendar)); }}><FilePlus2/>New event</Button>}
    <Button size="sm" onClick={() => void sync()} disabled={busy}>{busy ? <Loader2 className="animate-spin"/> : <RefreshCw/>}Sync</Button></>}>
    {/* One fixed-height status line: messages and the day-block check never push the content down. */}
    <div className="flex h-9 shrink-0 items-center gap-3 border-b border-border px-4 text-xs" role="status" data-testid="caldav-status">
      <span className={cn('min-w-0 flex-1 truncate', error ? 'text-destructive' : 'text-muted-foreground')} title={notice}>{busy ? 'Synchronizing…' : notice || summary}</span>
      {mismatches.length > 0 && <span className="flex shrink-0 items-center gap-2"><span className="text-muted-foreground" title={mismatches.map((m) => `${m.title} ${m.current.start}–${m.current.end} → ${m.target.start}–${m.target.end}`).join('\n')}>{mismatches.length} day {mismatches.length === 1 ? 'block differs' : 'blocks differ'} from Modulo</span><Button size="sm" className="h-7" disabled={busy} onClick={() => void align()}><Clock3/>Align to Modulo</Button></span>}
    </div>
    {mode === 'blocks' ? <CaldavDayBlocks workspace={workspace} onError={(message) => { setError(true); setNotice(message); }}/> :
    <ScrollArea className="min-h-0 flex-1">{groups.length ? <div className="mx-auto max-w-4xl px-5 py-4">{groups.map(([date, items]) => <section key={date} className="mb-5"><h2 className="mb-2 border-b border-border pb-2 text-xs font-medium text-muted-foreground">{date === 'Unscheduled' ? date : formatDate(date)}</h2><div className="divide-y divide-border">{items.map((item) => <button type="button" key={item.id} onClick={() => open(item)} className="flex w-full items-start gap-3 py-3 text-left hover:bg-muted/40">
      <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.values.calendarColor || 'var(--muted-foreground)' }}/>
      <div className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{item.values.allDay === 'true' || !item.values.startsAt?.includes('T') ? 'All day' : `${localTime(item.values.startsAt) ?? ''}–${localTime(item.values.endsAt || '') ?? ''}`}</div>
      <div className="min-w-0 flex-1"><p className="text-sm font-medium">{item.title}</p><p className="mt-0.5 text-xs text-muted-foreground">{item.values.calendarName}{item.values.location ? ` · ${item.values.location}` : ''}</p>{item.values.description && <p className="mt-1 line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{item.values.description}</p>}</div>
      {item.values.recurring === 'true' ? <Badge variant="outline">Repeats</Badge> : <StatusBadge status={item.status} completedStatuses={definition.config.completedStatuses}/>}</button>)}</div></section>)}</div> : <EmptyPanel icon={CalendarDays} title={filter === ALL_CALENDARS ? 'Agenda is empty' : 'No events in this calendar'} description="Connect a Radicale principal (for example …/ik/) or a single CalDAV calendar, then synchronize."/>}</ScrollArea>}
    <ServiceDialog open={connection} onOpenChange={setConnection} title="CalDAV connection" description="A principal URL (…/user/) syncs every calendar below it; a calendar URL syncs just that one. Credentials are stored encrypted on the Modulo server." action={() => void connect()} actionLabel="Save and sync" busy={busy}>
      <Field label="Calendar or principal URL"><Input value={url} onChange={(event) => setUrl(event.target.value)}/></Field>
      <Field label="Username"><Input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" placeholder="unchanged"/></Field>
      <Field label="Password"><Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="unchanged"/></Field>
      <Field label="Day blocks calendar"><Select value={blocksCalendar || 'auto'} onValueChange={(value) => setBlocksCalendar(value === 'auto' ? '' : value)}><SelectTrigger aria-label="Day blocks calendar"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="auto">Automatic (named “Time Blocks”)</SelectItem>{knownCalendars.map((calendar) => <SelectItem key={calendar.url} value={calendar.url}>{calendar.name}</SelectItem>)}</SelectContent></Select></Field>
      {blocksCalendarName && <p className="px-1 text-xs text-muted-foreground">Day blocks are read from and written to {blocksCalendarName}.</p>}
    </ServiceDialog>
    {draft && <ServiceDialog open onOpenChange={(value) => { if (!value) setDraft(null); }} title={draft.href ? 'Edit event' : 'New event'} description={draft.href ? 'Saved straight to the calendar. Pick another calendar to move the event there.' : 'Saved straight to the calendar.'} action={() => void save()} actionLabel={draft.href ? 'Save' : 'Add'} busy={busy}>
      <Field label="Calendar"><Select value={draft.calendarUrl} onValueChange={(value) => setDraft({ ...draft, calendarUrl: value })}><SelectTrigger aria-label="Calendar"><SelectValue placeholder="Calendar"/></SelectTrigger><SelectContent>{writable.map((calendar) => <SelectItem key={calendar.url} value={calendar.url}>{calendar.name}</SelectItem>)}</SelectContent></Select></Field>
      <Field label="Title"><Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })}/></Field>
      <Field label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })}/></Field>
      <Field label="All day"><input type="checkbox" checked={draft.allDay} onChange={(event) => setDraft({ ...draft, allDay: event.target.checked })} aria-label="All day"/></Field>
      {!draft.allDay && <><Field label="Starts"><Input type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })}/></Field><Field label="Ends"><Input type="time" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })}/></Field></>}
      <Field label="Location"><Input value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })}/></Field>
      <Field label="Description"><Textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })}/></Field>
      {draft.href && <div className="flex justify-end pt-2">{confirmDelete ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}><Trash2/>Really delete</Button> : <Button size="sm" variant="outline" onClick={() => setConfirmDelete(true)}><Trash2/>Delete event</Button>}</div>}
    </ServiceDialog>}
  </AppFrame>;
}

function NtfyWorkspace({ definition }: { definition: SelfHostedToolDefinition }) {
  const [data, persist] = useLifeCollection(definition.pluginId); const [dialog, setDialog] = useState(false); const [endpoint, setEndpoint] = useSetting('ntfyEndpoint', 'http://homeserver.local:8081'); const [topic, setTopic] = useSetting('ntfyTopic', 'modulo'); const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [priority, setPriority] = useState('default'); const [token, setToken] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  const saveConnection = async () => { try { if (token) await networkServices().credentials.set('ntfyToken', token); } catch (error) { setNotice(error instanceof Error ? error.message : 'The token was not saved.'); return; } setToken(''); setDialog(false); };
  const send = async () => { const desktop = networkServices(); setBusy(true); try { if (token) await desktop.credentials.set('ntfyToken', token); await desktop.ntfy.publish({ endpoint, topic, title: title || 'Modulo', message: body, priority }); const now = new Date().toISOString(); persist((current) => ({ ...current, records: [makeRecord(definition, title || 'Modulo notification', 'Update', { topic, message: body, priority, sentAt: now }, { status: 'Sent' }), ...current.records] })); setBody(''); setToken(''); setNotice(`Published to ${topic}.`); } catch (error) { setNotice(error instanceof Error ? error.message : 'Publishing failed.'); } finally { setBusy(false); } };
  return <AppFrame icon={BellRing} title="Notification Gateway" meta={topic ? `Topic: ${topic}` : 'Not configured'} actions={<Button size="sm" variant="outline" onClick={() => setDialog(true)}><Settings2/>Connection</Button>}><Notice>{notice}</Notice><div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(22rem,2fr)_minmax(20rem,3fr)]"><ScrollArea className="border-r border-border"><div className="p-5"><h2 className="text-sm font-semibold">New notification</h2><div className="mt-4 space-y-1 border-y border-border py-2"><Field label="Title"><Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Optional title"/></Field><Field label="Message"><Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={7} placeholder="Write the notification…"/></Field><Field label="Priority"><Select value={priority} onValueChange={setPriority}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{['min', 'low', 'default', 'high', 'max'].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></Field></div><div className="mt-3 flex justify-end"><Button onClick={() => void send()} disabled={!body.trim() || !endpoint || !topic || busy}>{busy ? <Loader2 className="animate-spin"/> : <Send/>}Send notification</Button></div></div></ScrollArea><ScrollArea><div className="p-5"><h2 className="mb-3 text-sm font-semibold">Delivery history</h2>{data.records.length ? <div className="divide-y divide-border border-y border-border">{data.records.map((item) => <div key={item.id} className="flex gap-3 py-3"><BellRing className="mt-0.5 size-4 text-muted-foreground"/><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="truncate text-sm font-medium">{item.title}</p><Badge variant="outline" className="rounded-sm">{item.values.priority || 'default'}</Badge></div><p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{item.values.message}</p><p className="mt-1 text-xxs text-muted-foreground">{item.values.topic} · {formatDate(item.values.sentAt)}</p></div><IconButton label="Remove history entry" onClick={() => removeOne(persist, item.id)}><Trash2/></IconButton></div>)}</div> : <EmptyPanel icon={BellRing} title="No deliveries yet" description="Sent notifications appear here with their topic and priority."/>}</div></ScrollArea></div><ServiceDialog open={dialog} onOpenChange={setDialog} title="ntfy connection" description="Configure the ntfy server and default topic. Access tokens are OS-encrypted." action={() => void saveConnection()} actionLabel="Save"><Field label="Server URL"><Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)}/></Field><Field label="Default topic"><Input value={topic} onChange={(event) => setTopic(event.target.value)}/></Field><Field label="Access token" hint="Optional; encrypted by the operating system"><Input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off"/></Field></ServiceDialog></AppFrame>;
}
