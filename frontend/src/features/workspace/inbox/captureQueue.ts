/**
 * Photos and voice clips that wait on this device until the server has them.
 *
 * A capture is saved here first, in parts small enough for one row of the Android cache. Sending makes a note, adds the
 * file and puts the capture in the inbox. Each step carries the id of the capture, so that a step whose answer was lost
 * can be repeated without a second note or file. Text needs none of this: it goes straight into the synchronised record.
 */
import { authService } from '../../auth/authService';
import { deviceDocuments, type DeviceDocuments } from '../../../services/deviceDocuments';
import type { InboxKind } from '../para';
import { base64, fromBase64 } from '../workspaceTools/attachments';

export const CAPTURES_EVENT = 'modulo:captures-waiting';
const PART_CHARS = 1_000_000;

export interface WaitingCapture {
  id: string;
  title: string;
  text: string;
  kind: InboxKind;
  capturedAt: string;
  file: { name: string; type: string; size: number; parts: number };
  /** What is done already. */
  noteId?: number;
  uploaded?: true;
  /** Why the server will not take it. It is not sent again before somebody asks for it. */
  refused?: string;
}

export interface CaptureSteps {
  createNote(capture: WaitingCapture, file: File): Promise<number>;
  upload(capture: WaitingCapture & { noteId: number }, file: File): Promise<void>;
  /** Puts it in the inbox, unless it is there. */
  deliver(capture: WaitingCapture & { noteId: number }): Promise<void>;
}

/** Repeating the step would not help. Every other failure is tried again. */
export class CaptureRefused extends Error {}

type Lock = <T>(name: string, work: () => Promise<T>) => Promise<T>;

export class CaptureQueue {
  private shown: WaitingCapture[] = [];
  private sending?: Promise<number>;

  constructor(readonly owner: string, private readonly documents: DeviceDocuments, private readonly lock: Lock,
    /** False once another account is signed in. */
    private readonly valid: () => boolean = () => true, private readonly changed: () => void = () => {}) {}

  private get index() { return `captures:${this.owner}`; }
  private part(id: string, n: number) { return `capture-file:${id}:${n}`; }

  /** As of the last read or change. */
  get waiting(): WaitingCapture[] { return this.shown; }

  async load(): Promise<WaitingCapture[]> {
    const found = await this.documents.get<WaitingCapture[]>(this.index) ?? [];
    this.shown = found;
    this.changed();
    return found;
  }

  private change(work: (list: WaitingCapture[]) => WaitingCapture[]): Promise<void> {
    return this.lock(this.index, async () => {
      const next = work(await this.documents.get<WaitingCapture[]>(this.index) ?? []);
      await this.documents.set(this.index, next);
      this.shown = next;
      this.changed();
    });
  }

  /** Resolves when the capture is safe on this device. */
  async add(capture: Omit<WaitingCapture, 'file' | 'noteId' | 'uploaded' | 'refused'>, file: File): Promise<void> {
    const text = await base64(file);
    const parts = Math.max(1, Math.ceil(text.length / PART_CHARS));
    try {
      for (let n = 0; n < parts; n++) await this.documents.set(this.part(capture.id, n), text.slice(n * PART_CHARS, (n + 1) * PART_CHARS));
      await this.change((list) => [...list, { ...capture, file: { name: file.name, type: file.type, size: file.size, parts } }]);
    } catch (reason) {
      await this.dropFile(capture.id, parts).catch(() => undefined);
      throw reason;
    }
  }

  private async dropFile(id: string, parts: number) {
    for (let n = 0; n < parts; n++) await this.documents.remove(this.part(id, n));
  }

  async file({ id, file }: WaitingCapture): Promise<File> {
    let text = '';
    for (let n = 0; n < file.parts; n++) {
      const part = await this.documents.get<string>(this.part(id, n));
      if (part === undefined) throw new CaptureRefused('The file is no longer on this device.');
      text += part;
    }
    return new File([fromBase64(text, file.type)], file.name, { type: file.type });
  }

  async discard(id: string): Promise<void> {
    const gone = this.shown.find((one) => one.id === id);
    await this.change((list) => list.filter((one) => one.id !== id));
    if (gone) await this.dropFile(id, gone.file.parts);
  }

  retry(id: string): Promise<void> {
    return this.change((list) => list.map((one) => (one.id === id ? { ...one, refused: undefined } : one)));
  }

  /** Sends what waits, oldest first, and answers how many arrived. Stops at the first failure that can pass. */
  send(steps: CaptureSteps): Promise<number> {
    this.sending ??= this.lock(`${this.index}:send`, () => this.run(steps)).finally(() => { this.sending = undefined; });
    return this.sending;
  }

  private async run(steps: CaptureSteps): Promise<number> {
    const tried = new Set<string>();
    let arrived = 0;
    for (;;) {
      const next = (await this.load()).find((one) => !one.refused && !tried.has(one.id));
      if (!next || !this.valid()) return arrived;
      tried.add(next.id);
      const note = (patch: Partial<WaitingCapture>) => this.change((list) => list.map((one) => (one.id === next.id ? { ...one, ...patch } : one)));
      const check = () => { if (!this.valid()) throw new Error('Account changed.'); };
      try {
        const file = next.uploaded ? undefined : await this.file(next);
        const noteId = next.noteId ?? await steps.createNote(next, file!);
        check();
        if (next.noteId === undefined) await note({ noteId });
        if (file) { await steps.upload({ ...next, noteId }, file); check(); await note({ uploaded: true }); }
        await steps.deliver({ ...next, noteId });
        await this.discard(next.id);
        arrived++;
      } catch (reason) {
        if (!(reason instanceof CaptureRefused)) return arrived;
        await note({ refused: reason.message });
      }
    }
  }
}

const inProcess = new Map<string, Promise<unknown>>();
/** Over all tabs where the browser can; the Android app is a single page. */
const lock: Lock = (name, work) => {
  if (navigator.locks) return navigator.locks.request(name, work).then((value) => value);
  const result = (inProcess.get(name) ?? Promise.resolve()).then(work, work);
  inProcess.set(name, result.catch(() => undefined));
  return result;
};

const ownerNow = () => {
  const session = authService.stateSession?.();
  return JSON.stringify(session ? [window.location.origin, session.issuer, session.subject] : [window.location.origin]);
};
let current: CaptureQueue | undefined;
/** The queue of the account that is signed in. */
export function captureQueue(): CaptureQueue {
  const owner = ownerNow();
  if (current?.owner !== owner) {
    current = new CaptureQueue(owner, deviceDocuments(), lock, () => ownerNow() === owner, () => window.dispatchEvent(new Event(CAPTURES_EVENT)));
  }
  return current;
}
/** For tests: as if the app was closed. */
export function closeCaptureQueue(): void { current = undefined; }
