import { useEffect, useRef, useState } from 'react';
import type { WorkspaceViewProps } from '../plugins/types';
import { NotePropertyPanel } from '../../knowledge/NotePropertyPanel';
import { bodyOf, now, object, text, useAction, useToolStore } from './shared';
import { ToolEmpty, ToolPage } from './ToolPage';
import { FileUp, Inbox, Mic, Paperclip, Square } from 'lucide-react';
import { Button, Input, Label, Textarea, buttonVariants, cn } from '@/ui';
import { uploadFile } from './attachments';
import { extractDocument } from '../documentExtraction';

interface Capture { noteId: number; kind: string; capturedAt: string; filed: boolean }
interface InboxState { items: Capture[] }
const empty: InboxState = { items: [] };
function validate(value: unknown): InboxState {
  const root = object(value);
  if (!Array.isArray(root.items) || root.items.length > 5000) throw new Error('Invalid inbox.');
  for (const value of root.items) { const item = object(value); text(item.kind, 40); text(item.capturedAt, 100); if (!Number.isSafeInteger(item.noteId) || typeof item.filed !== 'boolean') throw new Error('Invalid capture.'); }
  return value as InboxState;
}
export default function InboxView({ data, onOpenNote }: WorkspaceViewProps) {
  const store = useToolStore('universal-inbox', empty, validate); const action = useAction();
  const [title, setTitle] = useState(''); const [content, setContent] = useState(''); const [selected, setSelected] = useState<number>();
  const [tags, setTags] = useState(''); const [destination, setDestination] = useState(''); const [showFiled, setShowFiled] = useState(false);
  const [recording, setRecording] = useState(false); const recorder = useRef<MediaRecorder>(); const stream = useRef<MediaStream>();
  const [voice, setVoice] = useState<File>();
  const [pendingAttachment, setPendingAttachment] = useState<{ noteId: number; file: File }>();
  useEffect(() => () => { if (recorder.current?.state === 'recording') { recorder.current.onstop = null; recorder.current.stop(); } stream.current?.getTracks().forEach(track => track.stop()); }, []);
  const note = data.notes.find(note => note.id === selected);
  const choose = (id: number) => { setSelected(id); setDestination(''); const note = data.notes.find(n => n.id === id); const source = note ? `${note.title} ${bodyOf(note)}`.toLowerCase() : ''; setTags(data.tags.filter(tag => source.includes(tag.name.toLowerCase())).map(tag => tag.name).join(', ')); };
  const capture = async (file?: File) => {
    if (pendingAttachment) throw new Error('Retry the pending attachment or discard it before capturing another item.');
    if (!title.trim() && !content.trim() && !file) throw new Error('Add text, a URL or a file.');
    if (file && file.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MB.');
    const textual = file && (/\.(md|txt|eml)$/i.test(file.name) || file.type.startsWith('text/'));
    // PDFs and images get their text extracted (OCR) so the note is searchable; the original is still attached.
    const scanned = file && !textual && (file.type === 'application/pdf' || file.type.startsWith('image/') || /\.pdf$/i.test(file.name));
    let extracted = '';
    if (scanned) { try { extracted = (await extractDocument(file!, file!.name)).text.trim(); } catch (error) { extracted = `Text extraction failed: ${error instanceof Error ? error.message : String(error)}`; } }
    const body = textual ? `${content}${content ? '\n\n' : ''}${await file!.text()}` : extracted ? `${content}${content ? '\n\n' : ''}${extracted}` : content;
    if (body.length > 200000) throw new Error('Text exceeds 200,000 characters. Capture a smaller document.');
    const created = await data.createNote(title.trim() || file?.name || 'Inbox capture', body);
    if (!created) throw new Error('Capture failed. Your input is retained.');
    await store.save(previous => ({ items: [{ noteId: created.id, kind: file ? file.type.startsWith('audio/') ? 'Voice memo' : /\.eml$/i.test(file.name) ? 'Email' : scanned ? 'Document' : 'File' : /^https?:\/\//.test(content.trim()) ? 'URL' : 'Text', capturedAt: now(), filed: false }, ...previous.items] }));
    setSelected(created.id); setTitle(''); setContent(''); setVoice(undefined); setTags('');
    if (file) { setPendingAttachment({ noteId: created.id, file }); await uploadFile(created.id, file); setPendingAttachment(undefined); }
    await data.refresh();
  };
  const visible = store.value.items.filter(item => showFiled || !item.filed);
  const open = store.value.items.filter(item => !item.filed).length;
  const recordVoice = () => void action.run(async () => {
    if (recording) { recorder.current?.stop(); setRecording(false); return; }
    stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    try {
      const device = new MediaRecorder(stream.current); recorder.current = device; const chunks: BlobPart[] = [];
      device.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      device.onstop = () => { setVoice(new File(chunks, `voice-${Date.now()}.${device.mimeType.includes('mp4') ? 'm4a' : 'webm'}`, { type: device.mimeType })); stream.current?.getTracks().forEach(track => track.stop()); setRecording(false); };
      device.start(); setRecording(true);
    } catch (error) { stream.current.getTracks().forEach(track => track.stop()); throw error; }
  });
  return <ToolPage title="Universal Inbox" icon={Inbox} wide description={`${open} ${open === 1 ? 'capture needs' : 'captures need'} review · text, links, files, emails and voice memos become notes`} notice={<>{store.notice}{action.alert}</>}>
    {pendingAttachment && <section className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" aria-label="Pending attachment"><p className="flex-1">{pendingAttachment.file.name} is retained in this view. Retry the upload before leaving.</p><Button size="sm" variant="outline" disabled={action.busy} onClick={() => void action.run(async () => { await uploadFile(pendingAttachment.noteId, pendingAttachment.file); setPendingAttachment(undefined); await data.refresh(); })}>Retry pending attachment</Button><Button size="sm" variant="ghost" disabled={action.busy} onClick={() => { if (window.confirm('Discard the pending attachment? Its draft note is retained.')) setPendingAttachment(undefined); }}>Discard pending attachment</Button></section>}
    <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="space-y-4">
        <form className="rounded-lg border border-border bg-card p-4" onSubmit={e => { e.preventDefault(); void action.run(() => capture(voice)); }} onPaste={e => { const file = e.clipboardData.files[0]; if (file && store.ready && !action.busy) { e.preventDefault(); void action.run(() => capture(file)); } }}>
          <fieldset disabled={!store.ready || action.busy} className="space-y-3">
            <div className="grid gap-1.5"><Label htmlFor="inbox-title">Title</Label><Input id="inbox-title" value={title} onChange={e => setTitle(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="inbox-content">Text, URL or email</Label><Textarea id="inbox-content" rows={4} value={content} onChange={e => setContent(e.target.value)} placeholder="Paste anything, or drop an image here" /></div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm">Capture{voice ? ` ${voice.name}` : ''}</Button>
              <label className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'cursor-pointer')}><FileUp />Capture file<input type="file" className="sr-only" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void action.run(() => capture(file)); }} /></label>
              <Button type="button" size="sm" variant={recording ? 'destructive' : 'outline'} disabled={!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined'} onClick={recordVoice}>{recording ? <><Square />Stop recording</> : <><Mic />Record voice memo</>}</Button>
            </div>
            {voice && <p role="status" className="text-xs text-success">Voice memo ready. Choose Capture to upload it.</p>}
            <p className="text-xs text-muted-foreground">Files go to your attachment storage; text is extracted from PDFs and images. URLs are saved without fetching them. Email capture accepts .eml files.</p>
          </fieldset>
        </form>
        <section aria-label="Captures" className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{showFiled ? 'All captures' : 'Needs review'}</h2>
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" className="size-3.5 accent-primary" checked={showFiled} onChange={e => setShowFiled(e.target.checked)} />Show filed captures</label>
          </div>
          {visible.length === 0 ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Inbox zero.</p> : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">{visible.map(item => {
              const label = `${data.notes.find(n => n.id === item.noteId)?.title ?? `Unavailable note #${item.noteId}`} · ${item.kind} · ${item.filed ? 'Filed' : 'Needs review'}`;
              return <li key={item.noteId}><button aria-label={label} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm', selected === item.noteId ? 'bg-muted' : 'hover:bg-muted/40', item.filed && 'text-muted-foreground')} disabled={action.busy} onClick={() => choose(item.noteId)}>
                <span className="min-w-0 flex-1 truncate">{data.notes.find(n => n.id === item.noteId)?.title ?? `Unavailable note #${item.noteId}`}</span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xxs text-muted-foreground">{item.kind}</span>
                <span className="w-16 shrink-0 text-right text-xxs text-muted-foreground">{new Date(item.capturedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </button></li>;
            })}</ul>
          )}
        </section>
      </div>
      {note ? <section className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4">
        <div className="flex items-start gap-3"><h2 className="min-w-0 flex-1 text-base font-semibold">Review {note.title}</h2><Button size="sm" variant="outline" onClick={() => onOpenNote(note.id)}>Open note and attachments</Button></div>
        <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 font-sans text-sm">{bodyOf(note) || 'No text.'}</pre>
        <fieldset disabled={action.busy || !store.ready} className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label htmlFor="inbox-tags">Suggested tags — edit before filing</Label><Input id="inbox-tags" value={tags} onChange={e => setTags(e.target.value)} /></div>
          <div className="grid gap-1.5"><Label htmlFor="inbox-destination">Destination tag</Label><Input id="inbox-destination" placeholder="projects/example" value={destination} onChange={e => setDestination(e.target.value)} /></div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button size="sm" disabled={!!pendingAttachment} onClick={() => void action.run(async () => { for (const tag of new Set([...tags.split(','), destination].map(t => t.trim()).filter(Boolean))) { if (await data.addTag(note.id, tag) === false) throw new Error('Could not apply tags. Capture remains in the inbox.'); } await store.save(previous => ({ items: previous.items.map(item => item.noteId === note.id ? { ...item, filed: true } : item) })); setSelected(undefined); })}>File capture</Button>
            <label className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'cursor-pointer')}><Paperclip />Add or retry attachment<input type="file" className="sr-only" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void action.run(() => uploadFile(note.id, file)); }} /></label>
          </div>
        </fieldset>
        <NotePropertyPanel noteId={note.id} content={bodyOf(note)} notes={data.notes} onSaved={() => void data.refresh()} />
      </section> : <ToolEmpty icon={Inbox} title="Pick a capture to review">Add tags and a destination, then file it. Filed captures leave this list.</ToolEmpty>}
    </div>
  </ToolPage>;
}
