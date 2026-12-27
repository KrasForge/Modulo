import { useContext, useMemo, type ComponentType } from 'react';
import { useLocation } from 'react-router-dom';
import { CONTRIBUTIONS } from '../generated/contributions';
import MANIFESTS from '../generated/manifests.json';
import { WorkspaceEntityContext } from '../../WorkspaceEntityContext';
import { PhoneScreenContext } from '../../mobile/phoneScreen';
import { useInHubTopBar } from '../hubChrome';
import { Grants, manifestProblems, type PluginManifestV2 } from './manifest';
import { FrameAccess, type FrameAccessApi } from './frameAccess';
import { LiveFrame } from './liveFrame';
import { PluginSurface } from './PluginSurface';
import type { Surface } from './broker';
import type { Contributions, EditorActionRunCtx, NoteFenceProps, NotePanelProps, PluginManifest, PluginModule, WorkspaceViewProps } from '../types';

/** What a plugin contributes, as data: nothing of its code is needed to show where its parts stand. */
export type Contributed = {
  views?: Omit<Contributions['views'][number], 'component'>[];
  notePanels?: Omit<Contributions['notePanels'][number], 'component'>[];
  noteFences?: Omit<Contributions['noteFences'][number], 'component'>[];
  editorActions?: Omit<Contributions['editorActions'][number], 'run'>[];
  blueprintNodes?: Contributions['blueprintNodes'];
};

const manifests = new Map((MANIFESTS as unknown as PluginManifestV2[]).map((one) => [one.id, one]));
export const manifestOf = (plugin: string): PluginManifestV2 | undefined => manifests.get(plugin);
const grantsOf = (plugin: string) => new Grants(manifests.get(plugin)!);

/** Members of `data` that change something. */
const WRITES = new Set(['createNote', 'updateNote', 'restoreNote', 'deleteNote', 'anchorNote', 'addTag', 'removeTag', 'createLink', 'removeLink']);
/** The notes for a plugin: all, without the functions that change them, or an empty workspace. */
export function notesFor(plugin: string, data: WorkspaceViewProps['data']): WorkspaceViewProps['data'] {
  const grants = grantsOf(plugin);
  if (grants.writesNotes) return data;
  const refused = () => Promise.reject(new Error('This plugin may not change notes.'));
  const readable = Object.fromEntries(Object.entries(data).map(([name, value]) => [name, WRITES.has(name) ? refused : value])) as unknown as WorkspaceViewProps['data'];
  return grants.readsNotes ? readable : { ...readable, notes: [], firstNotes: undefined, links: [], tags: [], allLinks: [], trashedNotes: [], noteRevisions: [], loading: false, error: null };
}

function framedView(surface: Surface, title: string): ComponentType<WorkspaceViewProps> {
  return function FramedView({ data, graphLinks, ...rest }) {
    const location = useLocation();
    const entities = useContext(WorkspaceEntityContext);
    const phone = useContext(PhoneScreenContext);
    const inHubTopBar = useInHubTopBar();
    const grants = grantsOf(surface.plugin);
    const notes = useMemo(() => notesFor(surface.plugin, data), [data]);
    // The frame has its own.
    const plain: Record<string, unknown> = { ...rest, contributions: undefined, navigateView: undefined };
    return <PluginSurface surface={surface} title={title} onImmersive={(on) => phone?.claim(`plugin:${surface.id}`, on)}
      props={{ ...plain, data: notes, graphLinks: grants.readsNotes ? graphLinks : NONE, entities: grants.readsEntities ? entities : null, address: location.pathname + location.search, inHubTopBar }} />;
  };
}
const NONE: never[] = [];

