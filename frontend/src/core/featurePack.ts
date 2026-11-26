import type { ComponentType } from 'react';
import type { CoreCapability } from './types';
import type { ModuloCoreAPI } from './ModuloCoreAPI';

/** A route contributed by a feature pack. The host renders `<Component />` at `path`. */
export interface RouteContribution {
  path: string;
  component: ComponentType;
  requiresAuth?: boolean;
}

/**
 * A feature-pack descriptor.
 *
 * Packs declare what capabilities they need and the routes they add. The
 * host renders those routes, calls `onMount(api)` once capability grants are
 * in place and `onUnmount()` when the pack is torn down. Views, panels and
 * editor actions belong to workspace plugins, not feature packs.
 */
export interface FeaturePack {
  /** Reverse-domain unique identifier, e.g. `'com.modulo.notes'`. */
  id: string;
  name: string;
  version: string;

  /** Capabilities this pack requires before mounting. */
  capabilities: CoreCapability[];

  routes?: RouteContribution[];

  /** Called once after the app shell grants the declared capabilities. */
  onMount?: (api: ModuloCoreAPI) => void | Promise<void>;
  /** Called when the pack is being torn down (app unmount or hot-reload). */
  onUnmount?: () => void | Promise<void>;
}
