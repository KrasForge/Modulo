import { publishSharedWith } from '../../../../services/sharedSession';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlugins, type PluginsApi } from '../pluginsContext';
import { authenticatedRequest } from '../../../../services/authenticatedRequest';
import { notesApi } from '../../workspaceApi';
import { deviceDocuments } from '../../../../services/deviceDocuments';
import { legacyBrowserStorage, legacyKeys, readLegacyValue } from '../../../../services/legacy/browserLegacyStorage';
import { ownerOfLegacyKey } from '../../../../services/legacy/legacyKeyRegistry';
import { nativeShareBridge } from '../../../../services/androidShare';
import { nativeReminders } from '../../../../services/nativeReminders';
import { desktopServices } from '../../../../platform/desktop';
import { platformKind } from '../../../../platform/capabilities';
import { PluginBroker } from './broker';
import { manifestOf, useActionAccess } from './contributed';
import { FrameAccess, type FrameAccessApi } from './frameAccess';
import { parking } from './liveFrame';
import { loadedFonts } from './fonts';
import { Grants } from './manifest';

/** Lengths of the page that a phone's edges and bars set. A frame cannot read them itself. */
const PROPERTIES = ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right', '--app-viewport-height', '--keyboard-inset'];
const look = () => {
  const style = getComputedStyle(document.documentElement);
  return { theme: document.documentElement.getAttribute('data-theme') ?? '', properties: Object.fromEntries(PROPERTIES.map((name) => [name, style.getPropertyValue(name)]).filter(([, value]) => value)) as Record<string, string> };
};

function ownsLegacy(plugin: string, grants: Grants, key: string): boolean {
  const owned = ownerOfLegacyKey(key);
  if (!owned || owned.scope === 'device') return false;
  return owned.owner === plugin || (!!owned.destination && owned.scope === 'workspace' && grants.state('workspace', owned.destination.namespace));
}

const records = (plugins: PluginsApi) => [...plugins.installedIds].map((id) => ({ id, enabled: plugins.isEnabled(id) }));

/** Runs the broker for the frames of plugins, and ends them when their plugin goes. */
export function FrameHost({ children }: { children: ReactNode }) {
  const plugins = usePlugins();
  const navigate = useNavigate();
  const latest = useRef({ plugins, navigate });
  latest.current = { plugins, navigate };
  const [broker, setBroker] = useState<PluginBroker>();

  useEffect(() => {
    const made = new PluginBroker({
      boot: () => ({ ...look(), platform: platformKind(), sessionKey: latest.current.plugins.stateSessionKey, installed: records(latest.current.plugins) }),
      open: (kind, namespace) => {
        const { state, workspaceState, backupState } = latest.current.plugins;
        return (kind === 'plugin' ? state : kind === 'workspace' ? workspaceState : backupState)(namespace);
      },
      request: authenticatedRequest,
      navigate: (path, replace) => latest.current.navigate(path, { replace }),
      notes: notesApi,
      reload: () => window.location.reload(),
      documents: deviceDocuments,
      legacy: {
        of: (plugin, grants) => legacyKeys().filter((key) => ownsLegacy(plugin, grants, key)).flatMap((key) => { const value = readLegacyValue(key); return value === null ? [] : [[key, value] as [string, string]]; }),
        remove: (plugin, grants, key) => { if (ownsLegacy(plugin, grants, key)) legacyBrowserStorage()?.removeItem(key); },
      },
      desktop: desktopServices,
      android: { files: nativeShareBridge, reminders: nativeReminders },
      fonts: loadedFonts,
    }, manifestOf, (plugin) => latest.current.plugins.isEnabled(plugin));
    publishSharedWith((key, value) => made.share(key, value));
    setBroker(made);
    const tell = () => { const { theme, properties } = look(); made.tell('look', theme, properties); };
    const watcher = new MutationObserver(tell);
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    return () => { publishSharedWith(undefined); watcher.disconnect(); parking.clear(); made.close(); };
  }, []);

  const installed = JSON.stringify(records(plugins));
  const before = useRef<string[]>([]);
  useEffect(() => {
    if (!broker) return;
    const now = (JSON.parse(installed) as { id: string; enabled: boolean }[]).filter((one) => one.enabled).map((one) => one.id);
    for (const id of before.current) if (!now.includes(id)) broker.stop(id);
    parking.clear((id) => !now.includes(id));
    before.current = now;
    broker.tell('account', { sessionKey: plugins.stateSessionKey, installed: JSON.parse(installed) });
  }, [broker, installed, plugins.stateSessionKey]);
  // What was kept belongs to the account that was signed in.
  useEffect(() => () => parking.clear(), [plugins.stateSessionKey]);

  const access = useMemo<FrameAccessApi | null>(() => (broker ? {
    sessionKey: plugins.stateSessionKey,
    records: (plugin) => new Grants(manifestOf(plugin)!).device('microphone.record'),
    admit: async (surface) => broker.admit(surface),
    withdraw: (ticket) => broker.withdraw(ticket),
  } : null), [broker, plugins.stateSessionKey]);
  if (!access) return null;
  return <FrameAccess.Provider value={access}><ActionAccess />{children}</FrameAccess.Provider>;
}
function ActionAccess() { useActionAccess(); return null; }
