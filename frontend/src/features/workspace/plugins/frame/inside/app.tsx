/* eslint-disable react-refresh/only-export-components -- the start of a frame, not a module of components */
import { StrictMode, useEffect, useMemo, useReducer, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Router, type Navigator, type To } from 'react-router-dom';
import { Toaster, TooltipProvider } from '@/ui';
import '../../../../../styles/index.css';
import { asked, boot, embedder, heard, modulo } from './connect';
import { StateCopy } from './state';
import { apply, unflatten, type PropsUpdate } from '../surfaceProps';
import { FrameAccess, type FrameAccessApi } from '../frameAccess';
import { contributionsOf } from '../contributed';
import { CATALOG } from '../../catalog';
import { HubTopBarContext } from '../../hubChrome';
import { PluginsContext, type PluginsApi } from '../../pluginsContext';
import type { Contributions, PluginContext, PluginModule } from '../../types';
import { WorkspaceEntityContext } from '../../../WorkspaceEntityContext';
import { WorkspaceLegacyStateNotice } from '../../../WorkspaceLegacyStateNotice';
import { PhoneScreenContext } from '../../../mobile/phoneScreen';
import { capture, readChord, restore, type InnerPlace } from '../../../contexts/focusContexts';
import { readHubKey } from '../../../shell/hubNavigation';
import { isWorkspaceShortcut } from '../../../workspaceKeyboard';
import { authService } from '../../../../auth/authService';
import { notesApi } from '../../../workspaceApi';
import { setAddress } from '../../../../../services/address';
import { closeOverlay } from '../../../../../services/androidLifecycle';
import { closeShownOverlay } from '../liveFrame';
import { setDeviceDocuments } from '../../../../../services/deviceDocuments';
import { publishSharedWith, receiveSharedValue } from '../../../../../services/sharedSession';

/** What the part shown here gets from the place that shows it, and what Modulo says about the account. */
let props: ReadonlyMap<string, unknown> = new Map();
let account = { sessionKey: boot.sessionKey, installed: boot.installed };
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const nothing = () => Promise.reject(new Error('Only Modulo itself can install plugins.'));

function connectServices() {
  // Requests are signed in Modulo's page. Here it only matters that somebody is signed in, and whether it is still the same account.
  const session = () => ({ issuer: 'modulo', subject: account.sessionKey, accessToken: '' });
  Object.assign(authService, { stateSession: session, getAccessToken: async () => null, isAuthenticated: () => true, subscribeSession: subscribe, isOffline: () => false });
  const own = (key: string) => (key.startsWith('modulo-note-draft-') ? key : `plugin.${boot.surface.plugin}.${key}`);
  setDeviceDocuments({
    get: (key) => modulo.call('documentGet', own(key)),
    set: (key, value) => modulo.call('documentSet', own(key), value),
    remove: (key) => modulo.call('documentRemove', own(key)),
    removeIfEqual: (key, expected) => modulo.call('documentRemoveIfEqual', own(key), expected),
  });
  for (const [key, value] of Object.entries(boot.shared)) if (value !== undefined) receiveSharedValue(key, value);
  heard.shared = receiveSharedValue as (...args: never[]) => unknown;
  publishSharedWith((key, value) => { void modulo.call('share', key, value).catch((error: unknown) => console.error('[plugins]', error)); });
  // Modulo's page keeps the notes that were changed without a connection.
  Object.assign(notesApi, Object.fromEntries((['list', 'get', 'update'] satisfies (keyof typeof notesApi)[]).map((name) => [name, (...args: unknown[]) => modulo.call('notes', name, ...args)])));
  setAddress({
    search: () => new URL(address(), 'https://modulo.invalid').search,
    replace: (query) => go(new URL(address(), 'https://modulo.invalid').pathname + query, true),
    reload: () => { void modulo.call('reload').catch((error: unknown) => console.error('[plugins]', error)); },
    go: (url) => { void modulo.call('leave', url).catch((error: unknown) => console.error('[plugins]', error)); },
  });
}

let local: string | undefined;
/** Where Modulo is. After a move it is already the new place, although Modulo has not confirmed it yet. */
const address = () => local ?? (props.get('address') as string | undefined) ?? '/app';
function go(path: string, replace: boolean) {
  // A frame that is left keeps its own address: it may be shown again as it was.
  const place = (to: string) => new URL(to, 'https://modulo.invalid').pathname;
  if (place(path) === place(address())) { local = path; changed(); }
  void modulo.call('navigate', path, replace).catch((error: unknown) => { local = undefined; changed(); console.error('[plugins]', error); });
}
const pathOf = (to: To) => (typeof to === 'string' ? to : `${to.pathname ?? address().split('?')[0]}${to.search ?? ''}${to.hash ?? ''}`);
const navigator: Navigator = {
  createHref: pathOf,
  go: () => undefined,
  push: (to) => go(pathOf(to), false),
  replace: (to) => go(pathOf(to), true),
};

