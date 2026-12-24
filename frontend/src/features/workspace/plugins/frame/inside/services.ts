import { boot, heard, modulo } from './connect';
import type { HttpAnswer, HttpRequest } from '../broker';
import type { FontFile } from '../fonts';
import { NOTICES } from '../notices';
import { receivedFolder, type SentDirectory } from '../folders';
import { lendLegacyData } from '../../../../../services/legacy/frameLegacy';
import { provideDesktop } from '../../../../../platform/frameDesktop';
import { installAndroidDownloads } from '../../../../../services/androidDownloads';
import { lendReminders } from '../../../../../services/nativeReminders';
import { setLegacyAttachments } from '../../../attachmentBlobs';

/** Puts Modulo's services, reached through the channel, where the code of a plugin looks for those of a browser. */
export function installServices(): void {
  look(boot.theme, boot.properties);
  heard.look = look;
  lendLegacyData(boot.legacy, (key) => { void modulo.call('legacyRemove', key).catch(() => undefined); });
  window.fetch = request;
  window.open = ((address?: string | URL) => {
    if (address) void modulo.call('openLink', String(address)).catch(report);
    return null;
  }) as typeof window.open;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => modulo.call('copy', text) } });
  if (boot.folders) Object.assign(window, { showDirectoryPicker: async (options?: { mode?: string }) => receivedFolder(await modulo.call<SentDirectory>('pickFolder', options?.mode)) });
  notifications();
  setLegacyAttachments((id) => modulo.call<boolean>('migrateAttachment', id));
  void fonts().catch(report);
  desktop();
  if (boot.platform === 'android') android();
  notices();
  links();
}

async function fonts() {
  for (const { family, data, weight, style, unicodeRange } of await modulo.call<FontFile[]>('fonts')) {
    document.fonts.add(new FontFace(family, data, { weight, style, ...(unicodeRange ? { unicodeRange } : {}) }));
  }
}

/** A frame without an origin can ask for no permission of its own. */
function notifications() {
  let permission = boot.notifications ?? 'denied';
  class FrameNotification {
    static get permission() { return permission; }
    static requestPermission = async () => { permission = await modulo.call<NotificationPermission>('askNotifications'); return permission; };
    constructor(title: string, options?: NotificationOptions) { void modulo.call('notify', title, { body: options?.body, tag: options?.tag }).catch(report); }
  }
  Object.defineProperty(window, 'Notification', { configurable: true, value: boot.notifications ? FrameNotification : undefined });
}

const report = (error: unknown) => console.error('[plugins]', error);

function look(theme: string, properties: Record<string, string>) {
  document.documentElement.setAttribute('data-theme', theme);
  for (const [name, value] of Object.entries(properties)) document.documentElement.style.setProperty(name, value);
}

let requests = 0;
async function request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const from = input instanceof Request ? input : undefined;
  const url = from?.url ?? String(input);
  if (/^(?:data|blob):/.test(url)) return local(url);
  const signal = init?.signal ?? from?.signal;
  signal?.throwIfAborted();
  const headers = new Headers(init?.headers ?? from?.headers);
  const given = init?.body ?? (from?.body ? await from.arrayBuffer() : undefined);
  const body = given instanceof FormData ? [...given] : given instanceof URLSearchParams ? given.toString()
    : ArrayBuffer.isView(given) ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength).slice().buffer : given ?? undefined;
  if (given instanceof URLSearchParams && !headers.has('Content-Type')) headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
  const id = ++requests;
  const message: HttpRequest = { id, url: relative(url), method: init?.method ?? from?.method ?? 'GET', headers: [...headers], body: body as HttpRequest['body'] };
  let part: ((chunk: Uint8Array | null) => void) | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { part = (chunk) => { if (chunk) controller.enqueue(chunk); else controller.close(); }; },
    cancel() { void modulo.call('abort', id); },
  });
  const streamed = headers.get('Accept')?.includes('text/event-stream');
  const answer = modulo.call<HttpAnswer>('http', message, ...(streamed ? [(chunk: Uint8Array | null) => part?.(chunk)] : []));
  const result = await (signal ? Promise.race([answer, new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => { void modulo.call('abort', id).catch(() => undefined); reject(signal.reason); }, { once: true });
  })]) : answer);
  const empty = [204, 205, 304].includes(result.status);
  const events = streamed && !result.body && result.headers.some(([name, value]) => name === 'content-type' && value.startsWith('text/event-stream'));
  return new Response(empty ? null : events ? stream : result.body, { status: result.status, statusText: result.statusText, headers: result.headers });
}

/** The policy of the frame allows no connection at all, not even to its own data. */
async function local(url: string): Promise<Response> {
  const data = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(url);
  if (data) {
    const text = data[2] ? atob(data[3]) : decodeURIComponent(data[3]);
    return new Response(Uint8Array.from(text, (one) => one.charCodeAt(0)), { headers: { 'Content-Type': data[1] || 'text/plain' } });
  }
  const blob = blobs.get(url);
  if (!blob) throw new TypeError('This data is no longer there.');
  return new Response(blob);
}
const blobs = new Map<string, Blob>();
const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (object) => { const url = make(object); if (object instanceof Blob) blobs.set(url, object); return url; };
URL.revokeObjectURL = (url) => { blobs.delete(url); revoke(url); };

/** Addresses of the frame itself mean addresses of the Modulo server. */
function relative(url: string): string {
  const full = new URL(url, window.location.href);
  return full.origin === new URL(window.location.href).origin ? full.pathname + full.search : full.href;
}

function desktop() {
  const services = Object.entries(boot.desktop);
  if (!services.length) return;
  const shell = Object.fromEntries(services.map(([service, methods]) => [service,
    Object.fromEntries(methods.map((method) => [method, (...args: unknown[]) => {
      const answer = modulo.call('desktop', service, method, ...args);
      // Subscriptions return at once the function that ends them.
      return method.startsWith('on') ? () => { void answer.then((stop) => { if (typeof stop === 'function') stop(); }).catch(() => undefined); } : answer;
    }]))]));
  provideDesktop(shell);
}

function android() {
  installAndroidDownloads({ saveDocument: (file) => modulo.call('saveDocument', file) }, (outcome) => { void modulo.call('saved', outcome).catch(report); });
  const only = async () => { throw new Error('Only Modulo itself plans reminders.'); };
  lendReminders({
    status: () => modulo.call('reminders', 'status'),
    requestPermission: () => modulo.call('reminders', 'requestPermission'),
    openSettings: (options) => modulo.call('reminders', 'openSettings', options),
    replaceAll: only, cancelAll: only,
  });
}

function notices() {
  let fromModulo = false;
  heard.event = (name: string, detail: unknown) => {
    fromModulo = true;
    try { window.dispatchEvent(new CustomEvent(name, { detail })); } finally { fromModulo = false; }
  };
  for (const name of NOTICES) window.addEventListener(name, (event) => {
    if (!fromModulo) void modulo.call('event', name, (event as CustomEvent).detail ?? null).catch(report);
  });
}

/** Links leave through Modulo. Downloads and places on the same page stay. */
function links() {
  window.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (event.defaultPrevented || !(link instanceof HTMLAnchorElement) || link.hasAttribute('download') || link.getAttribute('href')!.startsWith('#')) return;
    if (link.protocol === 'blob:' || link.protocol === 'data:' || link.protocol === 'javascript:') return;
    event.preventDefault();
    const inside = relative(link.href);
    void modulo.call(inside.startsWith('/app') ? 'navigate' : 'openLink', inside, false).catch(report);
  });
}
