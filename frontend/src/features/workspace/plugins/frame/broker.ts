import { Channel, type Handlers } from './channel';
import { Grants, type PluginManifestV2 } from './manifest';
import { receiveSharedValue, sharedValue } from '../../../../services/sharedSession';
import { NOTICES } from './notices';
import type { FontFile } from './fonts';
import { hasFolders, pickFolder } from './folders';
import { migrateLegacyAttachment } from '../../attachmentBlobs';
import type { PluginStateClient, StateEntry, StateJson } from '../../../../services/pluginStateClient';
import type { DeviceDocuments } from '../../../../services/deviceDocuments';
import type { RemindersBridge } from '../../../../services/nativeReminders';
import type { ShareBridge } from '../../../../services/androidShare';
import { DOWNLOAD_EVENT, type DownloadOutcome } from '../../../../services/androidDownloads';
import type { DesktopServices } from '../../../../platform/desktop';
import type { Capability, PlatformKind } from '../../../../platform/capabilities';

/** A part of a plugin that is shown: a view, a note panel, a fenced block, or an action of the editor. */
export interface Surface { plugin: string; kind: 'view' | 'panel' | 'fence' | 'action'; id: string }

/** What a frame gets when it starts. */
export interface Boot {
  surface: Surface;
  theme: string;
  /** Custom properties of the page, such as the insets of a phone. */
  properties: Record<string, string>;
  platform: PlatformKind;
  sessionKey: string;
  images: boolean;
  installed: { id: string; enabled: boolean }[];
  /** Data of old versions in this browser that belongs to this plugin. */
  legacy: [string, string][];
  desktop: Record<string, string[]>;
  folders: boolean;
  notifications?: NotificationPermission;
  /** Values shared with other plugins until the page is closed, see services/sharedSession.ts. */
  shared: Record<string, unknown>;
}

export interface HttpRequest { id: number; url: string; method: string; headers: [string, string][]; body?: Blob | ArrayBuffer | string | [string, string | File][] }
export interface HttpAnswer { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer | null }
export interface KeyPress { key: string; code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; repeat: boolean }
export interface StateChange { entries: StateEntry[]; gone: string[]; sequence: number; status: string; error?: string; closed: boolean }

/** Modulo's side of what a plugin can ask for. */
export interface HostServices {
  boot: () => Omit<Boot, 'surface' | 'images' | 'legacy' | 'desktop' | 'shared' | 'folders' | 'notifications'>;
  open: (kind: 'plugin' | 'workspace' | 'backup', namespace: string) => Promise<PluginStateClient>;
  request: (path: string, init: RequestInit) => Promise<Response>;
  navigate: (path: string, replace: boolean) => void;
  /** Reads and changes notes, with the queue for times without a connection. */
  notes: { list: () => Promise<unknown>; get: (id: number) => Promise<unknown>; update: (id: number, body: never) => Promise<unknown> };
  reload: () => void;
  documents: () => DeviceDocuments;
  legacy: { of: (plugin: string, grants: Grants) => [string, string][]; remove: (plugin: string, grants: Grants, key: string) => void };
  desktop: () => DesktopServices | undefined;
  /** On Android: the dialog that saves a file, and the scheduler of reminders. */
  android: { files: () => Pick<ShareBridge, 'saveDocument'> | undefined; reminders: () => RemindersBridge | undefined };
  fonts: () => Promise<FontFile[]>;
}

export class NotGranted extends Error {
  name = 'NotGranted';
  constructor(plugin: string, readonly what: string) { super(`${plugin} may not use ${what}: its manifest does not list it.`); }
}

/** Services of the desktop shell and the capability each needs. The rest is not offered to plugins. */
const DESKTOP: Partial<Record<keyof DesktopServices, Capability>> = {
  credentials: 'credentials.secure', providers: 'remote.metadata', feeds: 'remote.fetch', archive: 'remote.fetch', webWatch: 'remote.fetch',
  documents: 'documents.ocr', pdf: 'pdf.tools', managedFiles: 'device.folders', caldav: 'remote.fetch', ntfy: 'remote.fetch',
  attachments: 'files.pick', reminders: 'reminders.scheduled', backup: 'backup.archive', sync: 'device.folders',
};
/** The answer is the address of one attachment, on this server or on the storage it uses. Whoever may ask for it may read that file. */
const HANDS_OUT = /^\/api\/attachments\/\d+\/download-url$/;
const MOST_EVENT_CHARS = 10_000, MOST_ANSWER_BYTES = 64 * 1024 * 1024;

