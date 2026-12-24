// Personal Triage: everything captured and not yet dealt with, whichever page captured it, each with its next step.
import { useEffect, useRef, useState } from 'react';
import { Box, Camera, FolderKanban, Inbox, ListTodo, Map as MapIcon, Mic, NotebookText, PackagePlus, Plus, ReceiptText, Square, Trash2, type LucideIcon } from 'lucide-react';
import { Badge, Button, Input, Textarea, ToastAction, buttonVariants, cn, useToast } from '@/ui';
import { EmptyPanel, Field, FilterChips, LinkOut, ListRow, ListRows, Panel, ViewShell } from '../viewkit';
import { extractDocument } from '../documentExtraction';
import { uploadFile } from '../workspaceTools/attachments';
import { bodyOf } from '../workspaceTools/shared';
import { INBOX_KINDS, newParaId, type InboxKind } from '../para';
import { noteOf, type ParaDestination } from '../../../packs/para/paraRouting';
import type { WorkspaceData } from '../useCoreWorkspace';
import { useCaptures, type Capture } from './useCaptures';
import { FileReceipt } from './FileReceipt';
import { StockPart } from './StockPart';
import { scansBarcodes, readBarcode } from './barcode';

const LABELS: Record<InboxKind, string> = { Thought: 'Note', Task: 'Task', Idea: 'Idea', Link: 'Link', Voice: 'Voice', Receipt: 'Receipt', Part: 'Part' };
const HINTS: Partial<Record<InboxKind, string>> = {
  Link: 'https://…', Receipt: 'What was it for? A photo is enough.', Part: 'Scan or type the code on the bag',
};
const DESTINATIONS: { value: ParaDestination; label: string; icon: LucideIcon }[] = [
  { value: 'task', label: 'Task', icon: ListTodo }, { value: 'resource', label: 'Resource', icon: Box },
  { value: 'project', label: 'Project', icon: FolderKanban }, { value: 'area', label: 'Area', icon: MapIcon },
];
/** Where a kind usually goes; a receipt goes to a payment and a part to the stock instead. */
const USUAL: Partial<Record<InboxKind, ParaDestination>> = { Thought: 'task', Task: 'task', Voice: 'task', Idea: 'resource', Link: 'resource' };
const LARGEST = 10 * 1024 * 1024;

