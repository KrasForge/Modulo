// Page tools for Bookmarks & Read Later, which absorbed Web Archive and Web Watch: save a page with a
// durable copy, watch pages for changes, open snapshots, and bring links over from Karakeep or ArchiveBox.
import { useCallback, useEffect, useState } from 'react';
import { Archive, Eye, FolderOpen, Import, Loader2, RefreshCw } from 'lucide-react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/ui';
import { checkWatchesOnServer, desktopServices as nativeDesktop, networkServices } from '@/platform';
import { applyWatchUpdates, desktopWatches, isWatched, serverChecks, setWatch, watchStatus } from './bookmarkWatch';
import { useSelfHostedSetting } from './dayBlockEditor';
import type { LifePluginConfig } from './lifeConfigs';
import { newLifeId, type LifeRecord } from './lifeStore';
import { useLifeCollection } from './useLifeCollection';
import { HandOffMenu } from './FlowControls';

function bookmark(config: LifePluginConfig, title: string, values: Record<string, string>): LifeRecord {
  return { id: newLifeId('record'), title, status: config.statuses[0], category: 'Web page', recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [] };
}

/** Merge imported links by external ID, then by URL, keeping existing bookmarks and their notes. */
function mergeImported(current: LifeRecord[], incoming: LifeRecord[]): LifeRecord[] {
  const fresh = incoming.filter((item) => !current.some((existing) =>
    (item.values.externalId && existing.values.externalId === item.values.externalId) || (item.values.url && existing.values.url === item.values.url)));
  return [...fresh, ...current];
}

