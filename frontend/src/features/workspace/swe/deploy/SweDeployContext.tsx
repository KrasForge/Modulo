import { createContext, useContext } from 'react';
import type { SweDeploymentsState } from './useSweDeployments';

export interface SweDeployContextValue extends SweDeploymentsState {
  openDeploySheet: (packageIds?: string[]) => void;
  stripVisible: boolean;
  toggleStrip: () => void;
}

export const SweDeployContext = createContext<SweDeployContextValue | null>(null);

export function useSweDeployContext(): SweDeployContextValue | null {
  return useContext(SweDeployContext);
}
