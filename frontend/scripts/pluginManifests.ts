/**
 * Writes the v2 manifests of all plugins and what they contribute, as data (docs/architecture/decisions.md, 0014).
 *
 *   ../node_modules/.bin/vite-node scripts/pluginManifests.ts            # write
 *   ../node_modules/.bin/vite-node scripts/pluginManifests.ts --check    # CI: fail if they are old or invalid
 *   ../node_modules/.bin/vite-node scripts/pluginManifests.ts --draft    # show grants that the code seems to need and lacks
 *
 * Where a view stands comes from modes.ts, what a plugin may do from grants.json, which people edit.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import type { PluginContext, PluginModule, ViewContribution } from '../src/features/workspace/plugins/types';
import type { PluginManifestV2, SupportedView } from '../src/features/workspace/plugins/frame/manifest';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://manifests.invalid/' });
for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
const { CATALOG } = await import('../src/features/workspace/plugins/catalog');
const { canonicalMode, HUBS, placedMode, SUB_TABS, subTabOf, workspaceKind } = await import('../src/features/workspace/plugins/modes');
const { movedViewPath } = await import('../src/features/workspace/movedViews');
const { WORKBENCH_VIEWS } = await import('../src/features/workspace/shell/workbenchViews');
const { manifestProblems } = await import('../src/features/workspace/plugins/frame/manifest');

const frontend = resolve(import.meta.dirname, '..');
const plugins = resolve(frontend, 'src/features/workspace/plugins');
const generated = resolve(plugins, 'generated');
const grantsFile = resolve(plugins, 'grants.json');

interface Grant { db_scope?: string[]; metron_read_views?: string[]; net_egress?: string[]; inbox_capture_types?: string[]; supported_views?: Record<string, SupportedView[]> }
const grants: Record<string, Grant> = existsSync(grantsFile) ? JSON.parse(readFileSync(grantsFile, 'utf8')) as Record<string, Grant> : {};

/** Where a view opens: a view that became a lens of a shell view opens there. */
const placeOf = (view: ViewContribution): ViewContribution => WORKBENCH_VIEWS.find((one) => one.id === movedViewPath(view.id, '')?.split('?')[0]) ?? view;

const icons = new Set<string>();
const iconMark = (icon: unknown): string => {
  const name = (icon as { displayName?: string } | undefined)?.displayName;
  if (!name) throw new Error('An icon is not one of lucide-react.');
  icons.add(name);
  return `\u0001${name}\u0001`;
};
const plain = ({ icon, ...rest }: Record<string, unknown>) => ({ ...Object.fromEntries(Object.entries(rest).filter(([name]) => name !== 'component' && name !== 'run')), ...(icon ? { icon: iconMark(icon) } : {}) });