export function TriageView({ data, openNote }: { data: Pick<WorkspaceData, 'notes' | 'createNote' | 'refresh'>; openNote: (id: number) => void }) {
  const inbox = useCaptures();
  const { toast } = useToast();
  const [kind, setKind] = useState<InboxKind>('Thought');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<'all' | InboxKind>('all');
  const recording = useRecording((clip) => { setKind('Voice'); setFile(clip); }, setError);

  const choose = async (picked: File) => {
    setError('');
    if (picked.size > LARGEST) return setError('Choose a file smaller than 10 MB.');
    if (kind === 'Part') {
      const code = await readBarcode(picked);
      if (code) setText(code);
      else setError('No code found in the picture. Type what is printed on the bag.');
      return;
    }
    setFile(picked);
  };

  const capture = async () => {
    const title = text.trim();
    if (busy || (!title && !file)) return;
    setBusy(true);
    setError('');
    try {
      let sourceId: string | undefined;
      const name = title.split('\n')[0].slice(0, 200) || `${LABELS[kind]} ${new Date().toLocaleString()}`;
      if (file) {
        // The recording or photo lives in a note; the text of a photo makes it searchable and finds the payment.
        const read = file.type.startsWith('image/') || file.type === 'application/pdf' ? await extractDocument(file, file.name).then((found) => found.text.trim()).catch(() => '') : '';
        const note = await data.createNote(name, [title, read].filter(Boolean).join('\n\n'));
        if (!note) throw new Error('The note for the file could not be saved. Nothing is lost; try again.');
        sourceId = `note:${note.id}`;
        // The capture exists from here on, so a failed upload leaves a note to attach the file to, not nothing.
        if (!inbox.add({ id: newParaId('capture'), title: name, kind, capturedAt: new Date().toISOString(), sourceId })) throw new Error('The inbox is not available yet. The note is saved.');
        await uploadFile(note.id, file);
        await data.refresh();
      } else {
        const rest = title.slice(name.length).trim();
        const detail = kind === 'Link' ? title : rest || (name.length < title.length ? title : undefined);
        if (!inbox.add({ id: newParaId('capture'), title: name, kind, detail, capturedAt: new Date().toISOString() })) throw new Error('The inbox is not available yet. Your text is still here.');
      }
      setText('');
      setFile(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'It could not be captured.');
    } finally {
      setBusy(false);
    }
  };

  /** `elsewhere` takes back what the step did outside the inbox, such as the stock of a part. */
  const filed = (title: string, what: string, undo: (() => void) | null, elsewhere?: () => void) => {
    if (!undo) { elsewhere?.(); return setError('The inbox is not available yet. Nothing was changed.'); }
    toast({ title: what, description: title, action: <ToastAction altText={`Undo: ${title}`} onClick={() => { undo(); elsewhere?.(); }}>Undo</ToastAction> });
  };

  const rows = inbox.captures.filter((item) => shown === 'all' || item.kind === shown).map((item) => ({ ...item, title: titleOf(item, data) }));
  const kinds = INBOX_KINDS.filter((one) => inbox.captures.some((item) => item.kind === one));
  return (
    <ViewShell title="Personal Triage" icon={Inbox} subtitle="Capture now, decide what it becomes later.">
      <form className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4" onSubmit={(event) => { event.preventDefault(); void capture(); }}>
        <FilterChips label="Kind of capture" value={kind} onChange={(next) => { setKind(next); setFile(undefined); setError(''); }} options={INBOX_KINDS.map((value) => ({ value, label: LABELS[value] }))} />
        <Field label={kind === 'Part' ? 'Part number or code' : 'What is it?'}>
          {kind === 'Part' || kind === 'Link'
            ? <Input value={text} onChange={(event) => setText(event.target.value)} placeholder={HINTS[kind]} inputMode={kind === 'Link' ? 'url' : undefined} />
            : <Textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder={HINTS[kind]} />}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy || !inbox.ready || (!text.trim() && !file)}><Plus aria-hidden="true" />{busy ? 'Saving…' : 'Capture'}</Button>
          {kind === 'Voice' && <Button type="button" variant={recording.active ? 'destructive' : 'outline'} disabled={!recording.possible} onClick={recording.toggle}>
            {recording.active ? <><Square aria-hidden="true" />Stop</> : <><Mic aria-hidden="true" />Record</>}
          </Button>}
          {(kind === 'Receipt' || (kind === 'Part' && scansBarcodes())) && <label className={cn(buttonVariants({ variant: 'outline' }), 'cursor-pointer')}>
            <Camera aria-hidden="true" />{kind === 'Part' ? 'Scan the code' : 'Take a photo'}
            <input type="file" className="sr-only" accept={kind === 'Part' ? 'image/*' : 'image/*,application/pdf'} capture="environment"
              onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) void choose(picked); }} />
          </label>}
          {file && <span role="status" className="text-sm text-muted-foreground">{file.name} is ready.</span>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
      <Panel title="Captures" icon={Inbox} description="A next step takes a capture out of the inbox. You can undo it." bodyClassName="p-0">
        {kinds.length > 1 && <div className="border-b border-border p-3"><FilterChips label="Show captures" value={shown} onChange={setShown} options={[
          { value: 'all' as const, label: 'All', count: inbox.captures.length },
          ...kinds.map((value) => ({ value, label: LABELS[value], count: inbox.captures.filter((item) => item.kind === value).length })),
        ]} /></div>}
        {rows.length === 0 ? <EmptyPanel icon={Inbox} title="Inbox zero" description="Nothing waits for a decision of yours." /> : (
          <ListRows>{rows.map((item) => <CaptureRow key={item.id} item={item} data={data} openNote={openNote}
            route={(destination) => filed(item.title, `Filed as ${destination}`, inbox.route(item, destination))}
            settle={(what, elsewhere) => filed(item.title, what, inbox.file(item), elsewhere)} />)}</ListRows>
        )}
      </Panel>
    </ViewShell>
  );
}

