import { HUBS, HUB_MODES, SUB_TABS } from '../modes';
import type { Capability } from '../../../../platform/capabilities';

/** Forms in which a view can be shown. `chora_canvas` needs the canvas of Chora. */
export type SupportedView = 'table' | 'split' | 'chora_canvas';

export interface Mount {
  /** Id of the view, which is also its address. */
  view: string;
  hub: string;
  sub_tab: string;
  workspace_kind?: 'engineering' | 'creative';
  supported_views: readonly SupportedView[];
}

export interface PluginCapabilities {
  /**
   * What it may read and write on the server:
   *   notes.read, notes.write   the notes, links and tags the workspace has loaded
   *   entities.read             the index over all records of the workspace
   *   state:<namespace>         private records of a plugin (its own are always allowed)
   *   workspace:<namespace>     records that a family of plugins shares
   *   session:<name>            a value shared with other plugins until the page is closed
   *   agents.start              the agents of Praxis: start one, and read what one's own runs said
   *   api:<path>                requests to this path of the Modulo server and below it
   */
  db_scope: readonly string[];
  metron_read_views: readonly string[];
  /** Hosts it may reach through Modulo; `images` alone lets it show pictures from any https address. */
  net_egress: 'none' | readonly string[];
  /** Functions of the device, such as files.save. */
  device: readonly Capability[];
}

export interface PluginManifestV2 {
  plugin_api: 'v2';
  id: string;
  mount: readonly Mount[];
  omnibar_commands: readonly { verb: string; shortcut?: string }[];
  inbox_capture_types: readonly string[];
  capabilities: PluginCapabilities;
}

export const IMAGES = 'images';
const VIEWS: readonly string[] = ['table', 'split', 'chora_canvas'];
const SCOPE = /^(?:notes\.(?:read|write)|entities\.read|agents\.start|(?:state|workspace|session):(?:\*|[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127})|api:\/api\/[A-Za-z0-9_/-]+)$/;
const HOST = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;
const METRON_VIEW = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?$/;

/** What is wrong with a manifest, in sentences. An empty list means that it can be installed. */
export function manifestProblems(manifest: PluginManifestV2, options: { allowBuiltinSettings?: boolean } = {}): string[] {
  const wrong: string[] = [];
  const allowedHubs = options.allowBuiltinSettings ? HUB_MODES : HUBS;
  if (manifest.plugin_api !== 'v2') wrong.push('plugin_api is not "v2".');
  for (const mount of manifest.mount) {
    // The rail holds the 6 hubs only: without one, a view would need an entry of its own there.
    if (!allowedHubs.some((hub) => hub.id === mount.hub)) wrong.push(`${mount.view}: there is no hub "${mount.hub}".`);
    else if (!SUB_TABS[mount.hub].some((tab) => tab.id === mount.sub_tab)) wrong.push(`${mount.view}: the hub "${mount.hub}" has no part "${mount.sub_tab}".`);
    if (mount.workspace_kind && !['engineering', 'creative'].includes(mount.workspace_kind)) wrong.push(`${mount.view}: unknown kind of workspace "${mount.workspace_kind}".`);
    if (!mount.supported_views.length || mount.supported_views.some((view) => !VIEWS.includes(view))) wrong.push(`${mount.view}: supported_views is empty or has an unknown entry.`);
  }
  const { db_scope, metron_read_views, net_egress } = manifest.capabilities;
  for (const scope of db_scope) if (!SCOPE.test(scope)) wrong.push(`Unknown db_scope "${scope}".`);
  for (const view of metron_read_views) if (!METRON_VIEW.test(view)) wrong.push(`"${view}" is not the name of a Metron view.`);
  if (net_egress !== 'none') for (const host of net_egress) if (host !== IMAGES && !HOST.test(host)) wrong.push(`net_egress: "${host}" is not a host name.`);
  // Leisure never enters the knowledge base: neither its requests nor its citations and drills (MODULO-INV-04).
  if (manifest.mount.length && manifest.mount.every((mount) => mount.hub === 'media')) {
    for (const scope of db_scope) if (/^(?:api:\/api\/(?:integrations\/noesis|knowledge|drills)|state:information-intake|state:flashcards)/.test(scope)) wrong.push(`A plugin in Media may not have "${scope}".`);
  }
  return wrong;
}

/** Neither approvals nor publishing nor control of a run, which are below the same path. */
const AGENTS = { GET: /^\/api\/praxis\/(?:status|processes(?:\/[A-Za-z0-9-]+)?)$/, POST: /^\/api\/praxis\/processes$/ };
const below = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Answers what a plugin may do. Everything that is not granted is refused. */
export class Grants {
  constructor(private readonly manifest: PluginManifestV2) {}
  private has(scope: string) { return this.manifest.capabilities.db_scope.includes(scope); }
  get readsNotes() { return this.has('notes.read') || this.has('notes.write'); }
  get writesNotes() { return this.has('notes.write'); }
  get readsEntities() { return this.has('entities.read'); }
  get showsImages() { const { net_egress } = this.manifest.capabilities; return net_egress !== 'none' && net_egress.includes(IMAGES); }
  state(kind: 'plugin' | 'workspace', namespace: string): boolean {
    const word = kind === 'plugin' ? 'state' : 'workspace';
    return (kind === 'plugin' && namespace === this.manifest.id) || this.has(`${word}:${namespace}`) || this.has(`${word}:*`);
  }
  shares(key: string): boolean { return this.has(`session:${key}`); }
  device(capability: Capability): boolean { return this.manifest.capabilities.device.includes(capability); }
  /** `path` comes from URL.pathname, so that it holds no `..`. */
  api(path: string, method = 'GET'): boolean {
    if (/%2f|%5c|%2e|;/i.test(path)) return false; // the server could read these as other paths than this check does
    if (/^\/api\/notes(?:\/|$)/.test(path) && (this.writesNotes || (this.readsNotes && method === 'GET'))) return true;
    const schema = /^\/api\/workspaces\/personal\/plugin-state-schemas\/([^/]+)/.exec(path)?.[1];
    if (schema && this.state('plugin', schema)) return true; // whoever may write these records may say what they look like
    if (this.has('agents.start') && (method === 'GET' || method === 'POST') && AGENTS[method].test(path)) return true;
    return this.manifest.capabilities.db_scope.some((scope) => scope.startsWith('api:') && below(path, scope.slice(4)));
  }
  host(host: string): boolean {
    const { net_egress } = this.manifest.capabilities;
    return net_egress !== 'none' && host !== IMAGES && net_egress.includes(host);
  }
}