const contributions: Record<string, unknown> = {};
const manifests: PluginManifestV2[] = [];
const entries: { id: string; file: string; name: string }[] = [];
const problems: string[] = [];
for (const plugin of CATALOG) {
  if (!plugin.load) continue;
  const parts = { views: [] as ViewContribution[], notePanels: [] as object[], noteFences: [] as object[], editorActions: [] as object[], blueprintNodes: [] as object[] };
  const loaded = await plugin.load();
  const module: PluginModule = 'default' in loaded ? loaded.default : loaded;
  const context: PluginContext = {
    state: async () => { throw new Error('There is no state while manifests are written.'); },
    addView: (one) => { parts.views.push(one); }, addNotePanel: (one) => { parts.notePanels.push(one); }, addNoteFence: (one) => { parts.noteFences.push(one); },
    addEditorAction: (one) => { parts.editorActions.push(one); }, addBlueprintNode: (one) => { parts.blueprintNodes.push(one); },
  };
  await module.activate(context);
  contributions[plugin.id] = Object.fromEntries(Object.entries(parts).filter(([, list]) => list.length).map(([kind, list]) => [kind, kind === 'blueprintNodes' ? list : list.map((one) => plain(one as Record<string, unknown>))]));

  const path = /["'](\/src\/[^"']+)["']/.exec(plugin.load.toString())?.[1];
  if (!path) throw new Error(`${plugin.id}: the catalogue does not import its module.`);
  const exports = await import(resolve(frontend, path.slice(1))) as Record<string, unknown>;
  const name = Object.keys(exports).find((one) => exports[one] === module) ?? /\)\.then\(.*?module\.(\w+)\(/s.exec(plugin.load.toString())?.[1] ?? 'default';
  entries.push({ id: plugin.id, file: resolve(frontend, path.slice(1)), name });

  const grant = grants[plugin.id] ?? {};
  const manifest: PluginManifestV2 = {
    plugin_api: 'v2', id: plugin.id,
    mount: parts.views.map((view) => ({ view, at: placeOf(view) })).map(({ view, at }) => ({
      view: view.id, hub: canonicalMode(placedMode(at) ?? at.mode ?? ''), sub_tab: subTabOf(at)?.id ?? '',
      ...(workspaceKind(at) ? { workspace_kind: workspaceKind(at) } : {}), supported_views: grant.supported_views?.[view.id] ?? ['table'],
    })),
    omnibar_commands: parts.views.flatMap((view) => (view.commands ?? []).map(({ verb, shortcut }) => ({ verb, ...(shortcut ? { shortcut } : {}) }))),
    inbox_capture_types: grant.inbox_capture_types ?? parts.views.flatMap((view) => (view.commands ?? []).flatMap((one) => (one.does === 'capture' && one.as ? [one.as] : []))),
    capabilities: {
      db_scope: grant.db_scope ?? [], metron_read_views: grant.metron_read_views ?? [], net_egress: grant.net_egress?.length ? grant.net_egress : 'none',
      device: plugin.capabilities ?? [],
    },
  };
  problems.push(...manifestProblems(manifest, { allowBuiltinSettings: true }).map((one) => `${plugin.id}: ${one}`));
  manifests.push(manifest);
}
for (const id of Object.keys(grants)) if (!manifests.some((one) => one.id === id)) problems.push(`grants.json names ${id}, which is no plugin.`);

if (process.argv.includes('--draft') || process.argv.includes('--accept-draft')) {
  const { reachability, unresolved } = await import('./pluginReach');
  const reach = reachability(frontend);
  const next: Record<string, Grant> = { ...grants };
  for (const { id, file, name } of entries) {
    const found = reach(id, file, name);
    const now = grants[id] ?? {};
    const scopes = found.db_scope.filter((one) => one !== `state:${id}` && !one.startsWith('api:/api/workspaces/personal/plugin-state-schemas') && !now.db_scope?.some((had) => had === one || (had.startsWith('api:') && one.startsWith(`${had}/`)) || (had === 'notes.write' && one === 'notes.read')));
    const egress = [...found.hosts, ...(found.images ? ['images'] : [])].filter((one) => !now.net_egress?.includes(one));
    if (scopes.length || egress.length) console.log(`${id}: ${[...scopes, ...egress].join(', ')}`);
    const all = [...new Set([...(now.db_scope ?? []), ...scopes])].sort();
    const net = [...new Set([...(now.net_egress ?? []), ...egress])].sort();
    next[id] = { ...now, ...(all.length ? { db_scope: all } : {}), ...(net.length ? { net_egress: net } : {}) };
  }
  if (unresolved.size) console.log(`\nThe namespace is not known here:\n${[...unresolved].sort().join('\n')}`);
  if (process.argv.includes('--accept-draft')) writeFileSync(grantsFile, `${JSON.stringify(Object.fromEntries(Object.entries(next).filter(([, one]) => Object.keys(one).length).sort(([a], [b]) => a.localeCompare(b))), null, 1)}\n`);
  process.exit(0);
}

const body = JSON.stringify(contributions, null, 1).replace(/"\\u0001(\w+)\\u0001"/g, '$1');
const files: Record<string, string> = {
  'contributions.ts': `// Written by scripts/pluginManifests.ts. Do not edit.\nimport {\n  ${[...icons].sort().join(', ')},\n} from 'lucide-react';\nimport type { Contributed } from '../frame/contributed';\n\nexport const CONTRIBUTIONS: Record<string, Contributed> = ${body};\n`,
  'manifests.json': `${JSON.stringify(manifests, null, 1)}\n`,
  // For the server, which checks the manifests of its own plugins (com.modulo.plugin.manifest): strictly the 6 hubs.
  '../../../../../../backend/src/main/resources/plugin/hubs.json': `${JSON.stringify(Object.fromEntries(HUBS.map((hub) => [hub.id, SUB_TABS[hub.id].map((tab) => tab.id)])), null, 1)}\n`,
};
if (process.argv.includes('--check')) {
  for (const [name, text] of Object.entries(files)) if (!existsSync(resolve(generated, name)) || readFileSync(resolve(generated, name), 'utf8') !== text) problems.push(`${name.split('/').at(-1)} is old: run scripts/pluginManifests.ts.`);
} else {
  mkdirSync(generated, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(resolve(generated, name), text);
}
for (const one of problems) console.error(one);
console.log(`${manifests.length} manifests, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
