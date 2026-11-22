import { Archive, ArchiveRestore, ClipboardPaste, ExternalLink, Mail, Star, StarOff, Upload, X } from 'lucide-react';
import { useState } from 'react';
import { Button, Input, Label, Textarea, buttonVariants, cn } from '@/ui';
import { GmailConnection } from './GmailConnection';
import { useNewsletterStore } from './useNewsletterStore';
import { useAction, uid, now } from '../workspaceTools/shared';
import { FilterTabs, ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { mergeNewsletters, safeUrl, type Newsletter } from './model';
import { importNewsletter } from './newsletterImport';
import { HandOffMenu } from '../FlowControls';

type Filter = 'Unread' | 'Saved' | 'Archived' | 'All';

export default function NewsletterInboxView() {
  const store = useNewsletterStore(); const action = useAction();
  const [title, setTitle] = useState(''); const [sender, setSender] = useState(''); const [body, setBody] = useState(''); const [url, setUrl] = useState('');
  const [filter, setFilter] = useState<Filter>('Unread'); const [selected, setSelected] = useState(''); const [showCapture, setShowCapture] = useState(false);
  const items = store.value.items;
  const visible = items.filter(item => filter === 'All' || item.status === filter);
  const issue = items.find(item => item.id === selected);
  const count = (status: Filter) => status === 'All' ? items.length : items.filter(item => item.status === status).length;
  const saveStatus = (id: string, status: Newsletter['status']) => action.run(() => store.save(previous => ({ items: previous.items.map(item => item.id === id ? { ...item, status } : item) })));

  return <ToolPage title="Newsletter Inbox" icon={Mail} wide description={`${count('Unread')} unread · imported issues are shown as plain text`}
    notice={<>{store.notice}{action.alert}</>}
    actions={<>
      <label className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'cursor-pointer', (!store.ready || action.busy) && 'pointer-events-none opacity-50')}><Upload />Import email<input type="file" accept=".eml,message/rfc822" multiple className="sr-only" disabled={!store.ready || action.busy} onChange={event => {
        const files = [...(event.target.files ?? [])]; event.target.value = '';
        void action.run(async () => { if (files.length > 20) throw new Error('Import up to 20 emails at a time.'); const incoming: Newsletter[] = []; for (const file of files) { if (file.size > 2000000) throw new Error(`${file.name} exceeds 2 MB.`); incoming.push(await importNewsletter(await file.arrayBuffer(), file.name)); } await store.save(previous => ({ items: mergeNewsletters(previous.items, incoming) })); });
      }} /></label>
      <Button size="sm" variant={showCapture ? 'secondary' : 'outline'} onClick={() => setShowCapture(!showCapture)}>{showCapture ? <><X />Close capture</> : <><ClipboardPaste />Paste newsletter</>}</Button>
    </>}
    toolbar={<FilterTabs label="Show" value={filter} onChange={setFilter} options={(['Unread', 'Saved', 'Archived', 'All'] as Filter[]).map(value => ({ value, label: value, count: count(value) }))} />}>
    <GmailConnection onSynced={store.refresh} />
    {showCapture && <form className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void action.run(async () => {
      if (!title.trim() || !body.trim()) throw new Error('Add a subject and message.'); if (url.trim() && !safeUrl(url.trim())) throw new Error('Use an HTTP or HTTPS article URL.');
      const next: Newsletter = { id: uid(), title: title.trim(), sender: sender.trim(), body: body.trim(), url: url.trim(), receivedAt: now(), messageId: '', status: 'Unread' };
      await store.save(previous => ({ items: mergeNewsletters(previous.items, [next]) })); setTitle(''); setSender(''); setBody(''); setUrl(''); setShowCapture(false);
    }); }}>
      <div className="grid gap-1.5"><Label htmlFor="nl-subject">Subject</Label><Input id="nl-subject" value={title} onChange={e => setTitle(e.target.value)} required maxLength={1000} /></div>
      <div className="grid gap-1.5"><Label htmlFor="nl-sender">Sender</Label><Input id="nl-sender" value={sender} onChange={e => setSender(e.target.value)} maxLength={1000} /></div>
      <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="nl-url">Article URL (optional)</Label><Input id="nl-url" type="url" value={url} onChange={e => setUrl(e.target.value)} maxLength={4000} /></div>
      <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="nl-body">Message</Label><Textarea id="nl-body" rows={8} value={body} onChange={e => setBody(e.target.value)} required maxLength={200000} /></div>
      <div className="sm:col-span-2"><Button size="sm" disabled={!store.ready || action.busy}>Add newsletter</Button></div>
    </form>}

    {visible.length === 0 ? (
      <ToolEmpty icon={Mail} title={`No ${filter === 'All' ? '' : `${filter.toLowerCase()} `}newsletters`}>
        Connect Gmail for automatic delivery, import exported .eml files, or paste an issue.
      </ToolEmpty>
    ) : (
      <div className={cn('grid gap-4', issue && 'lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]')}>
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {visible.map(item => <li key={item.id} className={cn('flex items-center gap-2 px-3 py-2.5', item.id === selected ? 'bg-muted' : 'hover:bg-muted/40')}>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelected(item.id)}>
              <span className={cn('block truncate text-sm', item.status === 'Unread' && 'font-semibold')}>{item.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{item.sender || 'Unknown sender'} · {new Date(item.receivedAt).toLocaleDateString()}</span>
            </button>
            <HandOffMenu from="Awareness" origin="newsletter" item={{ title: item.title, url: safeUrl(item.url) || undefined, note: item.body.slice(0, 600), kind: 'story' }} label="" size="icon-sm" />
            <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={item.status === 'Saved' ? 'Mark unread' : 'Save'} disabled={!store.ready || action.busy} onClick={() => void saveStatus(item.id, item.status === 'Saved' ? 'Unread' : 'Saved')}>{item.status === 'Saved' ? <StarOff /> : <Star />}</Button>
            <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={item.status === 'Archived' ? 'Restore' : 'Archive'} disabled={!store.ready || action.busy} onClick={() => void saveStatus(item.id, item.status === 'Archived' ? 'Unread' : 'Archived')}>{item.status === 'Archived' ? <ArchiveRestore /> : <Archive />}</Button>
          </li>)}
        </ul>
        {issue && <article className="min-w-0 rounded-lg border border-border bg-card p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{issue.title}</h2><p className="text-xs text-muted-foreground">{issue.sender || 'Unknown sender'} · {new Date(issue.receivedAt).toLocaleString()}</p></div>
            <Button size="sm" variant="ghost" aria-label="Close reader" onClick={() => setSelected('')}><X /></Button>
          </div>
          <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-relaxed">{issue.body}</p>
          {safeUrl(issue.url) && <a className="mt-4 inline-flex items-center gap-1 text-sm text-primary hover:underline" href={safeUrl(issue.url)} target="_blank" rel="noreferrer">Open article<ExternalLink className="size-3.5" /></a>}
        </article>}
      </div>
    )}
  </ToolPage>;
}
