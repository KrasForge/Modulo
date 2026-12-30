import { describe, expect, it } from 'vitest';
import MANIFESTS from '../../generated/manifests.json';
import { Grants, manifestProblems, type PluginCapabilities, type PluginManifestV2 } from '../manifest';

const all = MANIFESTS as unknown as PluginManifestV2[];
const make = (capabilities: Partial<PluginCapabilities> = {}, mount: PluginManifestV2['mount'] = [{ view: 'x', hub: 'knowledge', sub_tab: 'intake', supported_views: ['table'] }]): PluginManifestV2 => ({
  plugin_api: 'v2', id: 'x', mount, omnibar_commands: [], inbox_capture_types: [],
  capabilities: { db_scope: [], metron_read_views: [], net_egress: 'none', device: [], ...capabilities },
});

describe('manifests of plugins', () => {
  it('are all valid', () => {
    expect(all.length).toBeGreaterThan(250);
    expect(all.flatMap((one) => manifestProblems(one, { allowBuiltinSettings: true }).map((problem) => `${one.id}: ${problem}`))).toEqual([]);
  });
  it('are refused with a place that does not exist, so that nothing can stand beside the six hubs', () => {
    const at = (hub: string, sub_tab: string) => manifestProblems(make({}, [{ view: 'x', hub, sub_tab, supported_views: ['table'] }]));
    expect(at('my-own-hub', 'intake')).toEqual(['x: there is no hub "my-own-hub".']);
    expect(at('settings', 'plugins')).toEqual(['x: there is no hub "settings".']);
    expect(at('', '')).toHaveLength(1);
    expect(at('knowledge', 'calendar')).toEqual(['x: the hub "knowledge" has no part "calendar".']);
  });
  it('are refused with words that nobody knows', () => {
    expect(manifestProblems(make({ db_scope: ['notes.delete', 'state:../x', 'api:/other'] }))).toHaveLength(3);
    expect(manifestProblems(make({ net_egress: ['*', 'https://example.org', 'localhost'] }))).toHaveLength(3);
    expect(manifestProblems(make({ metron_read_views: ['a; drop table x'] }))).toHaveLength(1);
  });
  it('keep Media out of the knowledge base', () => {
    const media: PluginManifestV2['mount'] = [{ view: 'x', hub: 'media', sub_tab: 'library', supported_views: ['table'] }];
    const about = (scope: string) => manifestProblems(make({ db_scope: [scope] }, media)).filter((one) => one.startsWith('A plugin in Media'));
    for (const scope of ['api:/api/integrations/noesis/intake/call', 'api:/api/knowledge/extract', 'state:information-intake', 'state:flashcards-spaced-repetition']) expect(about(scope), scope).toHaveLength(1);
    expect(about('workspace:media-library')).toEqual([]);
  });
});

describe('what a manifest grants', () => {
  it('is nothing by default, except the records of the plugin itself', () => {
    const grants = new Grants(make());
    expect([grants.readsNotes, grants.writesNotes, grants.readsEntities, grants.showsImages]).toEqual([false, false, false, false]);
    expect(grants.state('plugin', 'x')).toBe(true);
    expect(grants.state('workspace', 'x')).toBe(false);
    expect(grants.state('plugin', 'y')).toBe(false);
    expect(grants.api('/api/notes')).toBe(false);
    expect(grants.host('example.org')).toBe(false);
  });
  it('covers a path and what is below it, but no neighbour and no disguise', () => {
    const grants = new Grants(make({ db_scope: ['api:/api/remote'] }));
    expect(grants.api('/api/remote')).toBe(true);
    expect(grants.api('/api/remote/feeds')).toBe(true);
    for (const path of ['/api/remote-control', '/api/remote/%2e%2e/notes', '/api/remote;x/../notes', '/api/remote%2f..%2fnotes']) expect(grants.api(path), path).toBe(false);
  });
  it('lets a reader of notes not write them', () => {
    const grants = new Grants(make({ db_scope: ['notes.read'] }));
    expect(grants.api('/api/notes/1', 'GET')).toBe(true);
    expect(grants.api('/api/notes/1', 'PUT')).toBe(false);
    expect(new Grants(make({ db_scope: ['notes.write'] })).api('/api/notes/1', 'PUT')).toBe(true);
  });
  it('lets the views with an agent button start and read a run, and decide nothing', () => {
    for (const id of ['para-tasks', 'todo-lists', 'daily-notes', 'calendar-view']) {
      const grants = new Grants(all.find((one) => one.id === id)!);
      for (const path of ['status', 'processes', 'processes/3f2a-1']) expect(grants.api(`/api/praxis/${path}`), `${id} ${path}`).toBe(true);
      expect(grants.api('/api/praxis/processes', 'POST'), id).toBe(true);
      for (const path of ['processes/3f2a-1/approvals', 'processes/3f2a-1/publication', 'processes/3f2a-1/control', 'processes/3f2a-1', 'status']) {
        expect(grants.api(`/api/praxis/${path}`, 'POST'), `${id} ${path}`).toBe(false);
      }
      expect(grants.api('/api/praxis/approvals'), id).toBe(false);
    }
    expect(new Grants(make()).api('/api/praxis/processes')).toBe(false);
  });
  it('does not take the word for pictures as a host', () => {
    const grants = new Grants(make({ net_egress: ['images'] }));
    expect(grants.showsImages).toBe(true);
    expect(grants.host('images')).toBe(false);
  });
});
