import { afterEach, describe, expect, it, vi } from 'vitest';
import MANIFESTS from '../../generated/manifests.json';
import { PluginBroker, type HostServices, type Surface } from '../broker';
import { Channel, type Handlers } from '../channel';
import type { PluginManifestV2 } from '../manifest';

const all = MANIFESTS as unknown as PluginManifestV2[];
const answer = (text = '{}') => new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } });

function setUp(manifests: PluginManifestV2[] = all) {
  const watching = new Set<string>();
  const signals: AbortSignal[] = [];
  const installed = new Set(manifests.map((one) => one.id));
  const request = vi.fn<(path: string, init: RequestInit) => Promise<Response>>(async () => answer());
  const services = {
    boot: () => ({ theme: 'bart', properties: {}, platform: 'browser', sessionKey: 's', installed: [] }),
    open: async (_kind: string, namespace: string) => ({
      partition: 'p', status: 'ready', recoverySnapshot: () => ({ entries: [], sequence: 0 }),
      watch: () => { watching.add(namespace); return () => { watching.delete(namespace); }; },
    }),
    request, navigate: vi.fn(), documents: () => ({}), legacy: { of: () => [], remove: vi.fn() }, desktop: () => undefined, android: { files: () => undefined, reminders: () => undefined }, fonts: async () => [],
  } as unknown as HostServices;
  const broker = new PluginBroker(services, (id) => manifests.find((one) => one.id === id), (id) => installed.has(id));
  return { broker, request, watching, signals, installed, services };
}
let broker: PluginBroker | undefined;
afterEach(() => { broker?.close(); broker = undefined; vi.restoreAllMocks(); });

/** What the browser does for a frame: a window below its parent that sends its ticket. */
function start(to: PluginBroker, surface: Surface, handlers: Handlers = {}, { parent = window as Window, ticket = to.admit(surface, parent) } = {}) {
  let channel: Channel | undefined;
  const source = { parent, postMessage: (_: unknown, __: string, ports: MessagePort[]) => { channel = new Channel(ports[0], handlers); } };
  window.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'modulo-plugin-hello', ticket }, source }));
  return { channel, ticket, source };
}
const view = (plugin: string): Surface => ({ plugin, kind: 'view', id: plugin });
const custom = (id: string, capabilities: Partial<PluginManifestV2['capabilities']> = {}): PluginManifestV2 => ({
  plugin_api: 'v2', id, mount: [], omnibar_commands: [], inbox_capture_types: [], capabilities: { db_scope: [], metron_read_views: [], net_egress: 'none', device: [], ...capabilities },
});

