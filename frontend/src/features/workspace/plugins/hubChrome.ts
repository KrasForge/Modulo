import { createContext, useContext } from 'react';

/**
 * True while `HubView` is rendering a unified top bar (hosting a tab group's switcher
 * and/or the Knowledge Intake session bar), so child views keep their actions and filters
 * inline in the content flow instead of stacking another full-width bordered header bar.
 */
export const HubTopBarContext = createContext(false);

export const useInHubTopBar = (): boolean => useContext(HubTopBarContext);
