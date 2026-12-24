// The plugin API context and its hooks. Kept apart from PluginProvider so that module exports
// only components (React fast refresh).
import { createContext, useContext } from 'react';
import type { PluginStateClient } from '../../../services/pluginStateClient';
import type { Contributions, InstallPhase, PluginManifest } from './types';

export interface PluginsApi {
  state: (id: string) => Promise<PluginStateClient>;
  workspaceState: (namespace: string) => Promise<PluginStateClient>;
  /** Any of the account's namespaces by its server name, for full-workspace backup and restore (#496). */
  backupState: (namespace: string) => Promise<PluginStateClient>;
  stateSessionKey: string;
  /** Changes that wait for the server, over all open namespaces. */
  waiting?: { pending: number; conflicts: number };
  preferences?: PluginStateClient;
  /** True once the initial activation of installed plugins has finished. */
  ready: boolean;
  catalog: PluginManifest[];
  contributions: Contributions;
  installedIds: Set<string>;
  isInstalled: (id: string) => boolean;
  isEnabled: (id: string) => boolean;
  phaseOf: (id: string) => InstallPhase;
  errorOf: (id: string) => string | undefined;
  dependents: (id: string) => string[];
  manifest: (id: string) => PluginManifest | undefined;
  install: (id: string) => Promise<void>;
  uninstall: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
}

export const PluginsContext = createContext<PluginsApi | null>(null);

/** The plugin API when rendered inside a PluginProvider, otherwise null (e.g. isolated tests). */
export function useOptionalPlugins(): PluginsApi | null {
  return useContext(PluginsContext);
}

export function usePlugins(): PluginsApi {
  const ctx = useContext(PluginsContext);
  if (!ctx) throw new Error('usePlugins must be used within a PluginProvider');
  return ctx;
}