function framedPanel(surface: Surface, title: string): ComponentType<NotePanelProps> {
  return function FramedPanel(props) {
    const { allNotes, fill, ...own } = props;
    const { pathname, search } = useLocation();
    const entities = useContext(WorkspaceEntityContext);
    return (
      <PluginSurface
        fit={!fill}
        surface={surface}
        title={title}
        props={{
          ...own,
          fill: fill ? true : undefined,
          allNotes: grantsOf(surface.plugin).readsNotes ? allNotes : undefined,
          entities: grantsOf(surface.plugin).readsEntities ? entities : null,
          address: pathname + search,
        }}
      />
    );
  };
}
function framedFence(surface: Surface): ComponentType<NoteFenceProps> {
  return function FramedFence({ source }) {
    const { pathname, search } = useLocation();
    return <PluginSurface fit surface={surface} title={surface.id} props={{ source, address: pathname + search }} />;
  };
}

/** Editor actions run in a frame that nobody sees and that ends as soon as they are done. */
function runAction(access: FrameAccessApi, surface: Surface, context: EditorActionRunCtx) {
  const frame = new LiveFrame(access, surface, surface.id);
  frame.update({ insertAtCursor: (text: string) => context.insertAtCursor(text) });
  frame.onChange = () => { if (frame.ready || frame.failure) frame.end(); };
  frame.element.hidden = true;
  document.body.append(frame.element);
  setTimeout(() => frame.end(), 10_000);
}
let current: FrameAccessApi | null = null;
/** Editor actions are called without a place in the tree, so they use the access of the page they are in. */
export function useActionAccess(): void { current = useContext(FrameAccess); }

const cache = new Map<string, Contributions>();
/** The parts of a plugin with components that show them in frames. */
export function framedParts(plugin: string): Contributions {
  const known = cache.get(plugin);
  if (known) return known;
  const { views = [], notePanels = [], noteFences = [], editorActions = [], blueprintNodes = [] } = CONTRIBUTIONS[plugin] ?? {};
  const made: Contributions = {
    views: views.map((one) => ({ ...one, component: framedView({ plugin, kind: 'view', id: one.id }, one.label) })),
    notePanels: notePanels.map((one) => ({ ...one, component: framedPanel({ plugin, kind: 'panel', id: one.id }, one.title) })),
    noteFences: noteFences.map((one) => ({ ...one, component: framedFence({ plugin, kind: 'fence', id: one.language }) })),
    editorActions: editorActions.map((one) => ({ ...one, run: (context) => { if (current) runAction(current, { plugin, kind: 'action', id: one.id }, context); } })),
    blueprintNodes,
  };
  cache.set(plugin, made);
  return made;
}

export function contributionsOf(plugins: Iterable<string>): Contributions {
  const parts = [...plugins].map(framedParts);
  return {
    views: parts.flatMap((one) => one.views).sort((a, b) => a.order - b.order),
    notePanels: parts.flatMap((one) => one.notePanels).sort((a, b) => a.order - b.order),
    noteFences: parts.flatMap((one) => one.noteFences),
    editorActions: parts.flatMap((one) => one.editorActions),
    blueprintNodes: parts.flatMap((one) => one.blueprintNodes),
  };
}

/** The catalogue for Modulo's page: installing a plugin checks its manifest and loads none of its code here. */
export function framedCatalog(catalog: readonly PluginManifest[]): PluginManifest[] {
  return catalog.map((entry) => (entry.load ? { ...entry, load: async (): Promise<PluginModule> => ({
    activate: (context) => {
      const manifest = manifestOf(entry.id);
      const wrong = manifest ? manifestProblems(manifest, { allowBuiltinSettings: true }) : ['It has no manifest for plugin_api "v2".'];
      if (wrong.length) throw new Error(wrong.join(' '));
      const parts = framedParts(entry.id);
      parts.views.forEach(context.addView);
      parts.notePanels.forEach(context.addNotePanel);
      parts.noteFences.forEach(context.addNoteFence);
      parts.editorActions.forEach(context.addEditorAction);
      parts.blueprintNodes.forEach(context.addBlueprintNode);
    },
  }) } : entry));
}
