// The form that captures a thought, link, receipt, part or voice clip. On a phone it also opens from every screen.
import { useEffect, useRef, useState } from 'react';
import { Camera, Mic, Plus, Square } from 'lucide-react';
import { Button, Input, Textarea, buttonVariants, cn } from '@/ui';
import { Field, FilterChips } from '../viewkit';
import { INBOX_KINDS, type InboxKind } from '../para';
import { readBarcode, scansBarcodes } from './barcode';
import { captureQueue } from './captureQueue';
import { KIND_LABELS as LABELS } from './kinds';
import { useCaptures } from './useCaptures';

const HINTS: Partial<Record<InboxKind, string>> = {
  Link: 'https://…', Receipt: 'What was it for? A photo is enough.', Part: 'Scan or type the code on the bag',
};
const LARGEST = 10 * 1024 * 1024;

export function CaptureForm({ onCaptured, className }: { onCaptured?: (title: string) => void; className?: string }) {
  const inbox = useCaptures();
  const [kind, setKind] = useState<InboxKind>('Thought');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      const name = title.split('\n')[0].slice(0, 200) || `${LABELS[kind]} ${new Date().toLocaleString()}`;
      const item = { id: crypto.randomUUID(), title: name, kind, capturedAt: new Date().toISOString() };
      if (file) {
        // It is safe on this device from here on, with or without a connection.
        await captureQueue().add({ ...item, text: title }, file);
      } else {
        const rest = title.slice(name.length).trim();
        const detail = kind === 'Link' ? title : rest || (name.length < title.length ? title : undefined);
        if (!inbox.add({ ...item, detail })) throw new Error('The inbox is not available yet. Your text is still here.');
      }
      setText('');
      setFile(undefined);
      onCaptured?.(name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'It could not be captured.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={cn('flex flex-col gap-3', className)} onSubmit={(event) => { event.preventDefault(); void capture(); }}>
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