const noteOfCapture = (item: Capture, data: Pick<WorkspaceData, 'notes'>) => data.notes.find((note) => note.id === noteOf(item));
const titleOf = (item: Capture, data: Pick<WorkspaceData, 'notes'>) => item.title || noteOfCapture(item, data)?.title || `Note ${noteOf(item)}`;

function CaptureRow({ item, data, openNote, route, settle }: {
  item: Capture; data: Pick<WorkspaceData, 'notes'>; openNote: (id: number) => void; route: (destination: ParaDestination) => void; settle: (what: string, elsewhere?: () => void) => void;
}) {
  const [step, setStep] = useState(false);
  const note = noteOf(item);
  const body = noteOfCapture(item, data);
  const usual = USUAL[item.kind];
  const special = item.kind === 'Receipt' || item.kind === 'Part';
  return (
    <>
      <ListRow
        className="flex-wrap"
        title={item.title}
        detail={item.kind === 'Link' && /^https?:\/\//i.test(item.detail ?? '') ? <LinkOut url={item.detail!} /> : item.detail || `Captured ${item.capturedAt.slice(0, 10)}`}
        meta={<Badge variant="secondary">{LABELS[item.kind]}</Badge>}
        actions={<span className="flex flex-wrap items-center gap-1" role="group" aria-label={`Next step for “${item.title}”`}>
          {item.kind === 'Receipt' && note && <Button size="sm" aria-expanded={step} onClick={() => setStep(!step)}><ReceiptText aria-hidden="true" />Add to a payment</Button>}
          {item.kind === 'Part' && <Button size="sm" aria-expanded={step} onClick={() => setStep(!step)}><PackagePlus aria-hidden="true" />Put in stock</Button>}
          {DESTINATIONS.filter((one) => !special || one.value === 'task').sort((a, b) => Number(b.value === usual) - Number(a.value === usual)).map((one) => (
            <Button key={one.value} size="sm" variant={one.value === usual ? 'primary' : 'outline'} onClick={() => route(one.value)}><one.icon aria-hidden="true" />{one.label}</Button>
          ))}
          {note && <Button size="sm" variant="outline" onClick={() => openNote(note)}><NotebookText aria-hidden="true" />Open note</Button>}
          <Button size="sm" variant="ghost" onClick={() => settle(note ? 'Kept as a note only' : 'Discarded')} aria-label={note ? `Keep “${item.title}” as a note only` : `Discard “${item.title}”`}>
            {note ? 'Done' : <Trash2 aria-hidden="true" />}
          </Button>
        </span>}
      />
      {step && item.kind === 'Receipt' && note && <FileReceipt noteId={note} text={body ? bodyOf(body) : ''} onFiled={(where, undo) => settle(`Receipt added to ${where}`, undo)} />}
      {step && item.kind === 'Part' && <StockPart code={item.title} onStocked={settle} />}
    </>
  );
}

/** One voice clip at a time. The microphone is let go when the clip ends or the page is left. */
function useRecording(done: (clip: File) => void, failed: (reason: string) => void) {
  const recorder = useRef<MediaRecorder>();
  const [active, setActive] = useState(false);
  const release = () => recorder.current?.stream.getTracks().forEach((track) => track.stop());
  useEffect(() => () => {
    if (recorder.current?.state === 'recording') { recorder.current.onstop = null; recorder.current.stop(); }
    release();
  }, []);
  const toggle = () => {
    if (active) return recorder.current?.stop();
    void (async () => {
      try {
        const device = new MediaRecorder(await navigator.mediaDevices.getUserMedia({ audio: true }));
        const chunks: Blob[] = [];
        device.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        device.onstop = () => {
          release();
          setActive(false);
          done(new File(chunks, `voice-${Date.now()}.${device.mimeType.includes('mp4') ? 'm4a' : 'webm'}`, { type: device.mimeType }));
        };
        recorder.current = device;
        device.start();
        setActive(true);
      } catch {
        release();
        failed('The microphone is not available. Allow it for Modulo, or type the note.');
      }
    })();
  };
  return { active, toggle, possible: typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) };
}