const access: FrameAccessApi = {
  sessionKey: boot.sessionKey,
  records: () => false,
  admit: (surface) => modulo.call<string>('admit', surface),
  withdraw: (ticket) => { void modulo.call('withdraw', ticket).catch(() => undefined); },
};

function Workspace({ children }: { children: ReactNode }) {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribe(bump), []);
  const opened = useMemo(() => {
    // One copy for each namespace, as long as the account stays the same.
    const copies = new Map<string, ReturnType<typeof StateCopy.open>>();
    void account.sessionKey;
    return (kind: 'plugin' | 'workspace' | 'backup', namespace: string) => {
      const key = `${kind} ${namespace}`;
      const copy = copies.get(key) ?? StateCopy.open(kind, namespace);
      copies.set(key, copy);
      copy.catch(() => copies.delete(key));
      return copy;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.sessionKey]);
  const api = useMemo<PluginsApi>(() => {
    const enabled = new Set(account.installed.filter((one) => one.enabled).map((one) => one.id));
    const installed = new Set(account.installed.map((one) => one.id));
    return {
      state: (id) => (enabled.has(id) ? opened('plugin', id) : Promise.reject(new Error('Plugin is not enabled'))),
      workspaceState: (namespace) => opened('workspace', namespace),
      backupState: (namespace) => opened('backup', namespace),
      stateSessionKey: account.sessionKey,
      ready: true, catalog: CATALOG, contributions: contributionsOf(enabled), installedIds: installed,
      isInstalled: (id) => installed.has(id), isEnabled: (id) => enabled.has(id), phaseOf: () => 'idle', errorOf: () => undefined,
      dependents: (id) => [...installed].filter((other) => CATALOG.find((one) => one.id === other)?.dependencies?.includes(id)),
      manifest: (id) => CATALOG.find((one) => one.id === id),
      install: nothing, uninstall: nothing, setEnabled: nothing,
    };
    // `version` counts the changes of the account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, version]);
  const at = useSyncExternalStore(subscribe, address);
  const entities = useSyncExternalStore(subscribe, () => props.get('entities')) as never;
  const inHubTopBar = Boolean(useSyncExternalStore(subscribe, () => props.get('inHubTopBar')));
  const screen = useMemo(() => {
    const owners = new Set<string>();
    return { immersive: false, claim: (owner: string, on: boolean) => { if (on) owners.add(owner); else owners.delete(owner); void embedder.call('immersive', owners.size > 0).catch(() => undefined); } };
  }, []);
  return <PluginsContext.Provider value={api}><FrameAccess.Provider value={access}><PhoneScreenContext.Provider value={screen}>
    <WorkspaceEntityContext.Provider value={entities ?? null}>
      <HubTopBarContext.Provider value={inHubTopBar}>
        <TooltipProvider delayDuration={300}><Router location={at} navigator={navigator}>{children}</Router><Toaster /></TooltipProvider>
      </HubTopBarContext.Provider>
    </WorkspaceEntityContext.Provider>
  </PhoneScreenContext.Provider></FrameAccess.Provider></PluginsContext.Provider>;
}

function Shown({ component: Component }: { component: ComponentType<Record<string, unknown>> }) {
  const flat = useSyncExternalStore(subscribe, () => props);
  const given = useMemo(() => {
    const own = unflatten(flat);
    delete own.address; delete own.entities; delete own.inHubTopBar;
    return own;
  }, [flat]);
  const contributions = useContributions();
  if (boot.surface.kind !== 'view') return <Component {...given} />;
  // Until the notes have come, the view is not drawn: "there are no notes" would be wrong.
  if (!given.data) return null;
  return <><WorkspaceLegacyStateNotice /><Component {...given} contributions={contributions} navigateView={openView} /></>;
}
const openView = (view: string) => go(view.startsWith('/') ? view : `/app/${view}`, false);
function useContributions(): Contributions {
  const installed = useSyncExternalStore(subscribe, () => account.installed);
  return useMemo(() => {
    const all = contributionsOf(new Set(installed.filter((one) => one.enabled).map((one) => one.id)));
    // Parts of the same plugin need no frame between them.
    return { ...all, notePanels: all.notePanels.map((one) => ownParts.get(`panel ${one.id}`) as typeof one | undefined ?? one),
      noteFences: all.noteFences.map((one) => ownParts.get(`fence ${one.language}`) as typeof one | undefined ?? one) };
  }, [installed]);
}

const ownParts = new Map<string, unknown>();
/** Runs the plugin's own `activate` and picks the part this frame is for. */
async function partOf(module: PluginModule): Promise<{ component?: ComponentType<Record<string, unknown>>; run?: (context: { insertAtCursor: (text: string) => void }) => void }> {
  const { kind, id, plugin } = boot.surface;
  let found: { component?: unknown; run?: unknown } | undefined;
  const take = (wanted: string) => (one: { id?: string; language?: string; component?: unknown; run?: unknown }) => { ownParts.set(`${wanted} ${one.id ?? one.language}`, one); if (wanted === kind && (one.id ?? one.language) === id) found = one; };
  const context: PluginContext = {
    state: () => StateCopy.open('plugin', plugin),
    addView: take('view'), addNotePanel: take('panel'), addNoteFence: take('fence'), addEditorAction: take('action'), addBlueprintNode: () => undefined,
  };
  await module.activate(context);
  if (!found) throw new Error(`it has no ${kind} "${id}".`);
  return found as never;
}

/** Tells the place that shows this frame where somebody is in it, for contexts and for coming back to a hub. */
function watchPlace(root: HTMLElement) {
  let timer = 0;
  const now = () => {
    clearTimeout(timer); timer = 0;
    const { scroll, focus, drafts } = capture(root, { path: '', label: '', noteId: null, editMode: false, search: '' });
    return embedder.call('place', { scroll, focus, drafts } satisfies InnerPlace).catch(() => undefined);
  };
  const later = () => { if (!timer) timer = window.setTimeout(() => void now(), 150); };
  for (const event of ['scroll', 'input', 'focusin', 'focusout', 'keyup', 'pointerup']) window.addEventListener(event, later, { capture: true, passive: true });
  let stop = () => undefined as void;
  asked.restore = ((place: InnerPlace) => { stop(); stop = restore(root, { path: '', label: '', noteId: null, editMode: false, search: '', ...place }); }) as (...args: never[]) => unknown;
  return now;
}

/** Keys of the shell work wherever the cursor is; the rest stays in the frame. */
function passKeys(placeNow: () => Promise<unknown>) {
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    const palette = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k';
    if (!palette && !readHubKey(event) && !readChord(event) && !isWorkspaceShortcut(event)) return;
    if (palette || event.altKey) event.preventDefault();
    const { key, code, altKey, ctrlKey, metaKey, shiftKey, repeat } = event;
    void placeNow().then(() => modulo.call('key', { key, code, altKey, ctrlKey, metaKey, shiftKey, repeat })).catch(() => undefined);
  });
}