interface Ticket { surface: Surface; parent: Window; frame?: Frame; onReady?: () => void }

export interface Frame { surface: Surface; window: Window; grants: Grants; channel: Channel; stops: Set<() => void>; close: () => void }

/** Hands each frame a port of its own and answers only what the manifest of its plugin grants. */
export class PluginBroker {
  private readonly tickets = new Map<string, Ticket>();
  private readonly frames = new Set<Frame>();
  /** The frame whose notice is being passed on. */
  private speaking?: Frame;
  private readonly listeners = new Set<() => void>();
  /** Refusals, for the tests and for whoever writes a manifest. */
  readonly refused = new Map<string, Set<string>>();

  constructor(private services: HostServices, private readonly manifest: (plugin: string) => PluginManifestV2 | undefined,
    private readonly mayRun: (plugin: string) => boolean, private readonly win: Window = window) {
    win.addEventListener('message', this.hello);
    for (const name of NOTICES) win.addEventListener(name, this.relay);
  }

  /** Passes a shared value of Modulo's own page to the frames that may have it. */
  share(key: string, value: unknown): void {
    for (const frame of this.frames) if (frame.grants.shares(key)) void frame.channel.call('shared', key, value).catch(() => undefined);
  }

  /** The number of running frames, of one plugin or of all. */
  count(plugin?: string): number { return [...this.frames].filter((one) => !plugin || one.surface.plugin === plugin).length; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  /** Allows one frame below `parent` to start as this surface. The ticket goes into the address of the frame. */
  admit(surface: Surface, parent: Window = this.win, onReady?: () => void): string {
    if (!this.mayRun(surface.plugin) || !this.manifest(surface.plugin)) throw new Error(`${surface.plugin} is not installed.`);
    const ticket = crypto.randomUUID();
    this.tickets.set(ticket, { surface, parent, onReady });
    return ticket;
  }
  withdraw(ticket: string): void {
    this.tickets.get(ticket)?.frame?.close();
    this.tickets.delete(ticket);
  }
  frameOf(ticket: string): Frame | undefined { return this.tickets.get(ticket)?.frame; }

  /** Ends everything of a plugin at once: ports, subscriptions and tickets. The elements of its frames go with their views. */
  stop(plugin: string): void {
    for (const [ticket, one] of this.tickets) if (one.surface.plugin === plugin) this.withdraw(ticket);
  }
  close(): void {
    this.win.removeEventListener('message', this.hello);
    for (const name of NOTICES) this.win.removeEventListener(name, this.relay);
    for (const ticket of [...this.tickets.keys()]) this.withdraw(ticket);
    this.listeners.clear();
  }

  private readonly hello = (event: MessageEvent) => {
    const data = event.data as { type?: string; ticket?: string } | null;
    if (data?.type !== 'modulo-plugin-hello' || typeof data.ticket !== 'string') return;
    const ticket = this.tickets.get(data.ticket);
    const source = event.source as Window | null;
    // A frame cannot take the ticket of another one: it must stand directly below the one that asked for it.
    if (!ticket || ticket.frame || !source || source.parent !== ticket.parent || [...this.frames].some((one) => one.window === source)) return;
    if (!this.mayRun(ticket.surface.plugin)) return;
    const { port1, port2 } = new MessageChannel();
    ticket.frame = this.serve(ticket.surface, source, port1);
    // The frame has no origin that could be named here; the port goes to the window that sent the ticket.
    source.postMessage({ type: 'modulo-plugin-port' }, '*', [port2]);
    ticket.onReady?.();
    this.changed();
  };

  private changed() { for (const listener of this.listeners) listener(); }

  private serve(surface: Surface, source: Window, port: MessagePort): Frame {
    const manifest = this.manifest(surface.plugin)!;
    const grants = new Grants(manifest);
    const stops = new Set<() => void>();
    const running = new Map<number, AbortController>();
    const nested = new Set<string>();
    const handedOut = new Set<string>();
    const refuse = (what: string): never => {
      const known = this.refused.get(surface.plugin) ?? new Set<string>();
      this.refused.set(surface.plugin, known.add(what));
      console.warn(`[plugins] ${surface.plugin} was refused ${what}`);
      throw new NotGranted(surface.plugin, what);
    };
    const documentKey = (key: string) => {
      // Drafts of notes keep the key they had before plugins ran in frames.
      if (typeof key !== 'string' || !(key.startsWith(`plugin.${surface.plugin}.`) || (grants.writesNotes && key.startsWith('modulo-note-draft-')))) refuse(`the document ${key}`);
      return key;
    };

    const handlers: Handlers = {
      boot: (): Boot => {
        const desktop = this.services.desktop();
        const offered = Object.entries(DESKTOP).filter(([name, capability]) => desktop?.[name as keyof DesktopServices] && grants.device(capability));
        return { ...this.services.boot(), surface, images: grants.showsImages,
          folders: grants.device('device.folders') && hasFolders(this.win), notifications: grants.device('notifications.local') && 'Notification' in this.win ? Notification.permission : undefined,
          legacy: this.services.legacy.of(surface.plugin, grants),
          shared: Object.fromEntries(manifest.capabilities.db_scope.filter((scope) => scope.startsWith('session:')).map((scope) => [scope.slice(8), sharedValue(scope.slice(8))])),
          desktop: Object.fromEntries(offered.map(([name]) => [name, Object.keys(desktop![name as keyof DesktopServices] as object)])) };
      },
      http: async (request: HttpRequest, sendChunk?: (chunk: Uint8Array | null) => Promise<unknown>): Promise<HttpAnswer> => {
        const onChunk = sendChunk && ((chunk: Uint8Array | null) => { sendChunk(chunk).catch(() => undefined); });
        const url = new URL(request.url, this.win.location.origin);
        const own = url.origin === this.win.location.origin;
        const mayRead = request.method.toUpperCase() === 'GET' && handedOut.has(url.href);
        if (!mayRead && (own ? !grants.api(url.pathname, request.method.toUpperCase()) : !(url.protocol === 'https:' && !url.port && !url.username && grants.host(url.hostname)))) refuse(own ? `api:${url.pathname}` : `the host ${url.host}`);
        const abort = new AbortController();
        running.set(request.id, abort);
        const headers = new Headers(request.headers);
        if (own) headers.delete('Authorization'); // the host signs its requests itself
        let body: BodyInit | undefined;
        if (Array.isArray(request.body)) {
          const form = new FormData();
          for (const [name, value] of request.body) form.append(name, value);
          body = form;
          headers.delete('Content-Type');
        } else body = request.body;
        const init: RequestInit = { method: request.method, headers, body, signal: abort.signal };
        try {
          const answer = own ? await this.services.request(url.pathname + url.search, init)
            : await fetch(url.href, { ...init, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
          const head = { status: answer.status, statusText: answer.statusText, headers: [...answer.headers] as [string, string][] };
          if (onChunk && answer.body && answer.headers.get('Content-Type')?.startsWith('text/event-stream')) {
            const reader = answer.body.getReader();
            void (async () => {
              try { for (;;) { const { done, value } = await reader.read(); if (done) break; onChunk(value); } } catch { /* ended by the server or by an abort */ }
              running.delete(request.id);
              onChunk(null);
            })();
            return { ...head, body: null };
          }
          const buffer = await answer.arrayBuffer();
          if (buffer.byteLength > MOST_ANSWER_BYTES) throw new Error('The answer is too large.');
          if (own && answer.ok && HANDS_OUT.test(url.pathname)) {
            const text = new TextDecoder().decode(buffer).trim();
            const file = new URL(text.startsWith('"') ? JSON.parse(text) as string : text, this.win.location.origin);
            if (!file.username && (file.origin === this.win.location.origin ? file.pathname.startsWith('/api/files/') : file.protocol === 'https:')) handedOut.add(file.href);
          }
          return { ...head, body: buffer };
        } finally { if (!onChunk) running.delete(request.id); }
      },
      fonts: () => this.services.fonts(),
      abort: (id: number) => { running.get(id)?.abort(); running.delete(id); },
      open: async (kind: 'plugin' | 'workspace' | 'backup', namespace: string, tellFrame: (change: StateChange) => Promise<unknown>) => {
        // The frame may end while a change is on its way to it.
        const onChange = (change: StateChange) => { tellFrame(change).catch(() => undefined); };
        if (kind === 'backup' ? !grants.state('workspace', '*') : !grants.state(kind, namespace)) refuse(`${kind === 'plugin' ? 'state' : 'workspace'}:${namespace}`);
        const client = await this.services.open(kind, namespace);
        const sent = new Map<string, string>();
        const tell = () => {
          if (client.status === 'closed') { onChange({ entries: [], gone: [], sequence: 0, status: 'closed', closed: true }); return; }
          const snapshot = client.recoverySnapshot();
          const entries = snapshot.entries.filter((entry) => {
            const text = JSON.stringify(entry);
            if (sent.get(entry.key) === text) return false;
            sent.set(entry.key, text);
            return true;
          });
          const there = new Set(snapshot.entries.map((entry) => entry.key));
          const gone = [...sent.keys()].filter((key) => !there.has(key));
          for (const key of gone) sent.delete(key);
          onChange({ entries, gone, sequence: snapshot.sequence, status: client.status, error: client.error, closed: false });
        };
        const stop = client.watch(tell);
        stops.add(stop);
        tell();
        return {
          partition: client.partition,
          set: (key: string, value: StateJson, schemaId: string, version: number, expected?: { value: StateJson | undefined }) => client.set(key, value, schemaId, version, expected),
          create: (key: string, value: StateJson, schemaId: string, version: number) => client.create(key, value, schemaId, version),
          delete: (key: string, expected?: { value: StateJson | undefined }) => client.delete(key, expected),
          refresh: (key: string) => client.refresh(key),
          refreshAll: () => client.refreshAll(),
          resolve: (key: string, choice: 'remote' | 'local') => client.resolve(key, choice),
          synchronize: () => client.synchronize(),
        };
      },
      navigate: (path: string, replace: boolean) => {
        const url = new URL(path, this.win.location.origin);
        if (url.origin !== this.win.location.origin || !url.pathname.startsWith('/app')) refuse(`the address ${path}`);
        this.services.navigate(url.pathname + url.search + url.hash, replace);
      },
      notes: (method: keyof HostServices['notes'], ...args: unknown[]) => {
        if (!(method === 'update' ? grants.writesNotes : grants.readsNotes) || !['list', 'get', 'update'].includes(method)) refuse(`notes.${method === 'update' ? 'write' : 'read'}`);
        return method === 'list' ? this.services.notes.list() : method === 'get' ? this.services.notes.get(Number(args[0])) : this.services.notes.update(Number(args[0]), args[1] as never);
      },
      reload: () => {
        if (!this.win.navigator.userActivation?.isActive) refuse('loading Modulo again');
        this.services.reload();
      },
      openLink: (address: string) => {
        const url = new URL(address, this.win.location.origin);
        // Only after a click or a key, so that a plugin cannot send data away in addresses it opens by itself.
        if (!['https:', 'http:', 'mailto:', 'obsidian:'].includes(url.protocol) || !this.win.navigator.userActivation?.isActive) refuse(`the address ${url.origin}`);
        this.win.open(url.href, '_blank', 'noopener,noreferrer');
      },
      /** To the sign-in page of a bank or a similar service, which comes back to Modulo. */
      leave: (address: string) => {
        const url = new URL(address);
        if (url.protocol !== 'https:' || !grants.device('links.external') || !this.win.navigator.userActivation?.isActive) refuse(`leaving to ${url.origin}`);
        this.win.location.assign(url.href);
      },
      copy: async (text: string) => {
        if (!this.win.navigator.userActivation?.isActive) refuse('the clipboard');
        await this.win.navigator.clipboard.writeText(String(text));
      },
      documentGet: (key: string) => this.services.documents().get(documentKey(key)),
      documentSet: (key: string, value: unknown) => this.services.documents().set(documentKey(key), value),
      documentRemove: (key: string) => this.services.documents().remove(documentKey(key)),
      documentRemoveIfEqual: (key: string, expected: unknown) => this.services.documents().removeIfEqual(documentKey(key), expected),
      legacyRemove: (key: string) => { this.services.legacy.remove(surface.plugin, grants, key); },
      desktop: (service: keyof DesktopServices, method: string, ...args: unknown[]) => {
        const capability = Object.hasOwn(DESKTOP, service) ? DESKTOP[service] : undefined;
        if (!capability || !grants.device(capability)) refuse(`the desktop service ${service}`);
        const offered = this.services.desktop()?.[service] as unknown as Record<string, (...args: unknown[]) => unknown> | undefined;
        if (!offered || !Object.hasOwn(offered, method)) throw new Error(`The desktop shell has no ${service}.${method}.`);
        const answer = offered[method](...args);
        if (typeof answer === 'function') stops.add(answer as () => void); // it was a subscription
        return answer;
      },
      /** The Android WebView ignores downloads. The user chooses the place, so this needs no grant, like a download elsewhere. */
      saveDocument: async (file: { name: string; mime: string; data: string }) => {
        const files = this.services.android.files();
        if (!files) refuse('files of this device');
        const name = String(file.name).replace(/[\\/]/g, '_').slice(0, 200) || 'download';
        return files!.saveDocument({ name, mime: String(file.mime), data: String(file.data) });
      },
      saved: (outcome: DownloadOutcome) => {
        if (!this.services.android.files()) refuse('files of this device');
        this.win.dispatchEvent(new CustomEvent(DOWNLOAD_EVENT, { detail: { name: String(outcome.name).slice(0, 200), saved: !!outcome.saved, cancelled: !!outcome.cancelled, error: outcome.error && String(outcome.error).slice(0, 300) } }));
      },
      /** The schedule itself is made by Modulo's page from the records, see AndroidReminderSync. */
      reminders: (method: 'status' | 'requestPermission' | 'openSettings', options?: { target: 'notifications' | 'exact' }) => {
        const reminders = this.services.android.reminders();
        if (!reminders || !grants.device('reminders.scheduled')) refuse('reminders of this device');
        if (method === 'status') return reminders!.status();
        if (method === 'requestPermission') return reminders!.requestPermission();
        if (method !== 'openSettings') refuse(`reminders.${String(method)}`);
        return reminders!.openSettings({ target: options?.target === 'exact' ? 'exact' : 'notifications' });
      },
      pickFolder: (mode: unknown) => {
        if (!grants.device('device.folders')) refuse('folders of this computer');
        return pickFolder(this.win, mode === 'readwrite' ? 'readwrite' : 'read');
      },
      askNotifications: () => {
        if (!grants.device('notifications.local')) refuse('notifications');
        return Notification.requestPermission();
      },
      notify: (title: string, options: NotificationOptions = {}) => {
        if (!grants.device('notifications.local')) refuse('notifications');
        new Notification(String(title), { body: options.body, tag: options.tag && `${surface.plugin}:${options.tag}` });
      },
      /** Files that old versions kept in this browser: Modulo sends them to the server, from where the plugin reads them. */
      migrateAttachment: async (id: string) => {
        if (!grants.api('/api/workspaces/personal/files/x', 'PUT')) refuse('files of old versions');
        return !!await migrateLegacyAttachment(id);
      },
      event: (name: string, detail: unknown) => {
        if (!NOTICES.includes(name) || (JSON.stringify(detail) ?? '').length > MOST_EVENT_CHARS) refuse(`the event ${name}`);
        this.speaking = frame;
        try { this.win.dispatchEvent(new CustomEvent(name, { detail })); } finally { this.speaking = undefined; }
      },
      share: (key: string, value: unknown) => {
        if (!grants.shares(key)) refuse(`session:${key}`);
        receiveSharedValue(key, value);
        for (const other of this.frames) if (other !== frame && other.grants.shares(key)) void other.channel.call('shared', key, value).catch(() => undefined);
      },
      /** Keys of the shell must work wherever the cursor is. */
      key: (press: KeyPress) => { this.win.dispatchEvent(new KeyboardEvent('keydown', { ...press, bubbles: true, cancelable: true })); },
      admit: (part: Surface) => {
        if (part.kind === 'view') refuse('a view of another plugin');
        const ticket = this.admit(part, source);
        nested.add(ticket);
        return ticket;
      },
      withdraw: (ticket: string) => { if (nested.delete(ticket)) this.withdraw(ticket); },
    };
    const channel = new Channel(port, handlers);
    const frame: Frame = { surface, window: source, grants, channel, stops, close: () => {
      if (!this.frames.delete(frame)) return;
      for (const ticket of nested) this.withdraw(ticket);
      for (const abort of running.values()) abort.abort();
      for (const stop of stops) stop();
      stops.clear();
      channel.close();
      this.changed();
    } };
    this.frames.add(frame);
    return frame;
  }

  private readonly relay = (event: Event) => {
    for (const frame of this.frames) if (frame !== this.speaking) void frame.channel.call('event', event.type, (event as CustomEvent).detail ?? null).catch(() => undefined);
  };
  /** Tells every frame, for example about a new theme or another list of installed plugins. */
  tell(name: string, ...args: unknown[]): void {
    for (const frame of this.frames) void frame.channel.call(name, ...args).catch(() => undefined);
  }
}
