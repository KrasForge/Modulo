/** Folders of this computer. A browser opens its picker only for Modulo's page and gives the handles to nobody else. */
interface FileHandle { kind: 'file'; name: string; getFile: () => Promise<File>; createWritable: () => Promise<{ write: (data: string | Blob) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }> }
interface Directory { kind: 'directory'; name: string; values: () => AsyncIterable<FileHandle | Directory>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileHandle>; getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<Directory> }
/** The same through a channel, which knows no iterators. */
export type SentDirectory = Omit<Directory, 'values' | 'getDirectoryHandle'> & { list: () => Promise<(FileHandle | SentDirectory)[]>; getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<SentDirectory> };
type Picker = (options?: { mode?: string }) => Promise<Directory>;

const picker = (win: Window) => (win as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
export const hasFolders = (win: Window): boolean => typeof picker(win) === 'function';

const sentFile = (file: FileHandle): FileHandle => ({ kind: 'file', name: file.name, getFile: () => file.getFile(), createWritable: async () => {
  const writer = await file.createWritable();
  return { write: (data) => writer.write(data), close: () => writer.close(), abort: () => writer.abort() };
} });
const sent = (directory: Directory): SentDirectory => ({
  kind: 'directory', name: directory.name,
  list: async () => { const all = []; for await (const one of directory.values()) all.push(one.kind === 'file' ? sentFile(one) : sent(one)); return all; },
  getFileHandle: async (name, options) => sentFile(await directory.getFileHandle(name, options)),
  getDirectoryHandle: async (name, options) => sent(await directory.getDirectoryHandle(name, options)),
});
export const pickFolder = async (win: Window, mode: 'read' | 'readwrite'): Promise<SentDirectory> => sent(await picker(win)!.call(win, { mode }));

/** Errors lose their class on the way; callers ask for the name of a DOMException. */
async function asDom<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (error) { throw error instanceof Error ? new DOMException(error.message, error.name) : error; }
}
export function receivedFolder(from: SentDirectory): Directory {
  const one = (entry: FileHandle | SentDirectory) => (entry.kind === 'file' ? entry : receivedFolder(entry));
  return { kind: 'directory', name: from.name,
    async *values() { for (const entry of await asDom(from.list())) yield one(entry); },
    getFileHandle: (name, options) => asDom(from.getFileHandle(name, options)),
    getDirectoryHandle: async (name, options) => receivedFolder(await asDom(from.getDirectoryHandle(name, options))) };
}