export async function run(): Promise<void> {
  const root = document.getElementById('root')!;
  connectServices();
  heard.account = ((next: typeof account) => { account = next; changed(); }) as (...args: never[]) => unknown;
  asked.ping = () => true;
  asked.back = async () => closeOverlay() || closeShownOverlay();
  asked.props = ((update: PropsUpdate) => {
    props = apply(props, update, (path, args) => embedder.call('prop', path, args));
    if (update.values.some(([path]) => path === 'address')) local = undefined;
    changed();
  }) as (...args: never[]) => unknown;
  modulo.release();
  embedder.release();
  const { plugin, kind } = boot.surface;
  try {
    const loaded = await CATALOG.find((one) => one.id === plugin)!.load!();
    const part = await partOf('default' in loaded ? loaded.default : loaded);
    if (kind === 'action') {
      part.run!({ insertAtCursor: (text) => { void embedder.call('prop', 'insertAtCursor', [text]); } });
      await embedder.call('ready');
      return;
    }
    if (kind === 'view') {
      document.documentElement.classList.add('h-full', 'overflow-hidden');
      document.body.classList.add('h-full', 'overflow-hidden', '!p-0', 'bg-background');
      root.className = 'flex h-full min-h-0 min-w-0 flex-col overflow-hidden';
    } else {
      document.documentElement.classList.add('min-h-full', 'bg-transparent');
      document.body.classList.add('min-h-full', '!p-0', 'bg-transparent');
    }
    document.body.classList.add('text-[13.5px]', 'text-foreground', 'font-sans');
    createRoot(root).render(<StrictMode><Workspace><Shown component={part.component!} /></Workspace></StrictMode>);
    if (kind !== 'view') {
      const reportHeight = () => {
        const measured = Math.max(Math.ceil(root.getBoundingClientRect().height), root.scrollHeight);
        if (measured > 0) void embedder.call('height', measured).catch(() => undefined);
      };
      new ResizeObserver(reportHeight).observe(root);
      requestAnimationFrame(reportHeight);
    }
    passKeys(watchPlace(root));
    await embedder.call('ready');
  } catch (error) {
    console.error('[plugins]', error);
    await embedder.call('failed', error instanceof Error ? error.message : String(error));
  }
}
