/** Views that were merged into another one, with the search parameters that select the old content. */
const MOVED_VIEWS: Readonly<Record<string, { view: string; params?: Readonly<Record<string, string>> }>> = {
  'group-engineering-software': { view: 'group-software-engineering' },
  'group-hardware-lab': { view: 'group-electronics-silicon' },
  // Views that became a lens of a tab in Electronics & Silicon or in Bench Lab & Test Ops.
  'electronics-projects': { view: 'hw-system', params: { lens: 'projects' } },
  'electronics-boards': { view: 'hw-boards', params: { lens: 'log' } },
  'hobby-hardware-design': { view: 'hw-rtl', params: { lens: 'designs' } },
  'electronics-fpga': { view: 'hw-fpga', params: { lens: 'builds' } },
  'electronics-lab': { view: 'bench-bringup', params: { lens: 'log' } },
  'electronics-parts': { view: 'bench-stock', params: { lens: 'parts' } },
  'electronics-orders': { view: 'bench-stock', params: { lens: 'orders' } },
  'group-electronics-parts': { view: 'bench-stock', params: { lens: 'parts' } },
  'homelab-assets': { view: 'homelab-services', params: { lens: 'assets' } },
  'hobby-audio-dsp': { view: 'bench-dsp', params: { lens: 'workbench' } },
  'exploration-log': { view: 'exploration-history' },
  'exploration-map': { view: 'exploration-history', params: { view: 'map' } },
  // Retired Health tracker tabs redirect to the static Health profile.
  'health-tracker': { view: 'health-profile' },
  'health-medications': { view: 'health-profile' },
  'health-symptoms': { view: 'health-profile' },
  'health-appointments': { view: 'health-profile' },
  'health-care-items': { view: 'health-profile' },
};

/** Where an old view id lives now (path below /app/, keeping its search parameters), or null. */
export function movedViewPath(view: string | undefined, search: string): string | null {
  const moved = view && Object.hasOwn(MOVED_VIEWS, view) ? MOVED_VIEWS[view] : undefined;
  if (!moved) return null;
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(moved.params ?? {})) params.set(key, value);
  return params.size ? `${moved.view}?${params}` : moved.view;
}
