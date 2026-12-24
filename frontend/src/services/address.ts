/** The address of the workspace. A plugin in a frame of its own has another one, so it asks here instead of `window.location`. */
let search = () => window.location.search;
let replace = (query: string) => window.history.replaceState(window.history.state, '', `${window.location.pathname}${query}${window.location.hash}`);
let go = (url: string) => window.location.assign(url);
let reload = () => window.location.reload();

export const currentSearch = (): string => search();
/** `query` begins with `?` or is empty. */
export const replaceSearch = (query: string): void => replace(query);
/** Leaves Modulo, for example to a bank's sign-in page. */
export const leaveTo = (url: string): void => go(url);
/** Loads Modulo again, with everything that is on the server. */
export const reloadWorkspace = (): void => reload();
export function setAddress(source: { search: () => string; replace: (query: string) => void; go: (url: string) => void; reload: () => void }): void {
  ({ search, replace, go, reload } = source);
}
