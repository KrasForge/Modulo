// Manifest-driven 6-Hub navigation & Off-Hours Focus Lens lookup (ADR-0013 / MODULO-221).
import {
  filterRegistryForLens,
  MODE_TO_HUB_ID,
  UI_HUBS,
  type HubNavEntry,
  type PluginArchetype,
  type PluginHub,
  type PluginTaxonomyManifest,
  type SixHubNavRegistry,
  type UiPluginHub,
} from './pluginTaxonomy';
import {
  PLUGIN_TAXONOMY_MANIFESTS,
  SIX_HUB_NAV_REGISTRY,
} from './generated/taxonomyRegistry';

export type FocusLens = 'standard' | 'off-hours';

/** All validated first-party ADR-0013 plugin manifests. */
export function allTaxonomyManifests(): readonly PluginTaxonomyManifest[] {
  return PLUGIN_TAXONOMY_MANIFESTS;
}

/** Lookup a single manifest entry by plugin ID. */
export function taxonomyEntryFor(pluginId: string): HubNavEntry | undefined {
  return SIX_HUB_NAV_REGISTRY.byId[pluginId];
}

/** Returns the 6-Hub navigation registry filtered by Standard or Off-Hours Focus Lens. */
export function taxonomyRegistryForLens(lens: FocusLens = 'standard'): SixHubNavRegistry {
  return filterRegistryForLens(SIX_HUB_NAV_REGISTRY, lens);
}

/**
 * Returns manifest-declared plugin navigation entries for a hub (accepts either ADR-0013 hub IDs
 * like `time_tasks`/`work_missions` or frontend rail mode IDs like `time-tasks`/`work`).
 */
export function taxonomyEntriesForHub(
  hubOrModeId: PluginHub | string,
  lens: FocusLens = 'standard',
): readonly HubNavEntry[] {
  const registry = taxonomyRegistryForLens(lens);
  if (hubOrModeId === 'platform') {
    return registry.platform;
  }
  const hub: UiPluginHub | undefined = (UI_HUBS as readonly string[]).includes(hubOrModeId)
    ? (hubOrModeId as UiPluginHub)
    : MODE_TO_HUB_ID[hubOrModeId];
  return hub ? registry.hubs[hub] : [];
}

/** Filters manifest entries by archetype (e.g. `card` for Hub 2 Inbox, `surface` for Hub rails). */
export function taxonomyEntriesByArchetype(
  archetype: PluginArchetype,
  lens: FocusLens = 'standard',
): readonly HubNavEntry[] {
  const registry = taxonomyRegistryForLens(lens);
  return Object.values(registry.byId).filter((entry) => entry.archetype === archetype);
}

/** Whether a plugin ID is visible under the given Focus Lens. Unknown plugins default to true. */
export function isTaxonomyPluginVisibleInLens(pluginId: string, lens: FocusLens): boolean {
  if (lens === 'standard') return true;
  const entry = SIX_HUB_NAV_REGISTRY.byId[pluginId];
  return entry ? entry.offHoursVisible : true;
}