describe('the broker', () => {
  it('gives a port only for a ticket, once, and only to the frame below the one that asked', () => {
    ({ broker } = setUp([custom('a')]));
    expect(start(broker, view('a'), {}, { ticket: 'made-up' }).channel).toBeUndefined();
    const ticket = broker.admit(view('a'));
    expect(start(broker, view('a'), {}, { ticket, parent: {} as Window }).channel).toBeUndefined();
    expect(start(broker, view('a'), {}, { ticket }).channel).toBeDefined();
    expect(start(broker, view('a'), {}, { ticket }).channel).toBeUndefined();
    expect(() => broker!.admit(view('unknown'))).toThrow('not installed');
  });

  it('saves files and shows the state of reminders on Android, and plans none for a plugin', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const made = setUp([custom('a', { device: ['reminders.scheduled'] }), custom('b')]);
    broker = made.broker;
    const a = start(broker, view('a')).channel!, b = start(broker, view('b')).channel!;
    const file = { name: '../x/report.md', mime: 'text/markdown', data: 'eA==' };
    await expect(a.call('saveDocument', file)).rejects.toMatchObject({ name: 'NotGranted' });
    const saveDocument = vi.fn(async () => ({ saved: true })), status = vi.fn(async () => ({ scheduled: 2 })), replaceAll = vi.fn();
    made.services.android = { files: () => ({ saveDocument }), reminders: () => ({ status, replaceAll }) as never };
    await expect(b.call('saveDocument', file)).resolves.toEqual({ saved: true });
    expect(saveDocument).toHaveBeenCalledWith({ ...file, name: '.._x_report.md' });
    await expect(a.call('reminders', 'status')).resolves.toEqual({ scheduled: 2 });
    await expect(a.call('reminders', 'replaceAll', { reminders: [] })).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(b.call('reminders', 'status')).rejects.toMatchObject({ name: 'NotGranted' });
    expect(replaceAll).not.toHaveBeenCalled();
  });

  it('refuses what the manifest does not list, before anything leaves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const outside = vi.spyOn(globalThis, 'fetch').mockResolvedValue(answer());
    const made = setUp([custom('a', { db_scope: ['api:/api/remote'], net_egress: ['api.example.org'] })]);
    broker = made.broker;
    const { channel } = start(broker, view('a'));
    const http = (url: string, more = {}) => channel!.call('http', { id: 1, url, method: 'GET', headers: [], ...more });
    for (const url of ['/api/notes', '/api/remote/../notes', 'https://example.org/', 'http://api.example.org/', 'https://api.example.org:8443/', 'https://u:p@api.example.org/']) await expect(http(url), url).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('open', 'plugin', 'b', () => undefined)).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('open', 'backup', 'a', () => undefined)).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('share', 'x', 1)).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('desktop', 'constructor', 'x')).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('navigate', 'https://example.org/app', false)).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('openLink', 'https://example.org/?q=secret')).rejects.toMatchObject({ name: 'NotGranted' });
    await expect(channel!.call('admit', view('a'))).rejects.toMatchObject({ name: 'NotGranted' });
    expect(made.request).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();

    await http('/api/remote/feeds?x=1', { headers: [['Authorization', 'Bearer mine'], ['X-Own', 'yes']] });
    const [path, init] = made.request.mock.calls[0];
    expect(path).toBe('/api/remote/feeds?x=1');
    expect([...(init.headers as Headers).keys()]).toEqual(['x-own']);
    await http('https://api.example.org/v1');
    expect(outside).toHaveBeenCalledWith('https://api.example.org/v1', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });

  it('sends nothing of any plugin in Media to Noesis, its citations or the drills', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const made = setUp();
    broker = made.broker;
    const media = all.filter((one) => one.mount.length && one.mount.every((mount) => mount.hub === 'media'));
    expect(media.length).toBeGreaterThan(20);
    for (const one of media) {
      const { channel, ticket } = start(broker, { plugin: one.id, kind: 'view', id: one.mount[0].view });
      for (const url of ['/api/integrations/noesis/intake/call', '/api/integrations/noesis/search?q=x', '/api/knowledge/citations', '/api/drills']) {
        await expect(channel!.call('http', { id: 1, url, method: 'POST', headers: [], body: '{}' }), `${one.id} ${url}`).rejects.toMatchObject({ name: 'NotGranted' });
      }
      for (const namespace of ['flashcards', 'information-intake']) await expect(channel!.call('open', 'plugin', namespace, () => undefined), one.id).rejects.toMatchObject({ name: 'NotGranted' });
      broker.withdraw(ticket);
    }
    expect(made.request).not.toHaveBeenCalled();
  });

  it('lets a frame read the file whose address the server gave it, and no other', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const outside = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer('file'));
    const made = setUp([custom('a', { db_scope: ['api:/api/attachments'] })]);
    broker = made.broker;
    const { channel } = start(broker, view('a'));
    const http = (url: string, method = 'GET') => channel!.call('http', { id: 1, url, method, headers: [] });
    await expect(http('/api/files/2/a.txt')).rejects.toMatchObject({ name: 'NotGranted' });
    made.request.mockResolvedValueOnce(answer('/api/files/2/a.txt'));
    await http('/api/attachments/9/download-url');
    await http('/api/files/2/a.txt');
    for (const [url, method] of [['/api/files/2/b.txt', 'GET'], ['/api/files/2/a.txt?x', 'GET'], ['/api/files/2/a.txt', 'DELETE']]) await expect(http(url, method), url).rejects.toMatchObject({ name: 'NotGranted' });
    made.request.mockResolvedValueOnce(answer('"https://storage.example.org/x?sig=1"'));
    await http('/api/attachments/9/download-url');
    await http('https://storage.example.org/x?sig=1');
    expect(outside).toHaveBeenCalledTimes(1);
    await expect(http('https://storage.example.org/x?sig=2')).rejects.toMatchObject({ name: 'NotGranted' });
    made.request.mockResolvedValueOnce(answer('/api/notes'));
    await http('/api/attachments/9/download-url');
    await expect(http('/api/notes')).rejects.toMatchObject({ name: 'NotGranted' });
  });

  it('passes shared values and notices only to those who may know them', async () => {
    const heard: string[] = [];
    ({ broker } = setUp([custom('a', { db_scope: ['session:k'] }), custom('b', { db_scope: ['session:k'] }), custom('c')]));
    const listen = (name: string): Handlers => ({ shared: (key: string) => { heard.push(`${name} ${key}`); } });
    const a = start(broker, view('a'), listen('a'));
    start(broker, view('b'), listen('b')); start(broker, view('c'), listen('c'));
    await a.channel!.call('share', 'k', 1);
    await vi.waitFor(() => expect(heard).toEqual(['b k']));
  });

  // One test for each plugin that exists: whatever it holds ends with it.
  it.each(all.map((one) => [one.id, one] as const))('leaves nothing of %s after it is removed', async (id, manifest) => {
    const made = setUp();
    broker = made.broker;
    const surfaces: Surface[] = [...manifest.mount.map((mount) => ({ plugin: id, kind: 'view' as const, id: mount.view })), { plugin: id, kind: 'action', id: 'x' }];
    const other = start(broker, view(all.find((one) => one.id !== id)!.id));
    let signal: AbortSignal | undefined;
    made.request.mockImplementation((_path, init) => { signal = init.signal!; return new Promise((_, reject) => { init.signal!.addEventListener('abort', () => reject(new Error('ended'))); }); });
    const heard = vi.fn();
    const frames = surfaces.map((surface) => start(broker!, surface, { event: heard }));
    const own = manifest.capabilities.db_scope.filter((scope) => /^(?:state|workspace):[^*]/.test(scope)).map((scope) => scope.split(':'));
    for (const [word, namespace] of [['state', id], ...own]) await frames[0].channel!.call('open', word === 'state' ? 'plugin' : 'workspace', namespace, () => undefined);
    expect(made.watching.size).toBe(new Set([id, ...own.map(([, namespace]) => namespace)]).size);
    const nested = await frames[0].channel!.call<string>('admit', { plugin: id, kind: 'fence', id: 'x' });
    start(broker, { plugin: id, kind: 'fence', id: 'x' }, {}, { ticket: nested, parent: frames[0].source as unknown as Window });
    expect(broker.count(id)).toBe(surfaces.length + 1);
    const path = manifest.capabilities.db_scope.find((scope) => scope.startsWith('api:'))?.slice(4) ?? `/api/workspaces/personal/plugin-state-schemas/${id}/x/1`;
    const waiting = frames[0].channel!.call('http', { id: 7, url: path, method: 'GET', headers: [] }).catch(() => undefined);
    await vi.waitFor(() => expect(signal).toBeDefined());

    made.installed.delete(id);
    broker.stop(id);

    expect(broker.count(id)).toBe(0);
    expect(broker.count()).toBe(1);
    expect(made.watching.size).toBe(0);
    expect(signal!.aborted).toBe(true);
    window.dispatchEvent(new CustomEvent('modulo:notes-changed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heard).not.toHaveBeenCalled();
    expect(() => broker!.admit(surfaces[0])).toThrow('not installed');
    expect(start(broker, surfaces[0], {}, { ticket: frames[0].ticket }).channel).toBeUndefined();
    void waiting; for (const { channel } of [...frames, other]) channel!.close();
  });
});
