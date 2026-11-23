// Awareness → Watched pages: web pages checked for changes (formerly part of Bookmarks & Read Later).
// Changes show up in the Daily Briefing; here you add pages, check now, see what changed, mark a change
// seen, pause or stop watching. The desktop app checks on its own schedule while Modulo is open.
import { useCallback, useEffect, useState } from 'react';
import { Eye, Loader2, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { checkWatchesOnServer, desktopServices as nativeDesktop } from '@/platform';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@/ui';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { HandOffMenu } from './FlowControls';
import { WATCHED_PAGES, applyWatchUpdates, desktopWatches, isWatched, newWatchedPage, parseWatchLines, serverChecks, setWatch, watchStatus } from './bookmarkWatch';
import { useWatchMigration } from './useWatchMigration';

const INTERVALS: [string, string][] = [['15', 'Every 15 min'], ['60', 'Hourly'], ['360', 'Every 6 h'], ['1440', 'Daily']];
const STATUS_CLASS: Record<string, string> = { Changed: 'text-warning', Failed: 'text-destructive', Paused: 'text-muted-foreground', Active: 'text-success' };
const when = (value?: string) => { const time = Date.parse(value ?? ''); return time ? new Date(time).toLocaleString() : 'never'; };

export function WatchedPagesView() {
  useWatchMigration();
  const [data, persist] = useLifeCollection(WATCHED_PAGES);
  const pages = data.records.filter(isWatched).sort((a, b) => Number(watchStatus(b) === 'Changed') - Number(watchStatus(a) === 'Changed') || (b.values.lastChanged ?? '').localeCompare(a.values.lastChanged ?? ''));
  const [url, setUrl] = useState(''); const [title, setTitle] = useState(''); const [interval, setIntervalMinutes] = useState('60'); const [selector, setSelector] = useState('');
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(''); const [open, setOpen] = useState<string>();
  const apply = useCallback((updates: Parameters<typeof applyWatchUpdates>[1]) => persist((current) => ({ ...current, records: applyWatchUpdates(current.records, updates) })), [persist]);
  // The desktop app checks watched pages on its own schedule while Modulo is open.
  useEffect(() => {
    const desktop = nativeDesktop(); if (!desktop) return;
    void desktop.webWatch.sync(desktopWatches(data.records));
    return desktop.webWatch.onChanged((changed) => apply([{ ...changed, status: 'Changed' }]));
  }, [apply, data.records]);
  const update = (id: string, next: Parameters<typeof setWatch>[1]) =>
    persist((current) => ({ ...current, records: next === 'stop' ? current.records.filter((item) => item.id !== id) : current.records.map((item) => item.id === id ? { ...setWatch(item, next), status: next === 'pause' ? 'Paused' : 'Active' } : item) }));
  const add = () => {
    const target = url.trim(); if (!/^https?:\/\//i.test(target)) { setNotice('Enter an http(s) URL to watch.'); return; }
    if (data.records.some((item) => item.values.url === target)) { setNotice('That page is already watched.'); return; }
    let name = title.trim(); if (!name) { try { name = new URL(target).hostname.replace(/^www\./, ''); } catch { name = target; } }
    persist((current) => ({ ...current, records: [newWatchedPage(target, name, Number(interval), selector.trim()), ...current.records] }));
    setUrl(''); setTitle(''); setSelector(''); setNotice('Watching. Changes show up here and in the Daily Briefing.');
  };
  const check = async (ids?: string[]) => {
    setBusy(true); setNotice('');
    try {
      const local = nativeDesktop();
      const targets = ids ?? pages.filter((item) => watchStatus(item) !== 'Paused').map((item) => item.id);
      const updates = local ? await local.webWatch.check(targets) : await checkWatchesOnServer(serverChecks(data.records, targets));
      apply(updates);
      const changed = updates.filter((item) => item.status === 'Changed').length;
      setNotice(`${updates.length} ${updates.length === 1 ? 'page' : 'pages'} checked${changed ? `, ${changed} changed` : ''}.${!local && targets.length > 25 ? ' The server checks 25 at a time; check again for the rest.' : ''}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Check failed.'); } finally { setBusy(false); }
  };
  const changedCount = pages.filter((item) => watchStatus(item) === 'Changed').length;

  return <ToolPage title="Watched pages" icon={Eye} wide
    description={pages.length ? `${pages.length} watched${changedCount ? ` · ${changedCount} changed` : ''}` : 'Pages checked for changes; changes show up in the Daily Briefing'}
    actions={pages.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => void check()}>{busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}Check now</Button>}>
    <form className="mb-4 grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_12rem_9rem_auto]" onSubmit={(event) => { event.preventDefault(); add(); }}>
      <Input aria-label="Page URL" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.org/page-to-watch" className="h-8" />
      <Input aria-label="Name" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Name (optional)" className="h-8" />
      <Select value={interval} onValueChange={setIntervalMinutes}><SelectTrigger aria-label="Check interval" className="h-8"><SelectValue /></SelectTrigger>
        <SelectContent>{INTERVALS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
      <Button size="sm" className="h-8" disabled={!url.trim()}><Plus />Watch</Button>
      <Input aria-label="Text filter or selector" value={selector} onChange={(event) => setSelector(event.target.value)} placeholder="Only watch part of the page: CSS selector or text filter (optional)" className="h-8 text-xs sm:col-span-4" />
    </form>
    {notice && <p role="status" className="mb-3 text-xs text-muted-foreground">{notice}</p>}
    {!pages.length ? <ToolEmpty icon={Eye} title="No watched pages">Watch a pricing page, a policy, a docs page or a call for papers; when it changes, the change and a short diff appear here and in the Daily Briefing.</ToolEmpty>
      : <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">{pages.map((page) => {
        const status = watchStatus(page) ?? 'Active';
        const added = parseWatchLines(page.values.addedLines); const removed = parseWatchLines(page.values.removedLines);
        return <li key={page.id} className="space-y-1 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <a href={page.values.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-medium hover:underline">{page.title}</a>
            <span className={cn('text-xs font-medium', STATUS_CLASS[status])}>{status}</span>
            {status === 'Changed' && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => update(page.id, 'seen')}>Mark seen</Button>}
            <Button size="icon-sm" variant="ghost" aria-label={`Check ${page.title}`} disabled={busy || status === 'Paused'} onClick={() => void check([page.id])}><RefreshCw /></Button>
            <Button size="icon-sm" variant="ghost" aria-label={status === 'Paused' ? `Resume ${page.title}` : `Pause ${page.title}`} onClick={() => update(page.id, status === 'Paused' ? 'resume' : 'pause')}>{status === 'Paused' ? <Play /> : <Pause />}</Button>
            <HandOffMenu from="Awareness" origin="watched pages" item={{ title: page.title, url: page.values.url, note: page.values.changeSummary, ref: `${WATCHED_PAGES}:${page.id}`, kind: 'page' }} label="" size="icon-sm" />
            <Button size="icon-sm" variant="ghost" aria-label={`Stop watching ${page.title}`} onClick={() => update(page.id, 'stop')}><Trash2 /></Button>
          </div>
          <p className="truncate text-xs text-muted-foreground">{page.values.url} · {INTERVALS.find(([value]) => value === page.values.frequencyMinutes)?.[1] ?? `every ${page.values.frequencyMinutes || 60} min`}{page.values.selector ? ` · only “${page.values.selector}”` : ''} · checked {when(page.values.lastChecked)}{page.values.lastChanged ? ` · changed ${when(page.values.lastChanged)}` : ''}</p>
          {status === 'Failed' && page.values.error && <p className="text-xs text-destructive">{page.values.error}</p>}
          {page.values.changeSummary && <p className="text-xs">{page.values.changeSummary}{page.values.materiality && page.values.materiality !== 'Unknown' ? <span className="text-muted-foreground"> · {page.values.materiality.toLowerCase()}</span> : null}</p>}
          {(added.length > 0 || removed.length > 0) && <div>
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setOpen(open === page.id ? undefined : page.id)}>{open === page.id ? 'Hide changes' : `Show changes (${added.length} added, ${removed.length} removed)`}</button>
            {open === page.id && <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xxs">{[...removed.map((line) => `− ${line}`), ...added.map((line) => `+ ${line}`)].join('\n')}</pre>}
          </div>}
        </li>;
      })}</ul>}
  </ToolPage>;
}