export function ReadLaterArchive({ config }: { config: LifePluginConfig }) {
  const [data, persist] = useLifeCollection(config.id);
  const watched = data.records.filter(isWatched);
  const [url, setUrl] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(false); const [provider, setProvider] = useState('Karakeep'); const [token, setToken] = useState('');
  const [apiUrl, setApiUrl] = useSelfHostedSetting('archiveApiUrl', 'http://homeserver.local:3002/api/v1/bookmarks');

  const capture = async () => {
    const services = networkServices(); setBusy(true); setNotice('');
    try {
      const item = await services.archive.capture(url.trim());
      const values: Record<string, string> = { url: item.originalUrl, localPath: item.localPath ?? '', archivedAt: item.archivedAt ?? '', contentHash: item.contentHash ?? '', mimeType: item.mimeType ?? '', sourceProvider: item.sourceProvider ?? 'Local capture' };
      persist((current) => ({ ...current, records: [bookmark(config, item.title || url.trim(), values), ...current.records] }));
      setUrl(''); setNotice(services.route === 'desktop' ? 'Saved with a local snapshot.' : 'Saved with a snapshot on your Modulo server.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Capture failed.'); } finally { setBusy(false); }
  };
  const watch = () => {
    const target = url.trim(); if (!/^https?:\/\//i.test(target)) { setNotice('Enter an http(s) URL to watch.'); return; }
    let title = target; try { title = new URL(target).hostname.replace(/^www\./, ''); } catch { /* keep the URL */ }
    persist((current) => ({ ...current, records: [setWatch(bookmark(config, title, { url: target }), 'start'), ...current.records] }));
    setUrl(''); setNotice('Watching for changes. Changed pages show up in Daily Briefing.');
  };
  const apply = useCallback((updates: Parameters<typeof applyWatchUpdates>[1]) =>
    persist((current) => ({ ...current, records: applyWatchUpdates(current.records, updates) })), [persist]);
  // The desktop app checks watched pages on its own schedule while Modulo is open.
  useEffect(() => {
    const desktop = nativeDesktop(); if (!desktop) return;
    void desktop.webWatch.sync(desktopWatches(data.records));
    return desktop.webWatch.onChanged((changed) => apply([{ ...changed, status: 'Changed' }]));
  }, [apply, data.records]);
  const check = async () => {
    setBusy(true); setNotice('');
    try {
      const local = nativeDesktop();
      // Elsewhere each check is a stateless server request whose result is stored on the bookmark.
      const updates = local ? await local.webWatch.check(watched.map((item) => item.id)) : await checkWatchesOnServer(serverChecks(data.records));
      apply(updates); setNotice(`${updates.length} watched ${updates.length === 1 ? 'page' : 'pages'} checked.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Check failed.'); } finally { setBusy(false); }
  };
  const importRemote = async () => {
    const services = networkServices(); setBusy(true); setNotice('');
    try {
      if (provider === 'Karakeep' && token) await services.credentials.set('karakeepToken', token);
      const items = await services.archive.import({ provider: provider as 'Karakeep' | 'ArchiveBox', url: apiUrl });
      const incoming = items.map((item) => bookmark(config, item.title, { url: item.url, sourceProvider: provider, archivedAt: item.createdAt ?? '', externalId: item.externalId ?? '', whySaved: item.summary ?? '' }));
      persist((current) => ({ ...current, records: mergeImported(current.records, incoming) }));
      setNotice(`${items.length} links imported from ${provider}.`); setToken(''); setDialog(false);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Import failed.'); } finally { setBusy(false); }
  };

  return <section aria-label="Save pages" className="shrink-0 border-b border-border bg-muted/10 px-4 py-2.5">
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (url.trim()) void capture(); }}>
      <Input aria-label="Page URL" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Paste a URL to save it with a snapshot…" className="h-8 min-w-0 flex-1 sm:max-w-xl" />
      <Button size="sm" disabled={!url.trim() || busy}>{busy ? <Loader2 className="animate-spin" /> : <Archive />}Save a copy</Button>
      <Button size="sm" type="button" variant="outline" disabled={!url.trim() || busy} onClick={watch}><Eye />Watch for changes</Button>
      {watched.length > 0 && <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => void check()}><RefreshCw />Check {watched.length} watched</Button>}
      <Button size="sm" type="button" variant="ghost" onClick={() => setDialog(true)}><Import />Import</Button>
    </form>
    {notice && <p className="mt-1.5 text-xs text-muted-foreground">{notice}</p>}
    <Dialog open={dialog} onOpenChange={setDialog}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Import saved links</DialogTitle><DialogDescription>Bring saved links across before retiring Karakeep or ArchiveBox. They join the queue as Inbox items.</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5"><Label>Service</Label><Select value={provider} onValueChange={setProvider}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Karakeep">Karakeep</SelectItem><SelectItem value="ArchiveBox">ArchiveBox</SelectItem></SelectContent></Select></div>
          <div className="grid gap-1.5"><Label htmlFor="archive-api">JSON API URL</Label><Input id="archive-api" value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} /></div>
          {provider === 'Karakeep' && <div className="grid gap-1.5"><Label htmlFor="archive-token">API token</Label><Input id="archive-token" type="password" value={token} onChange={(event) => setToken(event.target.value)} /><p className="text-xs text-muted-foreground">Encrypted by the operating system.</p></div>}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialog(false)}>Cancel</Button><Button onClick={() => void importRemote()} disabled={busy}>{busy && <Loader2 className="animate-spin" />}Import links</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

/** Row actions: watch state (start, mark a change seen, stop) and opening the local snapshot on desktop. */
export function BookmarkRowActions({ record, config }: { record: LifeRecord; config: LifePluginConfig }) {
  const [, persist] = useLifeCollection(config.id);
  const desktop = nativeDesktop();
  const update = (next: Parameters<typeof setWatch>[1]) => persist((current) => ({ ...current, records: current.records.map((item) => item.id === record.id ? setWatch(item, next) : item) }));
  const status = watchStatus(record);
  return <span className="flex shrink-0 items-center gap-1">
    <HandOffMenu from="Awareness" origin="bookmarks" item={{ title: record.title, url: record.values.url || undefined, note: record.values.whySaved, ref: `bookmark-read-later:${record.id}`, kind: 'page' }} label="" size="icon-sm" />
    {status === 'Changed' && <Button size="sm" variant="ghost" className="h-7 px-2 text-warning" title={record.values.changeSummary || 'The page changed since it was last seen.'} onClick={() => update('seen')}>Changed · mark seen</Button>}
    {status === 'Failed' && <span className="text-xxs text-destructive" title={record.values.error}>Check failed</span>}
    {record.values.url && (status
      ? <Button size="icon-sm" variant="ghost" aria-label="Stop watching" title={`Watching every ${record.values.frequencyMinutes || 60} min. Click to stop.`} onClick={() => update('stop')}><Eye className="text-primary" /></Button>
      : <Button size="icon-sm" variant="ghost" aria-label="Watch for changes" title="Watch for changes" onClick={() => update('start')}><Eye className="opacity-40" /></Button>)}
    {record.values.localPath && desktop && <Button size="icon-sm" variant="ghost" aria-label="Open local snapshot" title="Open local snapshot" onClick={() => void desktop.archive.open(record.values.localPath)}><FolderOpen /></Button>}
  </span>;
}
