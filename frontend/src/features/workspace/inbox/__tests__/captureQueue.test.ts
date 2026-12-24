// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexedDbDeviceDocuments, type DeviceDocuments } from '../../../../services/deviceDocuments';
import { CaptureQueue, CaptureRefused, type CaptureSteps } from '../captureQueue';

vi.mock('../../../auth/authService', () => ({ authService: {} }));

/** A server that keeps one note and one file per key, as com.modulo.security.ClientKey promises, and can lose its answer. */
class Server {
  online = false;
  notes: { id: number; key: string }[] = [];
  files: { key: string; noteId: number; bytes: Uint8Array }[] = [];
  inbox: string[] = [];
  lose = new Set<string>();
  private answer<T>(step: string, value: T): T {
    if (this.lose.delete(step)) throw new TypeError('Failed to fetch');
    return value;
  }
  private reach() { if (!this.online) throw new TypeError('Failed to fetch'); }
  steps: CaptureSteps = {
    createNote: async ({ id }) => {
      this.reach();
      let note = this.notes.find((one) => one.key === id);
      if (!note) this.notes.push(note = { id: this.notes.length + 1, key: id });
      return this.answer('note', note.id);
    },
    upload: async ({ id, noteId }, file) => {
      this.reach();
      if (file.type === 'image/bad') throw new CaptureRefused('File type not allowed: image/bad');
      if (!this.files.some((one) => one.key === id)) this.files.push({ key: id, noteId, bytes: new Uint8Array(await file.arrayBuffer()) });
      this.answer('file', undefined);
    },
    deliver: async ({ id }) => { if (!this.inbox.includes(id)) this.inbox.push(id); this.answer('inbox', undefined); },
  };
}

const lock = <T,>(_: string, work: () => Promise<T>) => work();
let documents: DeviceDocuments;
let server: Server;
const open = (valid?: () => boolean) => new CaptureQueue('alice', documents, lock, valid);
const photo = (bytes = 5, type = 'image/jpeg') => new File([Uint8Array.from({ length: bytes }, (_, n) => n % 251)], 'receipt.jpg', { type });
const item = (id: string) => ({ id, title: `Receipt ${id}`, text: '', kind: 'Receipt' as const, capturedAt: '2026-12-24T10:00:00Z' });

beforeEach(async () => {
  await new Promise((done) => { indexedDB.deleteDatabase('modulo-device-documents').onsuccess = done; });
  documents = new IndexedDbDeviceDocuments();
  server = new Server();
});

describe('captures without a connection', () => {
  it('arrive once each after the app was closed and opened again', async () => {
    const before = open();
    await before.add(item('one'), photo());
    await before.add(item('two'), photo(2_000_000));
    expect(await before.send(server.steps)).toBe(0);

    const after = open();
    expect((await after.load()).map((one) => one.id)).toEqual(['one', 'two']);
    server.online = true;
    expect(await after.send(server.steps)).toBe(2);
    expect(await after.send(server.steps)).toBe(0);
    expect(server.inbox).toEqual(['one', 'two']);
    expect(server.files.map((one) => [one.key, one.noteId, one.bytes.length])).toEqual([['one', 1, 5], ['two', 2, 2_000_000]]);
    // Not toEqual, which compares two million numbers one by one.
    expect(Buffer.compare(server.files[1].bytes, new Uint8Array(await photo(2_000_000).arrayBuffer()))).toBe(0);
    expect(await documents.get('capture-file:two:0')).toBeUndefined();
  });

  it.each(['note', 'file', 'inbox'])('make nothing twice when the answer to the step "%s" is lost', async (step) => {
    server.online = true;
    server.lose.add(step);
    await open().add(item('one'), photo());
    expect(await open().send(server.steps)).toBe(0);
    expect(await open().send(server.steps)).toBe(1);
    expect([server.notes.length, server.files.length, server.inbox.length]).toEqual([1, 1, 1]);
  });

  it('keep a file the server refuses, let the others pass, and send it again only when asked', async () => {
    server.online = true;
    const queue = open();
    await queue.add(item('bad'), photo(5, 'image/bad'));
    await queue.add(item('good'), photo());
    expect(await queue.send(server.steps)).toBe(1);
    expect(queue.waiting).toMatchObject([{ id: 'bad', refused: 'File type not allowed: image/bad' }]);
    expect(await queue.send(server.steps)).toBe(0);
    expect((await queue.file(queue.waiting[0])).size).toBe(5);
    await queue.retry('bad');
    await queue.send(server.steps);
    expect(server.notes).toHaveLength(2);
    await queue.discard('bad');
    expect(await queue.load()).toEqual([]);
  });

  it('are not sent under another account', async () => {
    server.online = true;
    let same = true;
    const queue = open(() => same);
    await queue.add(item('one'), photo());
    server.steps.createNote = async () => { same = false; return 7; };
    expect(await queue.send(server.steps)).toBe(0);
    expect(server.files).toEqual([]);
    expect(await open().load()).toMatchObject([{ id: 'one' }]);
  });

  it('fail when the device cannot keep them, and leave nothing behind', async () => {
    const full: DeviceDocuments = { get: (key) => documents.get(key), remove: (key) => documents.remove(key), removeIfEqual: (key, value) => documents.removeIfEqual(key, value),
      set: (key, value) => (key.endsWith(':1') ? Promise.reject(new Error('QuotaExceededError')) : documents.set(key, value)) };
    const queue = new CaptureQueue('alice', full, lock);
    await expect(queue.add(item('one'), photo(2_000_000))).rejects.toThrow('Quota');
    expect(await documents.get('capture-file:one:0')).toBeUndefined();
    expect(await queue.load()).toEqual([]);
  });
});
