// The list of feeds Feeds & Reading Inbox follows: import or export OPML, add one feed, pause or remove
// feeds, and see per feed when it last synced, how many items it had, or why it failed.
import { useRef, useState } from 'react';
import { AlertTriangle, Download, Pause, Play, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import { useLifeCollection } from './useLifeCollection';
import { SUBSCRIPTIONS, importOpml, subscriptionRecord, toOpml } from './feedSubscriptions';
import type { LifeRecord } from './lifeStore';

export function FeedSubscriptions({ onSyncOne, busy }: { onSyncOne: (subscription: LifeRecord) => void; busy: boolean }) {
  const [data, persist] = useLifeCollection(SUBSCRIPTIONS);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const records = data.records.filter((record) => !query.trim() || `${record.title} ${record.category} ${record.values.feedUrl}`.toLowerCase().includes(query.trim().toLowerCase()));
  const groups = [...new Set(records.map((record) => record.category))].sort();
  const failing = data.records.filter((record) => record.values.lastError).length;
  const set = (id: string, update: Partial<LifeRecord>) => persist((current) => ({ ...current, records: current.records.map((record) => (record.id === id ? { ...record, ...update } : record)) }));
  const importFile = async (file: File) => {
    const { added, skipped } = importOpml(await file.text(), data.records);
    persist((current) => ({ ...current, records: [...current.records, ...added] }));
    setNotice(`Imported ${added.length} feeds${skipped ? `, ${skipped} already subscribed` : ''}. Sync to fetch their items.`);
  };
  const exportFile = () => {
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([toOpml(data.records)], { type: 'text/x-opml' })); link.download = 'modulo-feeds.opml'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  const add = () => {
    if (!/^https?:\/\//i.test(url.trim())) return;
    if (data.records.some((record) => record.values.feedUrl?.toLowerCase() === url.trim().toLowerCase())) { setNotice('Already subscribed.'); return; }
    persist((current) => ({ ...current, records: [...current.records, subscriptionRecord({ feedUrl: url.trim(), title: title.trim() || url.trim(), htmlUrl: '', category: category.trim() || 'Uncategorised' })] }));
    setUrl(''); setTitle('');
  };
  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" onClick={() => picker.current?.click()}><Upload />Import OPML</Button>
      <input ref={picker} type="file" accept=".opml,.xml,text/xml,application/xml,text/x-opml" className="hidden" aria-label="OPML file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ''; }} />
      <Button size="sm" variant="ghost" disabled={!data.records.length} onClick={exportFile}><Download />Export OPML</Button>
      <span className="text-xs text-muted-foreground">{data.records.length} feeds · {data.records.filter((record) => record.status === 'Active').length} active{failing ? <span className="text-warning"> · {failing} failing</span> : ''}</span>
    </div>
    {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
    <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_10rem_auto]" onSubmit={(event) => { event.preventDefault(); add(); }}>
      <Input aria-label="Feed URL" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.org/feed.xml" className="h-8 text-xs" />
      <Input aria-label="Feed title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Title" className="h-8 text-xs" />
      <Input aria-label="Feed category" value={category} onChange={(event) => setCategory(event.target.value)} placeholder="Category" list="feed-categories" className="h-8 text-xs" />
      <datalist id="feed-categories">{[...new Set(data.records.map((record) => record.category))].map((item) => <option key={item} value={item} />)}</datalist>
      <Button size="sm" className="h-8" disabled={!/^https?:\/\//i.test(url.trim())}><Plus />Add</Button>
    </form>
    {data.records.length > 8 && <Input aria-label="Filter feeds" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter feeds" className="h-8 text-xs" />}
    <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
      {groups.map((group) => <section key={group} aria-label={group} className="space-y-1">
        <h3 className="text-xxs font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3>
        <ul className="divide-y divide-border rounded-md border border-border">{records.filter((record) => record.category === group).map((record) => <li key={record.id} className="flex items-start gap-2 px-2 py-1.5">
          <div className="min-w-0 flex-1">
            <p className={cn('truncate text-xs font-medium', record.status !== 'Active' && 'text-muted-foreground')}>{record.title}</p>
            <p className="truncate text-xxs text-muted-foreground">{record.values.feedUrl}</p>
            {record.values.lastError ? <p className="flex items-center gap-1 text-xxs text-warning"><AlertTriangle className="size-3" aria-hidden="true" />{record.values.lastError}</p>
              : record.values.lastSyncAt && <p className="text-xxs text-muted-foreground">Synced {new Date(record.values.lastSyncAt).toLocaleString()} · {record.values.lastCount} items</p>}
          </div>
          <Button size="icon-sm" variant="ghost" aria-label={`Sync ${record.title}`} disabled={busy || record.status !== 'Active'} onClick={() => onSyncOne(record)}><RefreshCw /></Button>
          <Button size="icon-sm" variant="ghost" aria-label={record.status === 'Active' ? `Pause ${record.title}` : `Resume ${record.title}`} onClick={() => set(record.id, { status: record.status === 'Active' ? 'Paused' : 'Active' })}>{record.status === 'Active' ? <Pause /> : <Play />}</Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Remove ${record.title}`} onClick={() => persist((current) => ({ ...current, records: current.records.filter((item) => item.id !== record.id) }))}><Trash2 /></Button>
        </li>)}</ul>
      </section>)}
      {!data.records.length && <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">No feeds yet. Import an OPML file or add a feed address.</p>}
    </div>
  </div>;
}
